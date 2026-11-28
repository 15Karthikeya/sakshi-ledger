import type { ListenOptions, ListenResult, SpeechRecognitionProvider, SpeechSynthesisProvider } from "./types";

/* eslint-disable @typescript-eslint/no-explicit-any */
export class BrowserSTT implements SpeechRecognitionProvider {
  readonly name = "browser";
  private rec: any = null;
  isAvailable() { return typeof window !== "undefined" && !!((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition); }
  stop() { try { this.rec?.stop(); } catch { /* already stopped */ } }
  listen(o: ListenOptions): Promise<ListenResult> {
    if (this.rec) return Promise.reject(new Error("already listening"));
    const Ctor = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    return new Promise((resolve, reject) => {
      const r = new Ctor();
      this.rec = r;
      r.lang = o.lang; r.interimResults = false; r.continuous = false; r.maxAlternatives = 1;
      let text = "";
      const t0 = performance.now();
      let settled = false;
      const done = (result?: ListenResult, error?: Error) => {
        if (settled) return;
        settled = true;
        this.rec = null;
        o.signal.removeEventListener("abort", onAbort);
        if (error) reject(error);
        else resolve(result!);
      };
      const onAbort = () => { try { r.abort(); } catch { /* noop */ } };
      o.signal.addEventListener("abort", onAbort);
      r.onresult = (e: any) => { text = Array.from(e.results).map((x: any) => x[0].transcript).join(" "); };
      r.onerror = (e: any) => done(undefined, new Error(e.error || "speech error"));
      r.onend = () => done({ text, sttMs: performance.now() - t0, aborted: o.signal.aborted });
      try { o.signal.throwIfAborted(); r.start(); }
      catch (error) { done(undefined, error instanceof Error ? error : new Error("Could not start speech recognition")); }
    });
  }
}

export class BrowserTTS implements SpeechSynthesisProvider {
  readonly name = "browser";
  isAvailable() { return typeof window !== "undefined" && "speechSynthesis" in window; }
  private finish?: () => void;
  stop() {
    window.speechSynthesis?.cancel();
    this.finish?.();
  }
  speak(text: string, lang: string, onFirstAudio?: () => void): Promise<void> {
    return new Promise((resolve) => {
      this.stop();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = lang;
      u.onstart = () => onFirstAudio?.();
      const finish = () => {
        if (this.finish !== finish) return;
        this.finish = undefined;
        resolve();
      };
      this.finish = finish;
      u.onend = finish;
      u.onerror = finish;
      window.speechSynthesis.speak(u);
    });
  }
}
