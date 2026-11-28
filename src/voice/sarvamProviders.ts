import { fetchBounded } from "./http";
import type { ListenOptions, ListenResult, SpeechRecognitionProvider, SpeechSynthesisProvider } from "./types";

const VOICE_THRESHOLD = 0.015; // RMS; background noise below this never counts as speech
const MIN_SPEECH_MS = 250; // shorter blips (door slam, cough) are ignored
const SILENCE = { short: 700, long: 1600 }; // yes/no ends fast; wage descriptions allow pauses to recall an amount
const NO_SPEECH_TIMEOUT = 7000;
const MAX_MS = 25000;

/** Records with MediaRecorder + energy VAD, sends the clip to our backend (/api/stt). Never stores audio. */
export class SarvamRecorderSTT implements SpeechRecognitionProvider {
  readonly name = "sarvam";
  private stopNow: (() => void) | null = null;
  isAvailable() { return typeof MediaRecorder !== "undefined" && !!navigator.mediaDevices?.getUserMedia; }
  stop() { this.stopNow?.(); }

  async listen(o: ListenOptions): Promise<ListenResult> {
    if (this.stopNow) throw new Error("already listening"); // one microphone session at a time
    this.stopNow = () => {};
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (e) { this.stopNow = null; throw e; }

    if (o.signal.aborted) {
      stream.getTracks().forEach((track) => track.stop());
      this.stopNow = null;
      return { text: "", aborted: true };
    }

    let ac: AudioContext | undefined;
    try {
      ac = new AudioContext();
      const an = ac.createAnalyser();
      an.fftSize = 1024;
      ac.createMediaStreamSource(stream).connect(an);
      const rec = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      const buf = new Float32Array(an.fftSize);
      const silenceMs = SILENCE[o.mode];
      const t0 = performance.now();
      let speechMs = 0, lastVoice = t0, speaking = false, endpointAt = 0, aborted = false;



      const recorded = new Promise<Blob>((resolve) => { rec.onstop = () => resolve(new Blob(chunks, { type: rec.mimeType || "audio/webm" })); });
      const finish = () => { if (!endpointAt) { endpointAt = performance.now(); clearInterval(iv); if (rec.state !== "inactive") rec.stop(); } };
      const onAbort = () => { aborted = true; finish(); };
      o.signal.addEventListener("abort", onAbort);
      this.stopNow = finish;
      rec.start();

      const iv = setInterval(() => {
        an.getFloatTimeDomainData(buf);
        let sum = 0;
        for (const v of buf) sum += v * v;
        const rms = Math.sqrt(sum / buf.length);
        o.onLevel?.(rms);
        const now = performance.now();
        if (rms > VOICE_THRESHOLD) { speechMs += 50; lastVoice = now; if (speechMs >= MIN_SPEECH_MS) speaking = true; }
        if (speaking && now - lastVoice > silenceMs) finish();
        else if (!speaking && now - t0 > NO_SPEECH_TIMEOUT) finish();
        else if (now - t0 > MAX_MS) finish();
      }, 50);

      const blob = await recorded;
      o.signal.removeEventListener("abort", onAbort);
      stream.getTracks().forEach((track) => track.stop());
      const endpointDelayMs = speaking ? endpointAt - lastVoice : undefined;
      if (aborted || !speaking) return { text: "", aborted, endpointDelayMs };

      const t1 = performance.now();
      const qs = new URLSearchParams({ lang: o.lang });
      const terms: string[] = [];
      let headerLength = 0;
      for (const term of [...new Set(o.keyterms)].filter((term) => term.length <= 64).slice(0, 50)) {
        const encoded = encodeURIComponent(term);
        if (headerLength + encoded.length + 1 > 4096) break;
        terms.push(encoded);
        headerLength += encoded.length + 1;
      }
      const keyterms = terms.join(",");
      const r = await fetchBounded(`/api/stt?${qs}`, { method: "POST", headers: { "Content-Type": blob.type, "X-Sakshi-Keyterms": keyterms }, body: blob, signal: o.signal, timeoutMs: 15000, retries: 1 });
      if (!r.ok) throw new Error(`STT failed (${r.status})`);
      const j = (await r.json()) as { transcript?: string };
      return { text: j.transcript ?? "", endpointDelayMs, sttMs: performance.now() - t1 };
    } finally {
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
  isAvailable() { return true; }
  stop() { this.ctl?.abort(); this.audio?.pause(); this.audio = null; this.finish?.(); }

  async speak(text: string, lang: string, onFirstAudio?: () => void): Promise<void> {
    this.stop();
    const ctl = (this.ctl = new AbortController());
    const r = await fetchBounded("/api/tts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, lang }), signal: ctl.signal, timeoutMs: 15000, retries: 1 });
    if (!r.ok) throw new Error(`TTS failed (${r.status})`);
    const { audio, mime } = (await r.json()) as { audio: string; mime: string };
    if (ctl.signal.aborted) return; // stopped while fetching: stale response, do not play
    const a = (this.audio = new Audio(`data:${mime};base64,${audio}`));
    return new Promise<void>((resolve, reject) => {
      this.finish = () => { this.finish = null; resolve(); };
      a.onplaying = () => onFirstAudio?.();
      const finish = this.finish;
      const fail = () => {
        if (this.audio !== a) return;
        this.finish = null;
        this.audio = null;
        reject(new Error("Could not play speech audio"));
      };
      a.onended = () => { if (this.audio === a) finish(); };
      a.onerror = fail;
      void a.play().catch(fail);
    });
  }
}
