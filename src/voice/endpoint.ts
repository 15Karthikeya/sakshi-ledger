/** Conservative energy endpointing. This does not identify or verify a speaker. */
export class SpeechEndpoint {
  private candidate = 0;
  private noise = 0.004;
  private previous: number;
  lastVoice: number;
  speaking = false;
  constructor(
    private start: number,
    private silenceMs: number,
  ) {
    this.previous = this.lastVoice = start;
  }
  update(rms: number, now: number): boolean {
    const elapsed = Math.min(100, Math.max(0, now - this.previous));
    this.previous = now;
    const threshold = Math.max(0.009, Math.min(0.045, this.noise * 2.8));
    if (rms > threshold) {
      this.candidate += elapsed;
      this.lastVoice = now;
      if (this.candidate >= 250) this.speaking = true;
    } else {
      this.candidate = 0;
      if (!this.speaking) this.noise = 0.95 * this.noise + 0.05 * rms;
    }
    return (
      (this.speaking && now - this.lastVoice >= this.silenceMs) ||
      (!this.speaking && now - this.start >= 7000) ||
      now - this.start >= 25000
    );
  }
}
