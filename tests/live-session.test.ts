import { afterEach, describe, it, expect, vi } from "vitest";
const fake = vi.hoisted(() => ({
  rooms: [] as any[],
  autoReady: true,
  mic: vi.fn(async (_enabled: boolean) => {}),
}));
vi.mock("livekit-client", () => ({
  ParticipantKind: { AGENT: 4 },
  Track: { Kind: { Audio: "audio" } },
  RoomEvent: {
    TrackSubscribed: "track",
    TrackUnsubscribed: "untrack",
    Disconnected: "disconnected",
  },
  RpcError: class extends Error {
    constructor(
      public code: number,
      message: string,
    ) {
      super(message);
    }
  },
  Room: class {
    methods = new Map<string, Function>();
    remoteParticipants = new Map([
      ["agent", { kind: 4 }],
      ["other", { kind: 0 }],
    ]);
    localParticipant = { setMicrophoneEnabled: fake.mic };
    constructor() {
      fake.rooms.push(this);
    }
    registerRpcMethod(name: string, handler: Function) {
      this.methods.set(name, handler);
    }
    on() {
      return this;
    }
    async connect() {
      if (fake.autoReady)
        await this.methods.get("sakshi.ready")!({
          callerIdentity: "agent",
          payload: "ready",
        });
    }
    async startAudio() {}
    async disconnect() {}
  },
}));
import { LiveVoiceSession, validateVoiceTurn } from "../src/voice/liveSession";
import { microphoneLease } from "../src/ui/voice";
afterEach(() => {
  vi.unstubAllGlobals();
  fake.rooms.length = 0;
  fake.autoReady = true;
  fake.mic.mockReset();
  fake.mic.mockResolvedValue(undefined);
});
const credentials = () =>
  vi.stubGlobal(
    "fetch",
    async () =>
      new Response(JSON.stringify({ url: "ws://localhost", token: "test" })),
  );

describe("LiveKit client ownership and bridge", () => {
  it("validates bounded turns", () => {
    expect(() => validateVoiceTurn({ id: "x", text: "" })).toThrow();
    expect(() =>
      validateVoiceTurn({ id: "x", text: "x".repeat(1001) }),
    ).toThrow();
    expect(validateVoiceTurn({ id: "turn-1", text: "earned 500" })).toEqual({
      id: "turn-1",
      text: "earned 500",
    });
  });
  it("waits for the agent readiness signal before opening the microphone", async () => {
    credentials();
    fake.autoReady = false;
    const voice = new LiveVoiceSession(async () => ({ say: "ready" }), vi.fn());
    try {
      const started = voice.start("te-IN");
      await vi.waitFor(() => expect(fake.rooms).toHaveLength(1));
      expect(fake.mic).not.toHaveBeenCalled();
      await fake.rooms[0].methods.get("sakshi.ready")({
        callerIdentity: "agent",
      });
      await started;
      expect(fake.mic).toHaveBeenCalledWith(true);
    } finally {
      voice.close();
    }
  });
  it("deduplicates a turn, rejects a conflicting id and rejects non-agent RPCs", async () => {
    credentials();
    const turn = vi.fn(async () => ({ say: "Please confirm" }));
    const voice = new LiveVoiceSession(turn, vi.fn());
    try {
      await voice.start("en-IN");
      const rpc = fake.rooms[0].methods.get("sakshi.turn");
      const packet = {
        callerIdentity: "agent",
        payload: JSON.stringify({ id: "turn-1", text: "earned 500" }),
      };
      await Promise.all([rpc(packet), rpc(packet)]);
      expect(turn).toHaveBeenCalledTimes(1);
      await expect(
        rpc({
          ...packet,
          payload: JSON.stringify({ id: "turn-1", text: "earned 600" }),
        }),
      ).rejects.toThrow("Conflicting");
      await expect(rpc({ ...packet, callerIdentity: "other" })).rejects.toThrow(
        "denied",
      );
    } finally {
      voice.close();
    }
  });
  it("keeps microphone ownership until a late permission prompt settles", async () => {
    credentials();
    let resume!: () => void;
    fake.mic.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resume = resolve;
        }),
    );
    const voice = new LiveVoiceSession(async () => ({ say: "" }), vi.fn());
    const started = voice.start("en-IN");
    await vi.waitFor(() => expect(fake.mic).toHaveBeenCalledWith(true));
    voice.close();
    expect(microphoneLease.acquire()).toBeNull();
    resume();
    await started;
    expect(fake.mic).toHaveBeenCalledWith(false);
    const next = microphoneLease.acquire();
    expect(next).not.toBeNull();
    if (next) microphoneLease.release(next);
  });
});
