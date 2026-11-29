import { BrowserSTT, BrowserTTS } from "../voice/browserProviders";
import { SarvamRecorderSTT, SarvamTTS } from "../voice/sarvamProviders";
import type {
  SpeechRecognitionProvider,
  SpeechSynthesisProvider,
} from "../voice/types";
import { SpeechPlayback } from "../voice/playback";

export interface VoiceKit {
  stt: SpeechRecognitionProvider[];
  tts: SpeechSynthesisProvider[];
  playback: SpeechPlayback;
}

// Permission prompts may outlive the screen. Hold ownership until capture settles.
class MicrophoneLease {
  private owner: AbortController | null = null;
  acquire() {
    if (this.owner) return null;
    return (this.owner = new AbortController());
  }
  release(owner: AbortController) {
    if (this.owner === owner) this.owner = null;
  }
}
export const microphoneLease = new MicrophoneLease();

export function cloudReadbackAllowed(): boolean {
  try {
    return localStorage.getItem("sakshi.cloudReadback") === "on";
  } catch {
    return false;
  }
}

/** Adapter selection: Sarvam first when the server has a key, browser speech as fallback, typed input always works. */
export function createVoiceKit(sarvam: boolean): VoiceKit {
  const stt: SpeechRecognitionProvider[] = [];
  const tts: SpeechSynthesisProvider[] = [];
  if (sarvam) {
    const s = new SarvamRecorderSTT();
    if (s.isAvailable()) stt.push(s);
    tts.push(new SarvamTTS());
  }
  const b = new BrowserSTT();
  if (b.isAvailable()) stt.push(b);
  const bt = new BrowserTTS();
  if (bt.isAvailable()) tts.push(bt);
  return {
    stt,
    tts,
    playback: new SpeechPlayback(tts, () => cloudReadbackAllowed()),
  };
}
