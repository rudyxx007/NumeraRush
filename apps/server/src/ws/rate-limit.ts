/**
 * Small sliding-window limiter. One instance per action and per key, where the
 * key is a user id or an IP address. Timestamps are pruned on every check, so
 * memory stays proportional to the actions in the last window.
 */
export interface RateLimiterOptions {
  limit: number;
  windowMs: number;
  now?: () => number;
}

export interface RateLimitDecision {
  allowed: boolean;
  retryAfterMs: number;
}

export class SlidingWindowLimiter {
  private readonly limit: number;
  private readonly windowMs: number;
  private readonly now: () => number;
  private readonly hits = new Map<string, number[]>();

  constructor(options: RateLimiterOptions) {
    this.limit = options.limit;
    this.windowMs = options.windowMs;
    this.now = options.now ?? (() => Date.now());
  }

  check(key: string): RateLimitDecision {
    const now = this.now();
    const cutoff = now - this.windowMs;
    const recent = (this.hits.get(key) ?? []).filter((at) => at > cutoff);

    if (recent.length >= this.limit) {
      this.hits.set(key, recent);
      const oldest = recent[0] ?? now;
      return { allowed: false, retryAfterMs: Math.max(0, oldest + this.windowMs - now) };
    }

    recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size > 5_000) this.prune(cutoff);
    return { allowed: true, retryAfterMs: 0 };
  }

  /** Forget one key, for example when its connection closes. */
  reset(key: string): void {
    this.hits.delete(key);
  }

  private prune(cutoff: number): void {
    for (const [key, timestamps] of this.hits) {
      const recent = timestamps.filter((at) => at > cutoff);
      if (recent.length === 0) this.hits.delete(key);
      else this.hits.set(key, recent);
    }
  }
}
