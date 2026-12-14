import { describe, expect, it } from 'vitest';
import { SlidingWindowLimiter } from './rate-limit';

function makeLimiter(limit: number, windowMs: number) {
  let now = 1_000;
  const limiter = new SlidingWindowLimiter({ limit, windowMs, now: () => now });
  return {
    limiter,
    advance(ms: number) {
      now += ms;
    },
  };
}

describe('SlidingWindowLimiter', () => {
  it('allows up to the limit inside one window and then blocks', () => {
    const { limiter } = makeLimiter(3, 60_000);

    expect(limiter.check('u1').allowed).toBe(true);
    expect(limiter.check('u1').allowed).toBe(true);
    expect(limiter.check('u1').allowed).toBe(true);

    const blocked = limiter.check('u1');
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterMs).toBe(60_000);
  });

  it('keeps separate budgets per key', () => {
    const { limiter } = makeLimiter(1, 1_000);

    expect(limiter.check('u1').allowed).toBe(true);
    expect(limiter.check('u1').allowed).toBe(false);
    expect(limiter.check('u2').allowed).toBe(true);
  });

  it('allows again once the window has passed', () => {
    const { limiter, advance } = makeLimiter(2, 10_000);

    limiter.check('ip');
    limiter.check('ip');
    expect(limiter.check('ip').allowed).toBe(false);

    advance(10_001);
    expect(limiter.check('ip').allowed).toBe(true);
  });

  it('counts a partial window, not a fixed bucket', () => {
    const { limiter, advance } = makeLimiter(2, 10_000);

    limiter.check('u1');
    advance(6_000);
    limiter.check('u1');
    expect(limiter.check('u1').allowed).toBe(false);

    // The first hit leaves the window here, so one slot opens again.
    advance(4_001);
    expect(limiter.check('u1').allowed).toBe(true);
  });

  it('reset() forgets a key', () => {
    const { limiter } = makeLimiter(1, 60_000);

    limiter.check('u1');
    expect(limiter.check('u1').allowed).toBe(false);
    limiter.reset('u1');
    expect(limiter.check('u1').allowed).toBe(true);
  });
});
