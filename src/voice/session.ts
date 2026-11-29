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
  message: (id: string, role: "user" | "assistant", text: string) => void;
  state: (state: VoiceState) => void;
  ended: () => void;
  userStarted?: () => void;
  microphone?: (enabled: boolean) => void;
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
        const result = JSON.stringify(await this.callbacks.notebook(value));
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
          let text = "";
          for await (const chunk of reader) {
            text += chunk;
            if (text.length > 8000) return;
            if (this.current(participant) && generation === this.responseGeneration && text.trim())
              this.callbacks.message(reader.info.id, "assistant", text);
          }
        },
      );
      room.on(RoomEvent.TrackSubscribed, (track, _publication, participant) => {
        if (!this.current(participant) || track.kind !== Track.Kind.Audio)
          return;
        const el = track.attach();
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
        if (event?.type === "error") this.callbacks.state("error");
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
  async sendText(text: string, id = crypto.randomUUID()) {
    if (!text.trim() || text.length > 1000) throw new Error("Invalid input");
    const result = JSON.parse(
      await this.rpc("voice.text", JSON.stringify({ text, id })),
    );
    if (!result.accepted) throw new Error("Text was not accepted");
  }
  async setMicrophone(enabled: boolean): Promise<void> {
    if (this.micChanging) { await this.micChanging; return this.setMicrophone(enabled); }
    if (this.closed || !this.room || (enabled && !this.publishAllowed)) throw new Error("Reconnect to enable speech input");
    if (enabled === this.micEnabled) return;
    if (enabled && !this.lease) {
      this.lease = microphoneLease.acquire() ?? undefined;
      if (!this.lease) throw new Error("Microphone busy");
    }
    const room = this.room;
    this.micChanging = (async () => {
      try {
        await room.localParticipant.setMicrophoneEnabled(enabled);
        this.micEnabled = enabled && !this.closed;
        if (this.closed) await room.localParticipant.setMicrophoneEnabled(false);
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
    await this.rpc("voice.output", JSON.stringify({ enabled }));
    if (enabled) await this.room?.startAudio();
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
    if (this.lease && !this.starting && !this.micChanging) microphoneLease.release(this.lease);
    this.callbacks.ended();
  }
}
