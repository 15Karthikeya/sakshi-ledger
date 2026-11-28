export type MetricName = "endpointDelay" | "stt" | "intent" | "ttsFirstAudio" | "endToEnd" | "taskTime";

/** VoiceMetricsCollector: records real measurements only; no fabricated numbers. */
export class VoiceMetricsCollector {
  private data = new Map<MetricName, number[]>();
  private marks = new Map<string, number>();
  mark(k: string) { this.marks.set(k, performance.now()); }
  since(k: string) { const t = this.marks.get(k); return t === undefined ? undefined : performance.now() - t; }
  record(name: MetricName, ms: number | undefined) {
    if (ms === undefined || !isFinite(ms)) return;
    this.data.set(name, [...(this.data.get(name) ?? []), Math.round(ms)]);
  }
  summary(): Record<string, { n: number; median: number; max: number }> {
    const out: Record<string, { n: number; median: number; max: number }> = {};
    for (const [k, v] of this.data) {
      const s = [...v].sort((a, b) => a - b);
      out[k] = { n: s.length, median: s[Math.floor(s.length / 2)], max: s[s.length - 1] };
    }
    return out;
  }
  reset() { this.data.clear(); this.marks.clear(); }
}
