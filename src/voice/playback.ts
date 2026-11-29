import type { Lang } from "../domain/types";
import type { SpeechSynthesisProvider } from "./types";

/** One owner for playback, fallback, and interruption across every screen. */
export class SpeechPlayback {
  private generation = 0;
  constructor(
    private providers: SpeechSynthesisProvider[],
    private allowed: (provider: SpeechSynthesisProvider) => boolean = () =>
      true,
  ) {}
  stop() {
    this.generation++;
    this.providers.forEach((p) => p.stop());
  }
  async speak(text: string, lang: Lang, first?: () => void): Promise<boolean> {
    this.stop();
    if (!this.providers.some(this.allowed)) return false;
    const turn = this.generation;
    for (const provider of this.providers) {
      if (!this.allowed(provider)) continue;
      if (turn !== this.generation) return false;
      let audible = false;
      try {
        await provider.speak(text, lang, () => {
          if (turn === this.generation && !audible) {
            audible = true;
            first?.();
          }
        });
        return turn === this.generation;
      } catch {
        if (turn !== this.generation) return false;
        provider.stop();
        if (audible) throw new Error("Speech interrupted after playback began");
      }
    }
    throw new Error("Speech unavailable");
  }
}
