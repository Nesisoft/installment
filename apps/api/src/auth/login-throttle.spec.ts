import { HttpException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type Redis from 'ioredis';
import {
  CODE_FAILURE_LIMIT,
  codeThrottleKey,
  LOGIN_FAILURE_LIMIT,
  LOGIN_FAILURE_WINDOW_SECONDS,
  LoginThrottle,
  keyFor,
} from './login-throttle';

/** Just the Redis the throttle uses: counters with a TTL. */
function fakeRedis() {
  const values = new Map<string, number>();
  const ttls = new Map<string, number>();
  const redis = {
    get: vi.fn(async (k: string) => (values.has(k) ? String(values.get(k)) : null)),
    ttl: vi.fn(async (k: string) => ttls.get(k) ?? -2),
    del: vi.fn(async (k: string) => {
      values.delete(k);
      ttls.delete(k);
      return 1;
    }),
    multi: () => {
      const ops: Array<() => void> = [];
      const chain = {
        incr(k: string) {
          ops.push(() => values.set(k, (values.get(k) ?? 0) + 1));
          return chain;
        },
        expire(k: string, seconds: number, mode: string) {
          ops.push(() => {
            if (mode !== 'NX' || !ttls.has(k)) ttls.set(k, seconds);
          });
          return chain;
        },
        async exec() {
          ops.forEach((op) => op());
          return [];
        },
      };
      return chain;
    },
  };
  return { redis: redis as unknown as Redis, values, ttls };
}

const enabled = { enabled: true, limit: 300, windowSeconds: 60 };

describe('LoginThrottle', () => {
  it('pauses an account after the limit of wrong passwords, with Retry-After', async () => {
    const { redis, ttls } = fakeRedis();
    const throttle = new LoginThrottle(redis, enabled);
    for (let i = 0; i < LOGIN_FAILURE_LIMIT - 1; i++) await throttle.recordFailure('a@shop.gh');
    await expect(throttle.assertAllowed('a@shop.gh')).resolves.toBeUndefined();

    await throttle.recordFailure('a@shop.gh');
    const res = { setHeader: vi.fn() };
    const paused = await throttle.assertAllowed('a@shop.gh', res as never).catch((e) => e);
    expect(paused).toBeInstanceOf(HttpException);
    expect((paused as HttpException).getStatus()).toBe(429);
    expect(JSON.stringify((paused as HttpException).getResponse())).toMatch(
      /Try again in 15 minutes/,
    );
    expect(res.setHeader).toHaveBeenCalledWith('Retry-After', String(LOGIN_FAILURE_WINDOW_SECONDS));
    // The window runs from the first failure: later ones do not extend it.
    expect(ttls.get(keyFor('a@shop.gh'))).toBe(LOGIN_FAILURE_WINDOW_SECONDS);
  });

  it('counts the email however it is typed, and only that email', async () => {
    const { redis } = fakeRedis();
    const throttle = new LoginThrottle(redis, enabled);
    for (let i = 0; i < LOGIN_FAILURE_LIMIT; i++) {
      await throttle.recordFailure(i % 2 ? '  Owner@Shop.GH ' : 'owner@shop.gh');
    }
    await expect(throttle.assertAllowed('OWNER@shop.gh')).rejects.toBeInstanceOf(HttpException);
    await expect(throttle.assertAllowed('someone-else@shop.gh')).resolves.toBeUndefined();
  });

  it('starts again after a correct password', async () => {
    const { redis } = fakeRedis();
    const throttle = new LoginThrottle(redis, enabled);
    for (let i = 0; i < LOGIN_FAILURE_LIMIT - 1; i++) await throttle.recordFailure('a@shop.gh');
    await throttle.clear('a@shop.gh');
    await throttle.recordFailure('a@shop.gh');
    await expect(throttle.assertAllowed('a@shop.gh')).resolves.toBeUndefined();
  });

  it('keeps no email address in Redis', () => {
    expect(keyFor('owner@shop.gh')).toMatch(/^login-fail:[0-9a-f]{64}$/);
    expect(keyFor('owner@shop.gh')).not.toContain('shop');
  });

  it('does nothing when rate limiting is off, and fails open when Redis is down', async () => {
    const { redis } = fakeRedis();
    const off = new LoginThrottle(redis, { ...enabled, enabled: false });
    for (let i = 0; i < LOGIN_FAILURE_LIMIT + 5; i++) await off.recordFailure('a@shop.gh');
    await expect(off.assertAllowed('a@shop.gh')).resolves.toBeUndefined();
    expect(redis.get).not.toHaveBeenCalled();

    const broken = {
      get: vi.fn(async () => {
        throw new Error('ECONNREFUSED');
      }),
    } as unknown as Redis;
    await expect(
      new LoginThrottle(broken, enabled).assertAllowed('a@shop.gh'),
    ).resolves.toBeUndefined();
  });

  it('pauses wrong two-step codes sooner, per account, and says codes', async () => {
    const { redis } = fakeRedis();
    const throttle = new LoginThrottle(redis, enabled);
    const key = codeThrottleKey('user-1');
    expect(CODE_FAILURE_LIMIT).toBeLessThan(LOGIN_FAILURE_LIMIT);
    for (let i = 0; i < CODE_FAILURE_LIMIT; i++) await throttle.recordFailure(key);

    // Five wrong codes pause the account; five wrong passwords would not.
    const paused = await throttle.assertAllowed(key, undefined, 'code').catch((e) => e);
    expect((paused as HttpException).getStatus()).toBe(429);
    expect(JSON.stringify((paused as HttpException).getResponse())).toMatch(/wrong codes/);
    await expect(throttle.assertAllowed(key, undefined, 'password')).resolves.toBeUndefined();
    // Counted apart from the passwords of any email.
    expect(keyFor(key)).not.toBe(keyFor('user-1'));
  });
});
