import type { Lang } from "../domain/types";

export interface ListenOptions {
  lang: Lang;
  keyterms: string[];
  mode: "short" | "long";
  signal: AbortSignal;
  onLevel?: (rms: number) => void;
  onReady?: () => void;
  onTranscribing?: () => void;
}
export interface ListenResult {
  text: string;
  endpointDelayMs?: number;
  sttMs?: number;
  speechEndedAt?: number;
  aborted?: boolean;
}

export interface SpeechRecognitionProvider {
  readonly name: string;
  isAvailable(): boolean;
  listen(o: ListenOptions): Promise<ListenResult>;
  /** Manual stop: ends recording and still transcribes what was heard. */
  stop(): void;
}
export interface SpeechSynthesisProvider {
  readonly name: string;
  isAvailable(): boolean;
  /** Resolves when playback ends or is stopped. `onFirstAudio` fires when sound actually starts. */
  speak(text: string, lang: Lang, onFirstAudio?: () => void): Promise<void>;
  stop(): void;
}
