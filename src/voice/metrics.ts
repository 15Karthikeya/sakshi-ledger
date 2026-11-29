export type MetricName =
  | "understanding"
  | "endpointDelay"
  | "stt"
  | "intent"
  | "ttsFirstAudio"
  | "endToEnd"
  | "speechEndToAudio"
  | "taskTime";

/** VoiceMetricsCollector: records real measurements only; no fabricated numbers. */
export class VoiceMetricsCollector {
  private data = new Map<MetricName, number[]>();
  private marks = new Map<string, number>();
  private outcomes: string[] = [];
  outcome(
    name:
      | "capture_completed"
      | "capture_canceled"
      | "capture_failed"
      | "no_speech"
      | "playback_completed"
      | "playback_canceled"
      | "playback_failed"
      | "understanding_local"
      | "understanding_completed"
      | "understanding_fallback",
  ) {
    this.outcomes.push(name);
    if (this.outcomes.length > 200) this.outcomes.shift();
  }
  outcomeSummary(): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const name of this.outcomes) counts[name] = (counts[name] ?? 0) + 1;
    return counts;
  }
  mark(k: string) {
    this.marks.set(k, performance.now());
  }
  since(k: string) {
    const t = this.marks.get(k);
    return t === undefined ? undefined : performance.now() - t;
  }
  record(name: MetricName, ms: number | undefined) {
    if (ms === undefined || !isFinite(ms) || ms < 0) return;
    this.data.set(
      name,
      [...(this.data.get(name) ?? []), Math.round(ms)].slice(-200),
    );
  }
  summary(): Record<
    string,
    { n: number; median: number; p95: number; max: number }
  > {
    const out: Record<
      string,
      { n: number; median: number; p95: number; max: number }
    > = {};
    for (const [k, v] of this.data) {
      const s = [...v].sort((a, b) => a - b);
      out[k] = {
        n: s.length,
        median: s[Math.floor(s.length / 2)],
        p95: s[Math.ceil(s.length * 0.95) - 1],
        max: s[s.length - 1],
      };
    }
    return out;
  }
  reset() {
    this.data.clear();
    this.marks.clear();
    this.outcomes = [];
  }
}
