import { afterEach, describe, expect, it, vi } from "vitest";
import { BrowserSTT } from "../src/voice/browserProviders";
import { VoiceMetricsCollector } from "../src/voice/metrics";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("voice lifecycle", () => {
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
