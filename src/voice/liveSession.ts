import {
  ParticipantKind,
  Room,
  RoomEvent,
  Track,
  RpcError,
} from "livekit-client";
import type { Lang } from "../domain/types";
import { abortable, fetchBounded } from "./http";
import { microphoneLease } from "../ui/voice";

export interface VoiceTurn {
  text: string;
  id: string;
}
export interface VoiceTurnResult {
  say: string;
  ignored?: boolean;
}
export function validateVoiceTurn(value: unknown): VoiceTurn {
  if (!value || typeof value !== "object")
    throw new Error("Invalid voice turn");
  const { text, id } = value as VoiceTurn;
  if (
    typeof text !== "string" ||
    !text.trim() ||
    text.length > 1000 ||
    typeof id !== "string" ||
    !/^[\w-]{1,100}$/.test(id)
  )
    throw new Error("Invalid voice turn");
  return { text, id };
}

/** WebRTC transports speech; the browser's single controller owns every action. */
export class LiveVoiceSession {
  private room?: Room;
  private lease?: AbortController;
  private closed = false;
  private starting = true;
  private audio = new Set<HTMLMediaElement>();
  private pending = new Map<
    string,
    { text: string; result: Promise<VoiceTurnResult> }
  >();
  constructor(
    private turn: (
      input: VoiceTurn,
      signal: AbortSignal,
    ) => Promise<VoiceTurnResult>,
    private ended: () => void,
  ) {}
  async start(lang: Lang) {
    const lease = microphoneLease.acquire();
    if (!lease) throw new Error("Microphone busy");
    this.lease = lease;
    try {
      const response = await fetchBounded("/api/voice-session", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Sakshi-Cloud-Consent": "on",
        },
        body: JSON.stringify({ lang }),
        signal: lease.signal,
        timeoutMs: 5000,
      });
      if (!response.ok) throw new Error("Live voice unavailable");
      const credentials = await response.json();
      const room = new Room({ adaptiveStream: true, dynacast: true });
      this.room = room;
      let ready!: () => void;
      const readiness = new Promise<void>((resolve) => {
        ready = resolve;
      });
      room.registerRpcMethod("sakshi.ready", async (data) => {
        if (
          this.closed ||
          room.remoteParticipants.get(data.callerIdentity)?.kind !==
            ParticipantKind.AGENT
        )
          throw new RpcError(1403, "Voice request denied");
        ready();
        return "ready";
      });
      room.registerRpcMethod("sakshi.turn", async (data) => {
        const caller = room.remoteParticipants.get(data.callerIdentity);
        if (
          this.closed ||
          caller?.kind !== ParticipantKind.AGENT ||
          data.payload.length > 8192
        )
          throw new RpcError(1403, "Voice request denied");
        const input = validateVoiceTurn(JSON.parse(data.payload));
        let work = this.pending.get(input.id);
        if (work && work.text !== input.text)
          throw new RpcError(1400, "Conflicting turn id");
        if (!work) {
          if (this.pending.size >= 128)
            throw new RpcError(1429, "Start a new conversation");
          work = { text: input.text, result: this.turn(input, lease.signal) };
          this.pending.set(input.id, work);
        }
        return JSON.stringify(await work.result);
      });
      room.on(RoomEvent.TrackSubscribed, (track) => {
        if (track.kind !== Track.Kind.Audio) return;
        const element = track.attach();
        this.audio.add(element);
        element.hidden = true;
        document.body.append(element);
      });
      room.on(RoomEvent.TrackUnsubscribed, (track) =>
        track.detach().forEach((element) => {
          element.remove();
          this.audio.delete(element);
        }),
      );
      room.on(RoomEvent.Disconnected, () => this.close());
      await room.connect(credentials.url, credentials.token, {
        autoSubscribe: true,
      });
      await abortable(
        readiness,
        AbortSignal.any([lease.signal, AbortSignal.timeout(15000)]),
      );
      if (this.closed) throw new Error("Voice canceled");
      await room.startAudio();
      await room.localParticipant.setMicrophoneEnabled(true);
      if (this.closed) await room.localParticipant.setMicrophoneEnabled(false);
    } catch (e) {
      this.close();
      throw e;
    } finally {
      this.starting = false;
      if (this.closed) microphoneLease.release(lease);
    }
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.lease?.abort();
    if (this.lease && !this.starting) microphoneLease.release(this.lease);
    void this.room?.disconnect(true);
    for (const element of this.audio) {
      element.pause();
      element.remove();
    }
    this.audio.clear();
    this.pending.clear();
    this.ended();
  }
}
