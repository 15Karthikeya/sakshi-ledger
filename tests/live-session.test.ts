import { afterEach, describe, expect, it, vi } from "vitest";
const fake = vi.hoisted(() => ({
  rooms: [] as any[],
  mic: vi.fn(async (_v: boolean) => {}),
  ready: true,
  connectHook: undefined as undefined | ((room: any) => Promise<void>),
}));
vi.mock("livekit-client", () => ({
  ParticipantKind: { AGENT: 4 },
  Track: { Kind: { Audio: "audio" } },
  RoomEvent: {
    TrackSubscribed: "track",
    TrackUnsubscribed: "untrack",
    Disconnected: "end",
    ParticipantConnected: "participant",
    ParticipantDisconnected: "left",
    ParticipantAttributesChanged: "attributes",
    ConnectionStateChanged: "connection",
    DataReceived: "data",
  },
  RpcError: class extends Error {},
  Room: class {
    state = "connected";
    methods = new Map();
    events = new Map();
    remoteParticipants = new Map([
      [
        "agent",
        {
          identity: "agent",
          kind: 4,
          attributes: { "sakshi.ready": "true", "lk.agent.state": "listening" },
        },
      ],
      ["other", { identity: "other", kind: 0, attributes: {} }],
    ]);
    localParticipant = {
      setMicrophoneEnabled: fake.mic,
      performRpc: vi.fn(async ({ method }: any) =>
        JSON.stringify(
          method === "voice.interrupt"
            ? { interrupted: true }
            : { accepted: true },
        ),
      ),
    };
    constructor() {
      fake.rooms.push(this);
      if (!fake.ready)
        this.remoteParticipants.get("agent")!.attributes["sakshi.ready"] =
          "false";
    }
    registerRpcMethod(name: string, handler: any) {
      this.methods.set(name, handler);
    }
    registerTextStreamHandler(_topic: string, handler: any) {
      this.events.set("transcript", handler);
    }
    on(name: string, handler: any) {
      this.events.set(name, handler);
      return this;
    }
    async connect() {
      await fake.connectHook?.(this);
    }
    async startAudio() {}
    async disconnect() {}
  },
}));
import { VoiceSession } from "../src/voice/session";
import { microphoneLease } from "../src/ui/voice";
const callbacks = () => ({
  notebook: vi.fn(async () => ({ reply: { say: "Confirm" } })),
  message: vi.fn(),
  state: vi.fn(),
  ended: vi.fn(),
});
afterEach(() => {
  vi.unstubAllGlobals();
  fake.rooms = [];
  fake.mic.mockReset();
  fake.mic.mockResolvedValue(undefined);
  fake.ready = true;
  fake.connectHook = undefined;
});
const credentials = () =>
  vi.stubGlobal(
    "fetch",
    async () =>
      new Response(JSON.stringify({ url: "ws://localhost", token: "test" })),
  );
describe("Voice-Starter lifecycle adapted for Sakshi", () => {
  it("does not accept worker playout evidence when the browser has no audible output", async () => {
    credentials();
    const c = callbacks(), voice = new VoiceSession(c);
    await voice.start("en-IN", true, false);
    const rpc = fake.rooms[0].methods.get("sakshi.notebook");
    await rpc({ callerIdentity: "agent", payload: JSON.stringify({ action: "turn", turnId: "turn", text: "work" }) });
    await rpc({ callerIdentity: "agent", payload: JSON.stringify({ action: "response_started", turnId: "turn", responseId: "speech" }) });
    await rpc({ callerIdentity: "agent", payload: JSON.stringify({ action: "response_completed", turnId: "turn", responseId: "speech", status: "completed", items: [], reviewPresentation: { id: "review", revision: 1, played: true } }) });
    expect(c.notebook).toHaveBeenLastCalledWith(expect.objectContaining({ reviewPresentation: { id: "review", revision: 1, played: false } }));
    await rpc({ callerIdentity: "agent", payload: JSON.stringify({ action: "turn", turnId: "approve", text: "yes", heardReviewId: "local-review" }) });
    expect(c.notebook).toHaveBeenLastCalledWith(expect.objectContaining({ heardReviewId: null }));
    voice.close();
  });
  it("prevents a pending permission result from enabling capture after leaving Speak", async () => {
    credentials();
    let release!: () => void;
    fake.mic.mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve; }));
    const c = callbacks(), voice = new VoiceSession(c);
    const starting = voice.start("en-IN");
    await vi.waitFor(() => expect(fake.mic).toHaveBeenCalledWith(true));
    voice.allowCapture(false);
    release(); await starting;
    expect(voice.microphoneEnabled).toBe(false);
    expect(fake.mic).toHaveBeenCalledWith(false);
    await expect(voice.setMicrophone(true)).rejects.toThrow("outside Speak");
    expect(c.ended).not.toHaveBeenCalled();
    voice.allowCapture(true);
    expect(voice.microphoneEnabled).toBe(false); // Returning never restarts capture.
    voice.close();
  });
  it("enables output in an upgraded text session without capturing microphone audio", async () => {
    credentials();
    const silent = new VoiceSession(callbacks());
    await silent.start("en-IN", true, false);
    await expect(silent.setOutput(true)).rejects.toThrow("Reconnect");
    silent.close();
    const audible = new VoiceSession(callbacks());
    await audible.start("en-IN", true, true);
    await audible.setOutput(true);
    expect(audible.supportsAudioOutput).toBe(true);
    expect(audible.microphoneEnabled).toBe(false);
    expect(fake.mic).not.toHaveBeenCalledWith(true);
    audible.close();
  });
  it("uses the native final response once and rejects late streams from that response", async () => {
    credentials();
    const c = callbacks(), voice = new VoiceSession(c);
    await voice.start("en-IN", true, false);
    const rpc = fake.rooms[0].methods.get("sakshi.notebook");
    await rpc({ callerIdentity: "agent", payload: JSON.stringify({ action: "turn", turnId: "turn", text: "balance" }) });
    await rpc({ callerIdentity: "agent", payload: JSON.stringify({ action: "response_started", turnId: "turn", responseId: "response" }) });
    await rpc({ callerIdentity: "agent", payload: JSON.stringify({ action: "response_completed", turnId: "turn", responseId: "response", status: "completed", items: [{ id: "answer", text: "500 pending" }] }) });
    const reader = { info: { id: "late", attributes: { "sakshi.turnId": "turn", "sakshi.responseId": "response" } }, async *[Symbol.asyncIterator]() { yield "old fragment"; } };
    await fake.rooms[0].events.get("transcript")(reader, { identity: "agent" });
    expect(c.message).toHaveBeenCalledExactlyOnceWith("reply:response", "assistant", "500 pending", { turnId: "turn", responseId: "response", interrupted: false, final: true });
    voice.close();
  });
  it("mutes capture without ending text connectivity or claiming to listen", async () => {
    credentials();
    const c = callbacks(), voice = new VoiceSession(c);
    await voice.start("en-IN");
    await voice.setMicrophone(false);
    expect(voice.microphoneEnabled).toBe(false);
    expect(c.ended).not.toHaveBeenCalled();
    await voice.sendText("How much is pending?", "stable-input");
    expect(fake.rooms[0].localParticipant.performRpc).toHaveBeenCalledWith(expect.objectContaining({
      method: "voice.text", payload: JSON.stringify({ text: "How much is pending?", id: "stable-input" }),
    }));
    await voice.setMicrophone(true);
    expect(voice.microphoneEnabled).toBe(true);
    voice.close();
  });
  it("reports a silent text-only session as idle and cannot publish without an upgrade", async () => {
    credentials();
    const c = callbacks(), voice = new VoiceSession(c);
    await voice.start("en-IN", true, false);
    expect(c.state).toHaveBeenLastCalledWith("idle");
    expect(voice.supportsMicrophone).toBe(false);
    await expect(voice.setMicrophone(true)).rejects.toThrow();
    expect(fake.mic).not.toHaveBeenCalled();
    voice.close();
  });
  it("drops late caption fragments after another user turn is admitted", async () => {
    credentials();
    const c = callbacks(), voice = new VoiceSession(c);
    await voice.start("en-IN", true, false);
    let resume!: () => void;
    const rpc = fake.rooms[0].methods.get("sakshi.notebook");
    await rpc({ callerIdentity: "agent", payload: JSON.stringify({ action: "turn", turnId: "old-turn", text: "hello" }) });
    await rpc({ callerIdentity: "agent", payload: JSON.stringify({ action: "response_started", turnId: "old-turn", responseId: "old-response" }) });
    const reader = {
      info: { id: "old-stream", attributes: { "sakshi.turnId": "old-turn", "sakshi.responseId": "old-response" } },
      async *[Symbol.asyncIterator]() {
        yield "old";
        await new Promise<void>(resolve => { resume = resolve; });
        yield " obsolete";
      },
    };
    const reading = fake.rooms[0].events.get("transcript")(reader, { identity: "agent" });
    await vi.waitFor(() => expect(c.message).toHaveBeenCalledWith("reply:old-response", "assistant", "old", { turnId: "old-turn", responseId: "old-response" }));
    await fake.rooms[0].methods.get("sakshi.notebook")({ callerIdentity: "agent",
      payload: JSON.stringify({ action: "turn", turnId: "new-turn", text: "actually 600" }) });
    resume(); await reading;
    expect(c.message).toHaveBeenCalledTimes(1);
    voice.close();
  });
  it("binds one agent and rejects other participants from notebook RPC", async () => {
    credentials();
    const c = callbacks(),
      voice = new VoiceSession(c);
    await voice.start("en-IN");
    const rpc = fake.rooms[0].methods.get("sakshi.notebook");
    await expect(
      rpc({ callerIdentity: "other", payload: '{"action":"context"}' }),
    ).rejects.toThrow();
    await rpc({ callerIdentity: "agent", payload: '{"action":"context"}' });
    expect(c.notebook).toHaveBeenCalledOnce();
    voice.close();
  });
  it("keeps microphone ownership until an outstanding permission request settles", async () => {
    credentials();
    let resume!: () => void;
    fake.mic.mockImplementationOnce(
      () => new Promise<void>((r) => (resume = r)),
    );
    const voice = new VoiceSession(callbacks());
    const start = voice.start("en-IN");
    await vi.waitFor(() => expect(fake.mic).toHaveBeenCalledWith(true));
    voice.close();
    expect(microphoneLease.acquire()).toBeNull();
    resume();
    await start;
    expect(fake.mic).toHaveBeenCalledWith(false);
    const lease = microphoneLease.acquire();
    expect(lease).not.toBeNull();
    if (lease) microphoneLease.release(lease);
  });
  it("connects text-only without microphone and uses native text/interrupt RPC", async () => {
    credentials();
    const voice = new VoiceSession(callbacks());
    await voice.start("hi-IN", true);
    expect(fake.mic).not.toHaveBeenCalled();
    await voice.sendText("last five days");
    await voice.interrupt();
    expect(fake.rooms[0].localParticipant.performRpc).toHaveBeenCalledWith(
      expect.objectContaining({ method: "voice.text" }),
    );
    voice.close();
    await expect(voice.sendText("yes")).rejects.toThrow();
  });
  it("rejects late notebook callbacks after close", async () => {
    credentials();
    const c = callbacks(),
      voice = new VoiceSession(c);
    await voice.start("te-IN", true);
    voice.close();
    await expect(
      fake.rooms[0].methods.get("sakshi.notebook")({
        callerIdentity: "agent",
        payload: '{"action":"turn","text":"yes"}',
      }),
    ).rejects.toThrow();
    expect(c.notebook).not.toHaveBeenCalled();
  });
  it("authenticates transcripts and never displays text from another participant", async () => {
    credentials();
    const c = callbacks(),
      voice = new VoiceSession(c);
    await voice.start("en-IN", true);
    const rpc = fake.rooms[0].methods.get("sakshi.notebook");
    await rpc({ callerIdentity: "agent", payload: JSON.stringify({ action: "turn", turnId: "turn", text: "hello" }) });
    await rpc({ callerIdentity: "agent", payload: JSON.stringify({ action: "response_started", turnId: "turn", responseId: "response" }) });
    const reader = {
      info: { id: "message", attributes: { "sakshi.turnId": "turn", "sakshi.responseId": "response" } },
      async *[Symbol.asyncIterator]() {
        yield "Hello";
      },
    };
    await fake.rooms[0].events.get("transcript")(reader, { identity: "other" });
    expect(c.message).not.toHaveBeenCalled();
    await fake.rooms[0].events.get("transcript")(reader, { identity: "agent" });
    expect(c.message).toHaveBeenCalledWith("reply:response", "assistant", "Hello", { turnId: "turn", responseId: "response" });
    voice.close();
  });
});

describe("native readback lifecycle", () => {
  it("waits for actual speaking/idle transitions and reports first playback once", async () => {
    credentials();
    const voice = new VoiceSession(callbacks());
    await voice.start("en-IN", true);
    const room = fake.rooms[0];
    const first = vi.fn();
    const audio = {
      hidden: false,
      onplaying: undefined as undefined | (() => void),
      pause: vi.fn(),
      remove: vi.fn(),
    };
    vi.stubGlobal("document", { body: { append: vi.fn() } });
    room.events.get("track")(
      { kind: "audio", attach: () => audio },
      null,
      room.remoteParticipants.get("agent"),
    );
    const result = voice.readback("Exact saved notebook answer", first);
    const agent = room.remoteParticipants.get("agent");
    agent.attributes["lk.agent.state"] = "speaking";
    room.events.get("attributes")();
    audio.onplaying?.();
    audio.onplaying?.();
    expect(first).toHaveBeenCalledOnce();
    agent.attributes["lk.agent.state"] = "listening";
    room.events.get("attributes")();
    await result;
    voice.close();
    expect(audio.pause).toHaveBeenCalled();
  });
  it("settles a pending readback when the session is closed", async () => {
    credentials();
    const voice = new VoiceSession(callbacks());
    await voice.start("en-IN", true);
    const result = voice.readback("Read statement");
    voice.close();
    await expect(result).rejects.toThrow();
  });
});

it("authenticates an early notebook RPC after the participant roster arrives", async () => {
  credentials();
  const c = callbacks();
  fake.connectHook = async (room) => {
    const agent = room.remoteParticipants.get("agent");
    room.remoteParticipants.clear();
    const pending = room.methods.get("sakshi.notebook")({
      callerIdentity: "agent",
      payload: '{"action":"context"}',
    });
    setTimeout(() => room.remoteParticipants.set("agent", agent), 25);
    await pending;
  };
  const voice = new VoiceSession(c);
  try {
    await voice.start("en-IN");
    expect(c.notebook).toHaveBeenCalledOnce();
    expect(fake.mic).toHaveBeenCalledWith(true);
  } finally {
    voice.close();
  }
});
