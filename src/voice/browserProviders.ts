import type {
  ListenOptions,
  ListenResult,
  SpeechRecognitionProvider,
  SpeechSynthesisProvider,
} from "./types";

/* eslint-disable @typescript-eslint/no-explicit-any */
export class BrowserSTT implements SpeechRecognitionProvider {
  readonly name = "browser";
  private rec: any = null;
  isAvailable() {
    return (
      typeof window !== "undefined" &&
      !!(
        (window as any).SpeechRecognition ||
        (window as any).webkitSpeechRecognition
      )
    );
  }
  stop() {
    try {
      this.rec?.stop();
    } catch {
      /* already stopped */
    }
  }
  listen(o: ListenOptions): Promise<ListenResult> {
    if (this.rec) return Promise.reject(new Error("already listening"));
    const Ctor =
      (window as any).SpeechRecognition ||
      (window as any).webkitSpeechRecognition;
    return new Promise((resolve, reject) => {
      const r = new Ctor();
      this.rec = r;
      r.lang = o.lang;
      r.interimResults = false;
      r.continuous = false;
      r.maxAlternatives = 1;
      let text = "";
      const t0 = performance.now();
      let settled = false;
      const timer = setTimeout(() => {
        try {
          r.abort();
        } catch {
          /* already ended */
        }
        done(
          undefined,
          new Error("Speech recognition timed out. Please try again."),
        );
      }, 30000);
      const done = (result?: ListenResult, error?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.rec = null;
        o.signal.removeEventListener("abort", onAbort);
        if (error) reject(error);
        else resolve(result!);
      };
      const onAbort = () => {
        try {
          r.abort();
        } catch {
          /* noop */
        }
        done({ text: "", aborted: true });
      };
      o.signal.addEventListener("abort", onAbort);
      r.onstart = () => {
        if (!settled) o.onReady?.();
      };
      r.onresult = (e: any) => {
        if (settled) return;
        text = Array.from(e.results)
          .map((x: any) => x[0].transcript)
          .join(" ");
        o.onTranscribing?.();
      };
      r.onerror = (e: any) =>
        done(undefined, new Error(e.error || "speech error"));
      r.onend = () =>
        done({
          text,
          sttMs: performance.now() - t0,
          aborted: o.signal.aborted,
        });
      try {
        o.signal.throwIfAborted();
        r.start();
      } catch (error) {
        done(
          undefined,
          error instanceof Error
            ? error
            : new Error("Could not start speech recognition"),
        );
      }
    });
  }
}

export class BrowserTTS implements SpeechSynthesisProvider {
  readonly name = "browser";
  isAvailable() {
    return typeof window !== "undefined" && "speechSynthesis" in window;
  }
  private finish?: () => void;
  stop() {
    window.speechSynthesis?.cancel();
    this.finish?.();
  }
  speak(text: string, lang: string, onFirstAudio?: () => void): Promise<void> {
    return new Promise((resolve, reject) => {
      this.stop();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = lang;
      let started = false;
      u.onstart = () => {
        if (this.finish === finish && !started) {
          started = true;
          onFirstAudio?.();
        }
      };
      const voices = window.speechSynthesis.getVoices?.() ?? [];
      const voice =
        voices.find((v) => v.lang.toLowerCase() === lang.toLowerCase()) ??
        voices.find((v) => v.lang.split("-")[0] === lang.split("-")[0]);
      if (voice) u.voice = voice;
      const cleanup = () => {
        clearTimeout(timer);
        u.onstart = u.onend = u.onerror = null;
        this.finish = undefined;
      };
      const finish = () => {
        if (this.finish !== finish) return;
        cleanup();
        resolve();
      };
      const fail = () => {
        if (this.finish !== finish) return;
        cleanup();
        window.speechSynthesis.cancel();
        reject(new Error("Browser speech failed"));
      };
      const timer = setTimeout(fail, 45000);
      this.finish = finish;
      u.onend = finish;
      u.onerror = fail;
      try {
        window.speechSynthesis.speak(u);
      } catch {
        fail();
      }
    });
  }
}
