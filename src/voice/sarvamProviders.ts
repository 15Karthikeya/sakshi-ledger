import { abortable, fetchBounded } from "./http";
import { SpeechEndpoint } from "./endpoint";
import type {
  ListenOptions,
  ListenResult,
  SpeechRecognitionProvider,
  SpeechSynthesisProvider,
} from "./types";

const SILENCE = { short: 650, long: 1600 }; // confirmation only; amount/name answers allow thinking pauses

/** Records with MediaRecorder + energy VAD, sends the clip to our backend (/api/stt). Never stores audio. */
export class SarvamRecorderSTT implements SpeechRecognitionProvider {
  readonly name = "sarvam";
  private stopNow: (() => void) | null = null;
  isAvailable() {
    return (
      typeof MediaRecorder !== "undefined" &&
      !!navigator.mediaDevices?.getUserMedia
    );
  }
  stop() {
    this.stopNow?.();
  }

  async listen(o: ListenOptions): Promise<ListenResult> {
    if (this.stopNow) throw new Error("already listening"); // one microphone session at a time
    let stopRequested = false;
    this.stopNow = () => {
      stopRequested = true;
    };
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
    } catch (e) {
      this.stopNow = null;
      throw e;
    }

    if (o.signal.aborted || stopRequested) {
      stream.getTracks().forEach((track) => track.stop());
      this.stopNow = null;
      return { text: "", aborted: true };
    }

    let ac: AudioContext | undefined;
    let cleanup = () => {};
    try {
      ac = new AudioContext();
      const resume = new AbortController();
      const cancelResume = () => resume.abort(o.signal.reason);
      o.signal.addEventListener("abort", cancelResume, { once: true });
      const resumeTimer = setTimeout(
        () => resume.abort(new Error("Audio device did not start")),
        2500,
      );
      try {
        o.signal.throwIfAborted();
        await abortable(ac.resume(), resume.signal);
      } finally {
        clearTimeout(resumeTimer);
        o.signal.removeEventListener("abort", cancelResume);
      }
      const an = ac.createAnalyser();
      an.fftSize = 1024;
      ac.createMediaStreamSource(stream).connect(an);
      const mimeType = [
        "audio/webm;codecs=opus",
        "audio/mp4",
        "audio/ogg;codecs=opus",
      ].find((type) => MediaRecorder.isTypeSupported(type));
      const rec = new MediaRecorder(
        stream,
        mimeType ? { mimeType, audioBitsPerSecond: 32000 } : undefined,
      );
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      const buf = new Float32Array(an.fftSize);
      const silenceMs = SILENCE[o.mode];
      const t0 = performance.now();
      const endpoint = new SpeechEndpoint(t0, silenceMs);
      let endpointAt = 0,
        aborted = false;

      let iv: ReturnType<typeof setInterval> | undefined;
      let recordingWatchdog: ReturnType<typeof setTimeout> | undefined;
      let abandon = () => {};
      const recorded = new Promise<Blob>((resolve, reject) => {
        abandon = () => resolve(new Blob());
        recordingWatchdog = setTimeout(
          () => reject(new Error("Recorder did not finish")),
          30000,
        );
        rec.onstop = () =>
          resolve(new Blob(chunks, { type: rec.mimeType || "audio/webm" }));
        rec.onerror = () =>
          reject(new Error("Recording failed. Please try again."));
      });
      const finish = () => {
        if (!endpointAt) {
          endpointAt = performance.now();
          clearInterval(iv);
          if (rec.state !== "inactive") rec.stop();
        }
      };
      const onAbort = () => {
        aborted = true;
        finish();
        abandon();
      };
      o.signal.addEventListener("abort", onAbort);
      cleanup = () => {
        clearInterval(iv);
        clearTimeout(recordingWatchdog);
        o.signal.removeEventListener("abort", onAbort);
        if (rec.state !== "inactive") rec.stop();
        rec.ondataavailable = rec.onstop = rec.onerror = null;
      };
      this.stopNow = finish;
      rec.start();
      o.onReady?.();

      iv = setInterval(() => {
        an.getFloatTimeDomainData(buf);
        let sum = 0;
        for (const v of buf) sum += v * v;
        const rms = Math.sqrt(sum / buf.length);
        o.onLevel?.(rms);
        const now = performance.now();
        if (endpoint.update(rms, now)) finish();
      }, 50);
      if (o.signal.aborted) onAbort();
      else if (stopRequested) finish();

      const blob = await recorded;
      cleanup();
      stream.getTracks().forEach((track) => track.stop());
      await ac.close();
      ac = undefined;
      const endpointDelayMs = endpoint.speaking
        ? endpointAt - endpoint.lastVoice
        : undefined;
      if (aborted || !endpoint.speaking)
        return { text: "", aborted, endpointDelayMs };
      o.onTranscribing?.();

      const t1 = performance.now();
      const qs = new URLSearchParams({ lang: o.lang });
      const terms: string[] = [];
      let headerLength = 0;
      for (const term of [...new Set(o.keyterms)]
        .filter((term) => term.length <= 64)
        .slice(0, 50)) {
        const encoded = encodeURIComponent(term);
        if (headerLength + encoded.length + 1 > 4096) break;
        terms.push(encoded);
        headerLength += encoded.length + 1;
      }
      const keyterms = terms.join(",");
      const r = await fetchBounded(`/api/stt?${qs}`, {
        method: "POST",
        headers: { "Content-Type": blob.type, "X-Sakshi-Keyterms": keyterms },
        body: blob,
        signal: o.signal,
        timeoutMs: 12000,
        retries: 0,
      });
      if (!r.ok) throw new Error(`STT failed (${r.status})`);
      const j = (await r.json()) as { transcript?: string };
      return {
        text: j.transcript ?? "",
        endpointDelayMs,
        sttMs: performance.now() - t1,
        speechEndedAt: endpoint.lastVoice,
      };
    } finally {
      cleanup();
      stream.getTracks().forEach((track) => track.stop());
      if (ac) void ac.close().catch(() => {});
      this.stopNow = null;
    }
  }
}

export class SarvamTTS implements SpeechSynthesisProvider {
  readonly name = "sarvam";
  private audio: HTMLAudioElement | null = null;
  private ctl: AbortController | null = null;
  private finish: (() => void) | null = null;
  isAvailable() {
    return true;
  }
  stop() {
    this.ctl?.abort();
    this.audio?.pause();
    this.audio = null;
    this.finish?.();
  }

  async speak(
    text: string,
    lang: string,
    onFirstAudio?: () => void,
  ): Promise<void> {
    this.stop();
    const ctl = (this.ctl = new AbortController());
    let r: Response;
    try {
      r = await fetchBounded("/api/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, lang }),
        signal: ctl.signal,
        timeoutMs: 8000,
        retries: 0,
      });
    } catch (error) {
      if (ctl.signal.aborted) return;
      throw error;
    }
    if (!r.ok) throw new Error(`TTS failed (${r.status})`);
    const { audio, mime } = (await r.json()) as { audio: string; mime: string };
    if (ctl.signal.aborted) return; // stopped while fetching: stale response, do not play
    const a = (this.audio = new Audio(`data:${mime};base64,${audio}`));
    return new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        a.onplaying = a.onended = a.onerror = null;
        a.pause();
        a.removeAttribute("src");
        a.load();
        if (this.audio === a) this.audio = null;
        this.finish = null;
      };
      this.finish = () => {
        cleanup();
        resolve();
      };
      let firstAudio = false;
      a.onplaying = () => {
        if (!firstAudio) {
          firstAudio = true;
          onFirstAudio?.();
        }
      };
      const finish = this.finish;
      const fail = () => {
        if (this.audio !== a) return;
        cleanup();
        reject(new Error("Could not play speech audio"));
      };
      // Broken device playback must not hold a navigation turn forever.
      const timer = setTimeout(fail, 60000);
      a.onended = () => {
        if (this.audio === a) finish();
      };
      a.onerror = fail;
      void a.play().catch(fail);
    });
  }
}
