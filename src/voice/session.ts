/** Adapted from Voice-Starter main useVoiceLifecycle/useWorkbenchSync.
 * LiveKit owns connection, history and media. This binds one generation to one
 * agent identity and rejects stale callbacks. No STT/LLM/TTS implementation here.
 */
import {
  ParticipantKind,
  Room,
  RoomEvent,
  Track,
  RpcError,
  type RemoteParticipant,
} from "livekit-client";
import { abortable, fetchBounded } from "./http";
import { microphoneLease } from "../ui/voice";
import type { Lang } from "../domain/types";
import {
  WORKBENCH_TOPIC,
  encodeRpcRequest,
  parseRpcResponse,
} from "./starter/contracts";
import {
  parseWorkerEvent,
  deriveVoiceState,
  type VoiceState,
} from "./starter/state";

export interface EngineCallbacks {
  notebook: (value: unknown) => Promise<unknown>;
  message: (id: string, role: "user" | "assistant", text: string, provenance?: { turnId: string; responseId: string; interrupted?: boolean; final?: boolean }) => void;
  state: (state: VoiceState) => void;
  ended: () => void;
  userStarted?: () => void;
  microphone?: (enabled: boolean) => void;
  speechUnavailable?: (stage: "stt_error" | "tts_error") => void;
}
let active: VoiceSession | undefined;
export function activeVoiceSession() {
  return active;
}
export class VoiceSession {
  private userSpeaking = false;
  private micEnabled = false;
  private micChanging?: Promise<void>;
  private publishAllowed = false;
  private outputAllowed = true;
  private outputEnabled = false;
  private outputGeneration = 0;
  get microphoneEnabled() { return this.micEnabled; }
  get supportsMicrophone() { return this.publishAllowed; }
  get supportsAudioOutput() { return this.outputAllowed; }
  private readbackWaiter?: {
    resolve: () => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
    started: boolean;
    first?: () => void;
    audible: boolean;
  };
  private room?: Room;
  private lease?: AbortController;
  private closed = false;
  private starting = true;
  private agent?: RemoteParticipant;
  private audio = new Set<HTMLMediaElement>();
  private revision = new Map<string, number>();
  private responseGeneration = 0;
  private lastTurn?: string;
  private captureAllowed = true;
  private responseByTurn = new Map<string, string>();
  private responses = new Map<string, { turnId: string; segments: Map<string, string>; terminal: boolean; outputGeneration: number }>();
  allowCapture(allowed: boolean) {
    this.captureAllowed = allowed;
    if (!allowed) void this.setMicrophone(false).catch(() => undefined);
  }
  private controller = new AbortController();
  constructor(private callbacks: EngineCallbacks) {}
  private current(agent?: RemoteParticipant) {
    return (
      !this.closed && !!this.agent && agent?.identity === this.agent.identity
    );
  }
  async start(lang: Lang, textOnly = false, audio = true) {
    if (this.room || this.closed) throw new Error("Session already started");
    active?.close();
    const lease = textOnly ? undefined : microphoneLease.acquire();
    if (!textOnly && !lease) throw new Error("Microphone busy");
    active = this;
    this.publishAllowed = !textOnly;
    this.outputAllowed = audio;
    this.outputEnabled = audio;
    this.lease = lease ?? undefined;
    this.callbacks.state("connecting");
    try {
      const response = await fetchBounded("/api/voice-session", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Sakshi-Cloud-Consent": "on",
        },
        body: JSON.stringify({ lang, audio, textOnly }),
        signal: this.controller.signal,
        timeoutMs: 5000,
      });
      if (!response.ok) throw new Error("Voice session unavailable");
      const credentials = await response.json();
      const room = new Room({ adaptiveStream: true, dynacast: true });
      this.room = room;
      room.registerRpcMethod("sakshi.notebook", async (data) => {
        let participant = room.remoteParticipants.get(data.callerIdentity);
        // RPC data can arrive before the SDK delivers the participant roster.
        const deadline = Date.now() + 3000;
        while (!participant && !this.closed && Date.now() < deadline) {
          await new Promise((resolve) => setTimeout(resolve, 25));
          participant = room.remoteParticipants.get(data.callerIdentity);
        }
        // The worker can request notebook context before connect() resolves.
        // Bind only the sole SDK-authenticated agent, never an arbitrary caller.
        if (
          !this.closed &&
          !this.agent &&
          participant?.kind === ParticipantKind.AGENT &&
          [...room.remoteParticipants.values()].filter(
            (p) => p.kind === ParticipantKind.AGENT,
          ).length === 1
        ) {
          this.agent = participant;
        }
        if (!this.current(participant) || data.payload.length > 15000)
          throw new RpcError(2001, "Notebook access denied");
        const value = JSON.parse(data.payload);
        if (value.action === "turn" && value.turnId !== this.lastTurn) {
          this.lastTurn = value.turnId;
          this.responseGeneration++;
        }
        // Worker playout alone cannot establish that this browser could hear it.
        // Muting, blocked playback and output transitions invalidate that evidence.
        const response = this.responses.get(value.responseId);
        const audible = this.outputEnabled &&
          [...this.audio].some(el => !el.paused && !el.muted && el.volume > 0 && !el.error);
        let envelope = value;
        if (value.action === "response_completed" && value.reviewPresentation)
          envelope = { ...value, reviewPresentation: { ...value.reviewPresentation,
            played: value.reviewPresentation.played === true && audible && response?.outputGeneration === this.outputGeneration } };
        if (value.action === "turn" && value.heardReviewId && !audible)
          envelope = { ...value, heardReviewId: null };
        const result = JSON.stringify(await this.callbacks.notebook(envelope));
        if (this.closed) throw new RpcError(2002, "Conversation ended");
        if (value.action === "response_started") {
          this.responseByTurn.set(value.turnId, value.responseId);
          this.responses.set(value.responseId, { turnId: value.turnId, segments: new Map(), terminal: false, outputGeneration: this.outputGeneration });
          if (this.responses.size > 64) {
            const oldest = this.responses.keys().next().value!;
            const origin = this.responses.get(oldest)!.turnId;
            if (this.responseByTurn.get(origin) === oldest) this.responseByTurn.delete(origin);
            this.responses.delete(oldest);
          }
        }
        if (value.action === "response_completed") {
          const response = this.responses.get(value.responseId);
          if (response && response.turnId === value.turnId) {
            response.terminal = true;
            const text = value.items.map((item: { text: string }) => item.text).join("\n");
            if (!this.closed && text && value.turnId === this.lastTurn && this.responseByTurn.get(value.turnId) === value.responseId)
              this.callbacks.message(`reply:${value.responseId}`, "assistant", text, { turnId: value.turnId, responseId: value.responseId, interrupted: value.status !== "completed", final: true });
          }
        }
        if (this.closed || new TextEncoder().encode(result).byteLength > 15000)
          throw new RpcError(2002, "Notebook response unavailable");
        return result;
      });
      room.registerTextStreamHandler(
        "lk.transcription",
        async (reader, info) => {
          const participant = room.remoteParticipants.get(info.identity);
          if (!this.current(participant)) return;
          const generation = this.responseGeneration;
          const turnId = reader.info.attributes?.["sakshi.turnId"];
          const responseId = reader.info.attributes?.["sakshi.responseId"];
          if (!turnId || !responseId) return; // Untagged/readback captions cannot become conversation history.
          const deadline = Date.now() + 1000;
          while (!this.responses.has(responseId) && !this.closed && Date.now() < deadline)
            await new Promise(resolve => setTimeout(resolve, 20));
          const response = this.responses.get(responseId);
          if (!response || response.turnId !== turnId) return;
          let text = "";
          for await (const chunk of reader) {
            text += chunk;
            if (text.length > 8000) return;
            if (!response.terminal && this.responseByTurn.get(turnId) === responseId && this.current(participant) && generation === this.responseGeneration && turnId === this.lastTurn && text.trim()) {
              response.segments.set(reader.info.id, text);
              this.callbacks.message(`reply:${responseId}`, "assistant", [...response.segments.values()].join("\n"), { turnId, responseId });
            }
          }
        },
      );
      room.on(RoomEvent.TrackSubscribed, (track, _publication, participant) => {
        if (!this.current(participant) || track.kind !== Track.Kind.Audio)
          return;
        const el = track.attach();
        el.muted = !this.outputEnabled;
        el.onplaying = () => {
          const wait = this.readbackWaiter;
          if (wait && !wait.audible) {
            wait.audible = true;
            wait.first?.();
          }
        };
        el.hidden = true;
        this.audio.add(el);
        document.body.append(el);
      });
      room.on(RoomEvent.TrackUnsubscribed, (track) =>
        track.detach().forEach((el) => {
          el.remove();
          this.audio.delete(el);
        }),
      );
      const bind = () => {
        const agents = [...room.remoteParticipants.values()].filter(
          (p) => p.kind === ParticipantKind.AGENT,
        );
        if (
          this.agent &&
          !agents.some((p) => p.identity === this.agent!.identity)
        ) {
          this.close();
          return;
        }
        if (!this.agent && agents.length === 1) this.agent = agents[0];
        const userSpeaking =
          this.agent?.attributes["sakshi.user.state"] === "speaking";
        if (userSpeaking && !this.userSpeaking) this.callbacks.userStarted?.();
        this.userSpeaking = userSpeaking;
        const state =
          this.agent?.attributes["lk.agent.state"] ?? "initializing";
        const wait = this.readbackWaiter;
        if (wait && state === "speaking") wait.started = true;
        else if (wait?.started && (state === "listening" || state === "idle")) {
          clearTimeout(wait.timer);
          this.readbackWaiter = undefined;
          wait.resolve();
        }
        const derived = deriveVoiceState({
            connection: room.state,
            agent: state,
            command: "idle",
            error: null,
            interrupted: false,
            executing: false,
          });
        this.callbacks.state(derived === "listening" && !this.micEnabled ? "idle" : derived);
      };
      room.on(RoomEvent.ParticipantConnected, bind);
      room.on(RoomEvent.ParticipantDisconnected, bind);
      room.on(RoomEvent.ParticipantAttributesChanged, bind);
      room.on(RoomEvent.ConnectionStateChanged, bind);
      room.on(RoomEvent.Disconnected, () => this.close());
      room.on(RoomEvent.DataReceived, (data, participant, _kind, topic) => {
        if (
          !this.current(participant) ||
          topic !== WORKBENCH_TOPIC ||
          data.byteLength > 16384
        )
          return;
        const event = parseWorkerEvent(new TextDecoder().decode(data));
        if (event?.type === "tool") {
          const last = this.revision.get(event.tool.id) ?? -1;
          if ((event.tool.revision ?? 0) < last) return;
          this.revision.set(event.tool.id, event.tool.revision ?? 0);
        }
        if (event?.type === "interrupted") this.callbacks.state("interrupted");
        if (event?.type === "error") {
          this.callbacks.state("error");
          if (event.speechStage) this.callbacks.speechUnavailable?.(event.speechStage);
        }
      });
      await room.connect(credentials.url, credentials.token);
      if (this.closed) return;
      bind();
      // Like the starter's synchronization generation, agent readiness must be
      // established before enabling capture or RPC. A stranger cannot signal it.
      await abortable(
        new Promise<void>((resolve, reject) => {
          const timer = setInterval(() => {
            if (this.closed) {
              clearInterval(timer);
              reject(new Error("Session ended"));
            } else if (this.agent?.attributes["sakshi.ready"] === "true") {
              clearInterval(timer);
              resolve();
            }
          }, 50);
          this.controller.signal.addEventListener(
            "abort",
            () => {
              clearInterval(timer);
              reject(new Error("Session ended"));
            },
            { once: true },
          );
        }),
        AbortSignal.any([this.controller.signal, AbortSignal.timeout(15000)]),
      );
      if (this.closed) return;
      if (audio) await room.startAudio();
      if (!textOnly) {
        if (this.closed) return;
        await this.setMicrophone(true);
      }
      bind();
    } catch (error) {
      this.close();
      throw error;
    } finally {
      this.starting = false;
      if (this.closed && lease) microphoneLease.release(lease);
    }
  }
  private async rpc(method: string, payload: string) {
    if (this.closed || !this.room || !this.agent)
      throw new Error("Voice session not connected");
    const result = await this.room.localParticipant.performRpc({
      destinationIdentity: this.agent.identity,
      method,
      payload,
      responseTimeout: 10000,
    });
    if (this.closed) throw new Error("Voice session ended");
    return result;
  }
  async sendText(text: string, id: string = crypto.randomUUID(), resume = false) {
    if (!text.trim() || text.length > 4000 || !id || id.length > 100) throw new Error("Invalid input");
    this.lastTurn = id;
    this.responseGeneration++;
    const result = JSON.parse(
      await this.rpc("voice.text", JSON.stringify({ text, id, ...(resume ? { resume: true } : {}) })),
    );
    if (!result.accepted) throw new Error("Text was not accepted");
  }
  async setMicrophone(enabled: boolean): Promise<void> {
    if (this.micChanging) { await this.micChanging; return this.setMicrophone(enabled); }
    if (this.closed || !this.room || (enabled && !this.publishAllowed)) throw new Error("Reconnect to enable speech input");
    if (enabled && !this.captureAllowed) throw new Error("Microphone is disabled outside Speak");
    if (enabled === this.micEnabled) return;
    if (enabled && !this.lease) {
      this.lease = microphoneLease.acquire() ?? undefined;
      if (!this.lease) throw new Error("Microphone busy");
    }
    const room = this.room;
    this.micChanging = (async () => {
      try {
        await room.localParticipant.setMicrophoneEnabled(enabled);
        this.micEnabled = enabled && !this.closed && this.captureAllowed;
        if (enabled && !this.micEnabled) await room.localParticipant.setMicrophoneEnabled(false);
        this.callbacks.microphone?.(this.micEnabled);
        if (!this.micEnabled && ["listening", "idle"].includes(this.agent?.attributes["lk.agent.state"] ?? "idle")) this.callbacks.state("idle");
      } finally {
        if (!this.micEnabled && this.lease) {
          microphoneLease.release(this.lease);
          this.lease = undefined;
        }
        this.micChanging = undefined;
      }
    })();
    return this.micChanging;
  }
  async setOutput(enabled: boolean) {
    if (enabled && !this.outputAllowed) throw new Error("Reconnect to enable spoken replies");
    const generation = ++this.outputGeneration;
    this.outputEnabled = false;
    for (const element of this.audio) element.muted = true;
    await this.rpc("voice.output", JSON.stringify({ enabled }));
    if (enabled) await this.room?.startAudio();
    if (generation !== this.outputGeneration) return;
    this.outputEnabled = enabled;
    if (enabled) for (const element of this.audio) element.muted = false;
  }
  async readback(text: string, first?: () => void) {
    if (this.readbackWaiter) throw new Error("Readback already playing");
    let finish!: () => void, fail!: (error: Error) => void;
    const completion = new Promise<void>((resolve, reject) => {
      finish = resolve;
      fail = reject;
    });
    // Attach a rejection observer immediately; connection failure can precede await.
    void completion.catch(() => undefined);
    const timer = setTimeout(() => {
      this.readbackWaiter = undefined;
      fail(new Error("Readback timed out"));
    }, 65000);
    this.readbackWaiter = {
      resolve: finish,
      reject: fail,
      timer,
      started: false,
      first,
      audible: false,
    };
    try {
      await this.rpc("voice.readback", JSON.stringify({ text }));
      await completion;
    } catch (error) {
      clearTimeout(timer);
      this.readbackWaiter = undefined;
      throw error;
    }
  }
  async interrupt() {
    const result = parseRpcResponse(
      "voice.interrupt",
      await this.rpc(
        "voice.interrupt",
        encodeRpcRequest("voice.interrupt", {}),
      ),
    );
    if (!result?.interrupted) throw new Error("Interruption not acknowledged");
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    if (this.readbackWaiter) {
      clearTimeout(this.readbackWaiter.timer);
      this.readbackWaiter.resolve();
      this.readbackWaiter = undefined;
    }
    if (active === this) active = undefined;
    this.controller.abort();
    this.micEnabled = false;
    this.callbacks.microphone?.(false);
    this.lease?.abort();
    void this.room?.disconnect().catch(() => undefined);
    this.audio.forEach((el) => {
      el.pause();
      el.remove();
    });
    this.audio.clear();
    this.responses.clear();
    this.responseByTurn.clear();
    if (this.lease && !this.starting && !this.micChanging) microphoneLease.release(this.lease);
    this.callbacks.ended();
  }
}
