import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchBounded } from "../src/voice/http";
import { SpeechPlayback } from "../src/voice/playback";
import { BrowserTTS } from "../src/voice/browserProviders";
import type { SpeechSynthesisProvider } from "../src/voice/types";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("voice response deadline", () => {
  it("times out a stalled body after successful headers", async () => {
    vi.useFakeTimers();
    const cancel = vi.fn();
    vi.stubGlobal(
      "fetch",
      async () => new Response(new ReadableStream({ cancel })),
    );
    const request = fetchBounded("/api/voice-session", { timeoutMs: 1000 });
    const assertion = expect(request).rejects.toMatchObject({
      name: "TimeoutError",
    });
    await vi.advanceTimersByTimeAsync(1000);
    await assertion;
    expect(cancel).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
  it("caller cancellation stops body consumption immediately", async () => {
    vi.stubGlobal("fetch", async () => new Response(new ReadableStream()));
    const controller = new AbortController();
    const request = fetchBounded("/api/voice-session", { signal: controller.signal });
    const assertion = expect(request).rejects.toMatchObject({
      name: "AbortError",
    });
    controller.abort();
    await assertion;
  });
  it("uses a single time budget across retries", async () => {
    vi.useFakeTimers();
    let calls = 0;
    vi.stubGlobal("fetch", async () => {
      calls++;
      if (calls === 1) {
        await new Promise((r) => setTimeout(r, 700));
        return new Response("busy", { status: 503 });
      }
      return new Response(new ReadableStream());
    });
    const result = fetchBounded("/api/voice-session", { timeoutMs: 1000, retries: 1 });
    const assertion = expect(result).rejects.toMatchObject({
      name: "TimeoutError",
    });
    await vi.advanceTimersByTimeAsync(1000);
    await assertion;
    expect(calls).toBe(2);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("does not retry quota errors", async () => {
    const fetch = vi.fn(async () => new Response("quota", { status: 429 }));
    vi.stubGlobal("fetch", fetch);
    expect((await fetchBounded("/api/voice-session", { retries: 1 })).status).toBe(429);
    expect(fetch).toHaveBeenCalledOnce();
  });
});

const provider = (
  name: string,
  speak: SpeechSynthesisProvider["speak"],
): SpeechSynthesisProvider => ({
  name,
  isAvailable: () => true,
  speak,
  stop: vi.fn(),
});
describe("shared playback", () => {
  it("uses browser fallback if cloud speech fails before audio", async () => {
    const fallback = vi.fn(async () => {});
    const playback = new SpeechPlayback([
      provider("cloud", async () => {
        throw new Error("offline");
      }),
      provider("browser", fallback),
    ]);
    expect(await playback.speak("Review", "en-IN")).toBe(true);
    expect(fallback).toHaveBeenCalledOnce();
  });
  it("does not repeat a partially spoken financial readback", async () => {
    const fallback = vi.fn(async () => {});
    const playback = new SpeechPlayback([
      provider("cloud", async (_text, _lang, first) => {
        first?.();
        throw new Error("lost playback");
      }),
      provider("browser", fallback),
    ]);
    await expect(playback.speak("Review", "en-IN")).rejects.toThrow(
      "after playback",
    );
    expect(fallback).not.toHaveBeenCalled();
  });
  it("does not start fallback after interruption", async () => {
    let fail!: (e: unknown) => void;
    const fallback = vi.fn(async () => {});
    const playback = new SpeechPlayback([
      provider(
        "cloud",
        () =>
          new Promise((_res, reject) => {
            fail = reject;
          }),
      ),
      provider("browser", fallback),
    ]);
    const result = playback.speak("Review", "en-IN");
    playback.stop();
    fail(new Error("canceled"));
    expect(await result).toBe(false);
    expect(fallback).not.toHaveBeenCalled();
  });
  it("bounds browser synthesis with missing native completion events", async () => {
    vi.useFakeTimers();
    const cancel = vi.fn();
    vi.stubGlobal("window", {
      speechSynthesis: { cancel, speak() {}, getVoices: () => [] },
    });
    vi.stubGlobal("SpeechSynthesisUtterance", class {});
    const result = new BrowserTTS().speak("Review", "en-IN");
    const assertion = expect(result).rejects.toThrow("Browser speech failed");
    await vi.advanceTimersByTimeAsync(45000);
    await assertion;
    expect(cancel).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
