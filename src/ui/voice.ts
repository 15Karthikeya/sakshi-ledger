import { BrowserSTT, BrowserTTS } from "../voice/browserProviders";
import { SarvamRecorderSTT, SarvamTTS } from "../voice/sarvamProviders";
import type { SpeechRecognitionProvider, SpeechSynthesisProvider } from "../voice/types";

export interface VoiceKit { stt: SpeechRecognitionProvider[]; tts: SpeechSynthesisProvider[] }

/** Adapter selection: Sarvam first when the server has a key, browser speech as fallback, typed input always works. */
export function createVoiceKit(sarvam: boolean): VoiceKit {
  const stt: SpeechRecognitionProvider[] = [];
  const tts: SpeechSynthesisProvider[] = [];
  if (sarvam) { const s = new SarvamRecorderSTT(); if (s.isAvailable()) stt.push(s); tts.push(new SarvamTTS()); }
  const b = new BrowserSTT(); if (b.isAvailable()) stt.push(b);
  const bt = new BrowserTTS(); if (bt.isAvailable()) tts.push(bt);
  return { stt, tts };
}
