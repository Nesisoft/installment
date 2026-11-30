import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { createTestDb, schema } from '@installment/db';
import { AuditLogger } from '../audit/audit-logger.service';
import { PasswordService } from '../../shared/auth/password.service';
import { JwtService } from '../../shared/auth/jwt.service';
import { OtpService, type OtpStore } from '../../shared/auth/otp.service';
import { TotpCipher } from '../../shared/auth/totp-cipher';
import { totpCode, totpStep } from '../../shared/auth/totp';
import { SYSTEM_ACTORS } from '../../shared/constants/system-actors';
import { UsersService, type StaffTotpPolicy } from '../users/users.service';
import { UserAccessChangeError } from '../users/errors';
import {
  AuthService,
  type AuthResult,
  type PasswordLoginResult,
  type TotpChallenge,
} from './auth.service';
import {
  InvalidTokenError,
  TotpAlreadyEnabledError,
  TotpCodeIncorrectError,
  TotpSetupNotStartedError,
  TotpUnavailableError,
} from './errors';

const RUN_DB = Boolean(process.env.DATABASE_URL);

class MemoryOtpStore implements OtpStore {
  map = new Map<string, string>();
  set(k: string, v: string): Promise<void> {
    this.map.set(k, v);
    return Promise.resolve();
  }
  get(k: string): Promise<string | null> {
    return Promise.resolve(this.map.get(k) ?? null);
  }
  del(k: string): Promise<number> {
    return Promise.resolve(this.map.delete(k) ? 1 : 0);
  }
  incr(k: string): Promise<number> {
    const n = Number(this.map.get(k) ?? 0) + 1;
    this.map.set(k, String(n));
    return Promise.resolve(n);
  }
}

function asSession(result: PasswordLoginResult): AuthResult {
  if ('totpRequired' in result) throw new Error('expected a session, got a two-step challenge');
  return result;
}

function asChallenge(result: PasswordLoginResult): TotpChallenge {
  if (!('totpRequired' in result)) throw new Error('expected a two-step challenge');
  return result;
}

/** The code the person's app shows `offset` 30-second windows from now. */
const codeAt = (secret: string, offset = 0) =>
  totpCode(secret, new Date(Date.now() + offset * 30_000));

/**
 * Two-step sign-in for staff, end to end against Postgres: setting it up,
 * signing in with it, recovery codes, the policy, and an administrator's reset.
 */
describe.skipIf(!RUN_DB)('two-step sign-in (integration)', () => {
  const { db, pool } = createTestDb();
  const audit = new AuditLogger();
  const passwords = new PasswordService(4);
  const jwt = new JwtService({ accessSecret: 'access-test', refreshSecret: 'refresh-test' });
  const cipher = new TotpCipher('k'.repeat(40));
  const SYSTEM_ACTOR = { actorId: SYSTEM_ACTORS.SYSTEM, actorType: 'system' as const };
  const staffActor = (id: string) => ({ actorId: id, actorType: 'admin' as const });

  afterAll(async () => {
    await pool.end();
  });

  function make(policy: StaffTotpPolicy = 'admins', withKey = true) {
    const users = new UsersService(db, audit, passwords, { staffTotp: policy });
    const auth = new AuthService({
      users,
      passwords,
      jwt,
      otp: new OtpService(new MemoryOtpStore()),
      ...(withKey ? { totpCipher: cipher } : {}),
    });
    return { users, auth };
  }

  /** Staff with their own password already chosen, so only two-step sign-in is in play. */
  async function newStaff(role: 'admin' | 'ops' = 'admin') {
    const email = `totp+${randomUUID()}@ops.gh`;
    const { users } = make();
    const user = await users.createStaff(
      {
        email,
        name: 'Kofi',
        password: 'their-own-pass',
        user_type: role === 'admin' ? 'admin' : 'agent',
        roleNames: [role],
      },
      SYSTEM_ACTOR,
    );
    await db
      .update(schema.users)
      .set({ must_change_password: false })
      .where(eq(schema.users.id, user.id));
    return { email, user };
  }

  /** Sets two-step sign-in up; returns the secret and the recovery codes. */
  async function enrol(auth: AuthService, userId: string) {
    const { secret } = await auth.startTotpSetup(userId);
    const done = await auth.confirmTotpSetup(userId, { code: codeAt(secret) }, staffActor(userId));
    return { secret, recoveryCodes: done.recoveryCodes, session: done };
  }

  /** As if a few minutes had passed since the last code: its window is no longer spent. */
  async function letTimePass(userId: string) {
    await db
      .update(schema.users)
      .set({ totp_last_step: totpStep() - 10 })
      .where(eq(schema.users.id, userId));
  }

  async function auditEvents(userId: string, eventType: string) {
    return db
      .select()
      .from(schema.audit_events)
      .where(
        and(
          eq(schema.audit_events.entity_id, userId),
          eq(schema.audit_events.event_type, eventType),
        ),
      );
  }

  it('makes an administrator set it up before the console does anything', async () => {
    const { email, user } = await newStaff('admin');
    const { users, auth } = make('admins');

    const first = asSession(await auth.passwordLogin({ email, password: 'their-own-pass' }));
    expect(first.mustEnrollTotp).toBe(true);
    expect(first.permissions).toEqual([]);
    expect((await users.getPermissions(user.id)).size).toBe(0);

    const setup = await auth.startTotpSetup(user.id);
    expect(setup.secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(setup.otpauthUrl).toMatch(/^otpauth:\/\/totp\/Ejua%3Atotp%2B/);
    expect(setup.otpauthUrl).toContain(`secret=${setup.secret}`);

    await expect(
      auth.confirmTotpSetup(user.id, { code: '000000' }, staffActor(user.id)),
    ).rejects.toBeInstanceOf(TotpCodeIncorrectError);

    const done = await auth.confirmTotpSetup(
      user.id,
      { code: codeAt(setup.secret) },
      staffActor(user.id),
    );
    expect(done.recoveryCodes).toHaveLength(8);
    expect(new Set(done.recoveryCodes).size).toBe(8);
    for (const c of done.recoveryCodes) expect(c).toMatch(/^[a-z2-7]{4}-[a-z2-7]{4}$/);
    expect(done.mustEnrollTotp).toBe(false);
    expect(done.permissions.length).toBeGreaterThan(0);

    // The session from before — signed in with the password alone — has ended.
    await expect(auth.refresh({ refreshToken: first.tokens.refreshToken })).rejects.toBeInstanceOf(
      InvalidTokenError,
    );
    await expect(auth.refresh({ refreshToken: done.tokens.refreshToken })).resolves.toBeDefined();

    // Stored encrypted, and the recovery codes only as hashes.
    const row = await users.getById(user.id);
    expect(row.totp_secret_encrypted).toMatch(/^v1\./);
    expect(row.totp_secret_encrypted).not.toContain(setup.secret);
    expect(row.totp_pending_secret_encrypted).toBeNull();
    expect(row.totp_recovery_hashes).toHaveLength(8);
    expect(row.totp_recovery_hashes.join()).not.toContain(done.recoveryCodes[0]!);
    expect(await auditEvents(user.id, 'user.totp_enabled')).toHaveLength(1);

    await expect(auth.startTotpSetup(user.id)).rejects.toBeInstanceOf(TotpAlreadyEnabledError);
  });

  it('asks for a code after the password, and takes each code once', async () => {
    const { email, user } = await newStaff('admin');
    const { auth } = make();
    const { secret } = await enrol(auth, user.id);
    await letTimePass(user.id);

    const challenge = asChallenge(await auth.passwordLogin({ email, password: 'their-own-pass' }));
    expect(new Date(challenge.expiresAt).getTime()).toBeGreaterThan(Date.now());
    // The ticket is not a session.
    expect(() => jwt.verifyAccess(challenge.challengeToken)).toThrow();
    expect(auth.totpChallengeUser(challenge.challengeToken)).toBe(user.id);

    await expect(
      auth.completeTotpLogin({ challengeToken: challenge.challengeToken, code: '123456' }),
    ).rejects.toBeInstanceOf(TotpCodeIncorrectError);

    // Typed the way the app shows it, in two groups of three.
    const code = codeAt(secret);
    const session = await auth.completeTotpLogin({
      challengeToken: challenge.challengeToken,
      code: `${code.slice(0, 3)} ${code.slice(3)}`,
    });
    expect(session.userId).toBe(user.id);
    expect(session.mustEnrollTotp).toBe(false);
    expect(session.permissions.length).toBeGreaterThan(0);
    expect(session.recoveryCodesLeft).toBeUndefined();

    // The same code again — seen over a shoulder — is refused, even within its window.
    const again = asChallenge(await auth.passwordLogin({ email, password: 'their-own-pass' }));
    await expect(
      auth.completeTotpLogin({ challengeToken: again.challengeToken, code }),
    ).rejects.toBeInstanceOf(TotpCodeIncorrectError);
    // And an older one, once a newer has been used.
    await expect(
      auth.completeTotpLogin({ challengeToken: again.challengeToken, code: codeAt(secret, -1) }),
    ).rejects.toBeInstanceOf(TotpCodeIncorrectError);
    // The next window's code is fine.
    await expect(
      auth.completeTotpLogin({ challengeToken: again.challengeToken, code: codeAt(secret, 1) }),
    ).resolves.toMatchObject({ userId: user.id });
  });

  it('lets only one of two sign-ins racing with the same code through', async () => {
    const { email, user } = await newStaff('admin');
    const { auth } = make();
    const { secret } = await enrol(auth, user.id);
    await letTimePass(user.id);
    const a = asChallenge(await auth.passwordLogin({ email, password: 'their-own-pass' }));
    const b = asChallenge(await auth.passwordLogin({ email, password: 'their-own-pass' }));
    const code = codeAt(secret);

    const results = await Promise.allSettled([
      auth.completeTotpLogin({ challengeToken: a.challengeToken, code }),
      auth.completeTotpLogin({ challengeToken: b.challengeToken, code }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  });

  it('takes a recovery code once, however it is typed, and says how many are left', async () => {
    const { email, user } = await newStaff('admin');
    const { auth } = make();
    const { recoveryCodes } = await enrol(auth, user.id);
    const code = recoveryCodes[3]!;

    const challenge = asChallenge(await auth.passwordLogin({ email, password: 'their-own-pass' }));
    const session = await auth.completeTotpLogin({
      challengeToken: challenge.challengeToken,
      code: ` ${code.toUpperCase().replace('-', ' ')} `,
    });
    expect(session.recoveryCodesLeft).toBe(7);

    const again = asChallenge(await auth.passwordLogin({ email, password: 'their-own-pass' }));
    await expect(
      auth.completeTotpLogin({ challengeToken: again.challengeToken, code }),
    ).rejects.toBeInstanceOf(TotpCodeIncorrectError);
    await expect(
      auth.completeTotpLogin({ challengeToken: again.challengeToken, code: 'abcd-efgh' }),
    ).rejects.toBeInstanceOf(TotpCodeIncorrectError);

    const [used] = await auditEvents(user.id, 'user.totp_recovery_code_used');
    expect(used?.metadata).toMatchObject({ recovery_codes_left: 7 });
    expect((await auth.getTotpStatus(user.id)).recoveryCodesLeft).toBe(7);
  });

  it('replaces the recovery codes for a code from the app, and the old ones stop working', async () => {
    const { email, user } = await newStaff('admin');
    const { auth } = make();
    const { secret, recoveryCodes } = await enrol(auth, user.id);
    await letTimePass(user.id);

    await expect(
      auth.replaceRecoveryCodes(user.id, { code: '000000' }, staffActor(user.id)),
    ).rejects.toBeInstanceOf(TotpCodeIncorrectError);
    const { recoveryCodes: fresh } = await auth.replaceRecoveryCodes(
      user.id,
      { code: codeAt(secret) },
      staffActor(user.id),
    );
    expect(fresh).toHaveLength(8);

    const challenge = asChallenge(await auth.passwordLogin({ email, password: 'their-own-pass' }));
    await expect(
      auth.completeTotpLogin({ challengeToken: challenge.challengeToken, code: recoveryCodes[0]! }),
    ).rejects.toBeInstanceOf(TotpCodeIncorrectError);
    await expect(
      auth.completeTotpLogin({ challengeToken: challenge.challengeToken, code: fresh[0]! }),
    ).resolves.toMatchObject({ recoveryCodesLeft: 7 });
  });

  it('lets an administrator reset it, which ends the sessions and the half-finished sign-ins', async () => {
    const lead = await newStaff('admin');
    const { email, user } = await newStaff('admin');
    const { users, auth } = make();
    const { session } = await enrol(auth, user.id);
    const challenge = asChallenge(await auth.passwordLogin({ email, password: 'their-own-pass' }));

    await expect(
      users.resetStaffTotp(user.id, { reason: 'Lost their phone' }, staffActor(user.id)),
    ).rejects.toBeInstanceOf(UserAccessChangeError);
    await users.resetStaffTotp(user.id, { reason: 'Lost their phone' }, staffActor(lead.user.id));

    await expect(
      auth.refresh({ refreshToken: session.tokens.refreshToken }),
    ).rejects.toBeInstanceOf(InvalidTokenError);
    await expect(
      auth.completeTotpLogin({ challengeToken: challenge.challengeToken, code: '123456' }),
    ).rejects.toBeInstanceOf(InvalidTokenError);

    // Back to the password alone — and, being an administrator, to setting it up again.
    const next = asSession(await auth.passwordLogin({ email, password: 'their-own-pass' }));
    expect(next.mustEnrollTotp).toBe(true);
    expect(next.permissions).toEqual([]);

    const [reset] = await auditEvents(user.id, 'user.totp_reset');
    expect(reset).toMatchObject({ actor_id: lead.user.id, reason: 'Lost their phone' });
  });

  it('follows the policy: admins by default, everyone with `all`, nobody with `none`', async () => {
    const agent = await newStaff('ops');
    const admin = await newStaff('admin');
    const login = (policy: StaffTotpPolicy, email: string) =>
      make(policy).auth.passwordLogin({ email, password: 'their-own-pass' }).then(asSession);

    expect((await login('admins', agent.email)).mustEnrollTotp).toBe(false);
    expect((await login('admins', admin.email)).mustEnrollTotp).toBe(true);
    expect((await login('all', agent.email)).mustEnrollTotp).toBe(true);
    expect((await login('none', admin.email)).mustEnrollTotp).toBe(false);
    expect((await login('none', admin.email)).permissions.length).toBeGreaterThan(0);

    // Not required of an agent, but theirs to turn on.
    const { auth } = make('admins');
    await enrol(auth, agent.user.id);
    expect(
      asChallenge(await auth.passwordLogin({ email: agent.email, password: 'their-own-pass' })),
    ).toMatchObject({ totpRequired: true });
    expect(await auth.getTotpStatus(agent.user.id)).toMatchObject({
      available: true,
      enabled: true,
      required: false,
      recoveryCodesLeft: 8,
    });
  });

  it('is unavailable without a key, but an account that has it still needs a second step', async () => {
    const { email, user } = await newStaff('admin');
    await enrol(make().auth, user.id);
    await letTimePass(user.id);
    const keyless = make('none', false).auth;

    await expect(keyless.startTotpSetup((await newStaff('ops')).user.id)).rejects.toBeInstanceOf(
      TotpUnavailableError,
    );
    const challenge = asChallenge(
      await keyless.passwordLogin({ email, password: 'their-own-pass' }),
    );
    await expect(
      keyless.completeTotpLogin({ challengeToken: challenge.challengeToken, code: '123456' }),
    ).rejects.toBeInstanceOf(TotpUnavailableError);
    expect((await keyless.getTotpStatus(user.id)).available).toBe(false);
  });

  it('cannot read a secret under a changed key, and says to use a recovery code', async () => {
    const { email, user } = await newStaff('admin');
    const { recoveryCodes, secret } = await enrol(make().auth, user.id);
    await letTimePass(user.id);
    const rekeyed = new AuthService({
      users: new UsersService(db, audit, passwords, { staffTotp: 'admins' }),
      passwords,
      jwt,
      otp: new OtpService(new MemoryOtpStore()),
      totpCipher: new TotpCipher('z'.repeat(40)),
    });

    const challenge = asChallenge(
      await rekeyed.passwordLogin({ email, password: 'their-own-pass' }),
    );
    await expect(
      rekeyed.completeTotpLogin({ challengeToken: challenge.challengeToken, code: codeAt(secret) }),
    ).rejects.toThrow(/recovery codes/);
    await expect(
      rekeyed.completeTotpLogin({
        challengeToken: challenge.challengeToken,
        code: recoveryCodes[0]!,
      }),
    ).resolves.toMatchObject({ userId: user.id });
  });

  it('is for staff only', async () => {
    const { users, auth } = make();
    const merchant = await users.createMerchantUser(
      { email: `m+${randomUUID()}@x.gh`, name: 'Owner', password: 'longenough' },
      SYSTEM_ACTOR,
    );
    await expect(auth.startTotpSetup(merchant.id)).rejects.toBeInstanceOf(TotpUnavailableError);
    await expect(
      users.resetStaffTotp(merchant.id, { reason: 'Not staff' }, staffActor(SYSTEM_ACTORS.SYSTEM)),
    ).rejects.toBeInstanceOf(UserAccessChangeError);
  });

  it('will not confirm a set-up that was never started', async () => {
    const { user } = await newStaff('ops');
    await expect(
      make().auth.confirmTotpSetup(user.id, { code: '123456' }, staffActor(user.id)),
    ).rejects.toBeInstanceOf(TotpSetupNotStartedError);
  });

  it('shows whether staff have it on, in the staff list', async () => {
    const { user } = await newStaff('ops');
    const { users, auth } = make();
    const before = (await users.listStaff()).find((s) => s.id === user.id);
    expect(before?.totp_enabled).toBe(false);
    await enrol(auth, user.id);
    const after = (await users.listStaff()).find((s) => s.id === user.id);
    expect(after?.totp_enabled).toBe(true);
  });
});
