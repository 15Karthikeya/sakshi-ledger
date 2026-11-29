import { BrowserSTT, BrowserTTS } from "../voice/browserProviders";
import { RuntimeReadback } from "../voice/readback";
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

/** No-key speech compatibility and readback through the unified native runtime. */
export function createVoiceKit(runtimeAvailable: boolean | (() => boolean)): VoiceKit {
  const stt: SpeechRecognitionProvider[] = [];
  const tts: SpeechSynthesisProvider[] = [];
  if (runtimeAvailable) tts.push(new RuntimeReadback(typeof runtimeAvailable === "function" ? runtimeAvailable : () => runtimeAvailable));
  const b = new BrowserSTT();
  if (b.isAvailable()) stt.push(b);
  const bt = new BrowserTTS();
  if (bt.isAvailable()) tts.push(bt);
  return {
    stt,
    tts,
    playback: new SpeechPlayback(tts, provider => provider.isAvailable() && cloudReadbackAllowed()),
  };
}

/** Local mode has no model request; a cloud text conversation uses the voice runtime. */
export function cloudUnderstandingAllowed() {
  try {
    return localStorage.getItem("sakshi.cloudUnderstanding") === "on";
  } catch {
    return false;
  }
}
