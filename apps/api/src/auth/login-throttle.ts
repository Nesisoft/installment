import { createHash } from 'node:crypto';
import { HttpException, HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import type Redis from 'ioredis';
import type { Response } from 'express';
import { REDIS } from '../redis/redis.module';
import type { RateLimitDefaults } from '../common/rate-limit.guard';

/** Wrong passwords allowed against one account in a window before it is paused. */
export const LOGIN_FAILURE_LIMIT = 10;
/** The window, and how long the pause lasts once the limit is reached. */
export const LOGIN_FAILURE_WINDOW_SECONDS = 15 * 60;
/**
 * Wrong two-step codes allowed against one account in the same window. Fewer
 * than passwords: a six-digit code is a much smaller space to guess, and
 * whoever is guessing already has the password.
 */
export const CODE_FAILURE_LIMIT = 5;

/** What is being counted: wrong passwords against an email, or wrong codes against an account. */
export type ThrottleKind = 'password' | 'code';

/** The key two-step codes are counted under: the account, since no email is sent with them. */
export const codeThrottleKey = (userId: string): string => `totp:${userId}`;

/**
 * Counts wrong passwords per account, on top of the per-address limit on the
 * sign-in route.
 *
 * The route's own limit is per IP address, which stops one machine guessing.
 * It does nothing against guesses at one account spread over many addresses —
 * a botnet, or a phone network's shared address rotating. This counts failed
 * sign-ins against the email they were for, and once an account has had
 * {@link LOGIN_FAILURE_LIMIT} in {@link LOGIN_FAILURE_WINDOW_SECONDS}, further
 * sign-ins to it wait out the window, right password or not.
 *
 * Keyed by a hash of the normalised email, whether or not an account exists
 * for it, so the pause is the same for a real account and a made-up one and
 * tells an attacker nothing. A correct sign-in clears the count.
 *
 * The cost, stated: someone who knows an email can keep its owner paused by
 * failing on purpose. The pause is fifteen minutes, not a lockout; a seller can
 * still reset by phone code, which this does not touch; and staff are few
 * enough to notice. Fails open, like the route limiter: a Redis outage must not
 * stop everyone signing in. Off when `RATE_LIMIT_ENABLED` is off.
 */
@Injectable()
export class LoginThrottle {
  private readonly logger = new Logger('LoginThrottle');

  // Tokens injected explicitly: the test build ignores `emitDecoratorMetadata`.
  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    @Inject('RATE_LIMIT_DEFAULTS') private readonly defaults: RateLimitDefaults,
  ) {}

  /** Throws 429, with `Retry-After`, while the account is paused. */
  async assertAllowed(
    email: string,
    res?: Response,
    kind: ThrottleKind = 'password',
  ): Promise<void> {
    if (!this.defaults.enabled) return;
    const key = keyFor(email);
    const limit = kind === 'code' ? CODE_FAILURE_LIMIT : LOGIN_FAILURE_LIMIT;
    let failures: number;
    try {
      failures = Number((await this.redis.get(key)) ?? 0);
    } catch (err) {
      this.warn(err);
      return;
    }
    if (failures < limit) return;

    const ttl = await this.redis.ttl(key).catch(() => LOGIN_FAILURE_WINDOW_SECONDS);
    const wait = ttl > 0 ? ttl : LOGIN_FAILURE_WINDOW_SECONDS;
    res?.setHeader('Retry-After', String(wait));
    const minutes = Math.max(1, Math.ceil(wait / 60));
    throw new HttpException(
      {
        error: 'SignInPaused',
        message: `Too many wrong ${kind === 'code' ? 'codes' : 'passwords'} for this account. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`,
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }

  /** One more wrong password against this email. */
  async recordFailure(email: string): Promise<void> {
    if (!this.defaults.enabled) return;
    const key = keyFor(email);
    try {
      // INCR then set the TTL with NX, so the window runs from the first
      // failure and a lost EXPIRE cannot leave the count forever.
      await this.redis.multi().incr(key).expire(key, LOGIN_FAILURE_WINDOW_SECONDS, 'NX').exec();
    } catch (err) {
      this.warn(err);
    }
  }

  /** A correct password: the count starts again. */
  async clear(email: string): Promise<void> {
    if (!this.defaults.enabled) return;
    try {
      await this.redis.del(keyFor(email));
    } catch (err) {
      this.warn(err);
    }
  }

  private warn(err: unknown): void {
    this.logger.warn(
      `sign-in throttle unavailable, allowing: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

/** The email as the users table matches it (citext), hashed so no address sits in Redis. */
export function keyFor(email: string): string {
  const normalised = email.trim().toLowerCase();
  return `login-fail:${createHash('sha256').update(normalised).digest('hex')}`;
}
