export interface VoiceLimits {
  perIpMinute: number;
  globalMinute: number;
  daily: number;
  concurrent: number;
}
/** Per-process circuit breaker. Provider-side account budgets remain the final spend limit. */
export class VoiceGuard {
  private hits = new Map<string, { count: number; minute: number }>();
  private minute = -1;
  private count = 0;
  private day = -1;
  private daily = 0;
  private active = 0;
  constructor(private limits: VoiceLimits) {}
  claim(
    ip: string,
    now = Date.now(),
  ): { status: number; retryAfter: number; release?: () => void } {
    const minute = Math.floor(now / 60000),
      day = Math.floor(now / 86400000);
    if (minute !== this.minute) {
      this.minute = minute;
      this.count = 0;
      this.hits.clear();
    }
    if (day !== this.day) {
      this.day = day;
      this.daily = 0;
    }
    if (this.daily >= this.limits.daily)
      return {
        status: 429,
        retryAfter: Math.ceil(((day + 1) * 86400000 - now) / 1000),
      };
    const hit = this.hits.get(ip);
    if (
      (hit?.count ?? 0) >= this.limits.perIpMinute ||
      this.count >= this.limits.globalMinute
    )
      return { status: 429, retryAfter: 60 };
    if (this.active >= this.limits.concurrent)
      return { status: 503, retryAfter: 3 };
    if (!hit && this.hits.size >= 10000) return { status: 429, retryAfter: 60 };
    this.hits.set(ip, { count: (hit?.count ?? 0) + 1, minute });
    this.count++;
    this.daily++;
    this.active++;
    let released = false;
    return {
      status: 200,
      retryAfter: 0,
      release: () => {
        if (!released) {
          released = true;
          this.active--;
        }
      },
    };
  }
}
