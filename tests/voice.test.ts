import { afterEach, describe, expect, it, vi } from "vitest";
import { BrowserSTT } from "../src/voice/browserProviders";
import { SarvamRecorderSTT, SarvamTTS } from "../src/voice/sarvamProviders";
import { VoiceMetricsCollector } from "../src/voice/metrics";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("voice lifecycle", () => {
  it("never plays a speech response that arrives after stop", async () => {
    let respond!: (response: Response) => void;
    vi.stubGlobal(
      "fetch",
      () =>
        new Promise((resolve) => {
          respond = resolve;
        }),
    );
    const Audio = vi.fn();
    vi.stubGlobal("Audio", Audio);
    const provider = new SarvamTTS();
    const result = provider.speak("Please confirm", "en-IN");
    provider.stop();
    respond(new Response(JSON.stringify({ audio: "AA==", mime: "audio/wav" })));
    await result;
    expect(Audio).not.toHaveBeenCalled();
  });

  it("releases playback and its watchdog when speech is stopped", async () => {
    vi.useFakeTimers();
    let audio: any;
    const pause = vi.fn(),
      load = vi.fn(),
      first = vi.fn();
    vi.stubGlobal(
      "fetch",
      async () =>
        new Response(JSON.stringify({ audio: "AA==", mime: "audio/wav" })),
    );
    vi.stubGlobal(
      "Audio",
      class {
        constructor() {
          audio = this;
        }
        pause = pause;
        load = load;
        removeAttribute() {}
        play = async () => {};
      },
    );
    const provider = new SarvamTTS();
    const result = provider.speak("Please confirm", "en-IN", first);
    await vi.advanceTimersByTimeAsync(0);
    audio.onplaying();
    audio.onplaying();
    expect(first).toHaveBeenCalledOnce();
    provider.stop();
    await result;
    expect(pause).toHaveBeenCalled();
    expect(load).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
    expect(audio.onplaying).toBeNull();
  });

  it("settles cancellation even when the browser emits no end event", async () => {
    const abort = vi.fn();
    vi.stubGlobal("window", {
      SpeechRecognition: class {
        start() {}
        abort = abort;
      },
    });
    const provider = new BrowserSTT();
    const controller = new AbortController();
    const result = provider.listen({
      lang: "en-IN",
      keyterms: [],
      mode: "long",
      signal: controller.signal,
    });
    controller.abort();
    await expect(result).resolves.toMatchObject({ aborted: true, text: "" });
    expect(abort).toHaveBeenCalledOnce();
    // A canceled recognition must release its ownership for the next turn.
    const next = new AbortController();
    const retry = provider.listen({
      lang: "en-IN",
      keyterms: [],
      mode: "short",
      signal: next.signal,
    });
    next.abort();
    await expect(retry).resolves.toMatchObject({ aborted: true });
  });

  it("bounds a browser recognizer that never produces any events", async () => {
    vi.useFakeTimers();
    const abort = vi.fn();
    vi.stubGlobal("window", {
      SpeechRecognition: class {
        start() {}
        abort = abort;
      },
    });
    const result = new BrowserSTT().listen({
      lang: "en-IN",
      keyterms: [],
      mode: "long",
      signal: new AbortController().signal,
    });
    const assertion = expect(result).rejects.toThrow("timed out");
    await vi.advanceTimersByTimeAsync(30000);
    await assertion;
    expect(abort).toHaveBeenCalledOnce();
  });

  it("releases a microphone granted after the user has already stopped", async () => {
    let grant!: (stream: unknown) => void;
    const stop = vi.fn();
    vi.stubGlobal("navigator", {
      mediaDevices: {
        getUserMedia: () =>
          new Promise((resolve) => {
            grant = resolve;
          }),
      },
    });
    const provider = new SarvamRecorderSTT();
    const result = provider.listen({
      lang: "en-IN",
      keyterms: [],
      mode: "long",
      signal: new AbortController().signal,
    });
    provider.stop();
    grant({ getTracks: () => [{ stop }] });
    await expect(result).resolves.toMatchObject({ text: "", aborted: true });
    expect(stop).toHaveBeenCalledOnce();
  });

  it("clears the VAD timer and microphone when recording fails", async () => {
    vi.useFakeTimers();
    const stop = vi.fn(),
      close = vi.fn().mockResolvedValue(undefined);
    let recorder: any;
    vi.stubGlobal("navigator", {
      mediaDevices: {
        getUserMedia: async () => ({ getTracks: () => [{ stop }] }),
      },
    });
    vi.stubGlobal(
      "AudioContext",
      class {
        resume = async () => {};
        close = close;
        createAnalyser = () => ({ fftSize: 1024, getFloatTimeDomainData() {} });
        createMediaStreamSource = () => ({ connect() {} });
      },
    );
    vi.stubGlobal(
      "MediaRecorder",
      class {
        static isTypeSupported() {
          return true;
        }
        state = "inactive";
        constructor() {
          recorder = this;
        }
        start() {
          this.state = "recording";
        }
        stop() {
          this.state = "inactive";
        }
      },
    );
    const result = new SarvamRecorderSTT().listen({
      lang: "en-IN",
      keyterms: [],
      mode: "long",
      signal: new AbortController().signal,
    });
    const assertion = expect(result).rejects.toThrow("Recording failed");
    await vi.advanceTimersByTimeAsync(0);
    recorder.onerror();
    await assertion;
    expect(stop).toHaveBeenCalled();
    expect(close).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
});

it("keeps only bounded, valid latency observations and reports p95", () => {
  const metrics = new VoiceMetricsCollector();
  for (let i = 1; i <= 250; i++) metrics.record("stt", i);
  for (const invalid of [-1, NaN, Infinity, undefined])
    metrics.record("stt", invalid);
  expect(metrics.summary().stt).toEqual({
    n: 200,
    median: 151,
    p95: 240,
    max: 250,
  });
  metrics.reset();
  expect(metrics.summary()).toEqual({});
});
