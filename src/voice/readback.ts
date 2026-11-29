import type { Lang } from "../domain/types";
import type { SpeechSynthesisProvider } from "./types";
import type { VoiceSession } from "./session";

export class RuntimeReadback implements SpeechSynthesisProvider {
  readonly name = "voice-runtime";
  private owned?: VoiceSession;
  constructor(private available: () => boolean = () => true) {}
  isAvailable() {
    return this.available();
  }
  stop() {
    this.owned?.close();
    this.owned = undefined;
  }
  async speak(text: string, lang: Lang, first?: () => void) {
    this.stop();
    const { VoiceSession, activeVoiceSession } = await import("./session");
    let voice = activeVoiceSession();
    if (!voice) {
      voice = new VoiceSession({
        notebook: async (value) => (value as { action?: string })?.action === "history"
          ? { messages: [] } : { accepted: true },
        message: () => {},
        state: () => {},
        ended: () => {},
      });
      this.owned = voice;
      await voice.start(lang, true);
    }
    try {
      await voice.readback(text, first);
    } finally {
      if (this.owned === voice) {
        voice.close();
        this.owned = undefined;
      }
    }
  }
}
