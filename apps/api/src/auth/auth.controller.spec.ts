import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { HttpException } from '@nestjs/common';
import {
  AuthService,
  CurrentPasswordIncorrectError,
  InvalidCredentialsError,
  TotpCodeIncorrectError,
} from '@installment/core';
import { LoginThrottle } from './login-throttle';
import { AuthController } from './auth.controller';
import { PUBLIC_KEY } from './decorators';
import { DomainExceptionFilter } from '../common/domain-exception.filter';

vi.mock('@sentry/node', () => ({ captureException: vi.fn() }));

/**
 * Changing your own password — the one route a temporary-password login can
 * use — and a seller's reset by a code to the shop phone.
 */
describe('AuthController — passwords', () => {
  let app: INestApplication;
  const throttle = {
    assertAllowed: vi.fn(async () => undefined),
    recordFailure: vi.fn(async () => undefined),
    clear: vi.fn(async () => undefined),
  };
  const auth = {
    passwordLogin: vi.fn(),
    changePassword: vi.fn(),
    merchantPasswordResetStart: vi.fn(),
    merchantPasswordResetVerifyCode: vi.fn(),
    merchantPasswordResetComplete: vi.fn(),
    totpChallengeUser: vi.fn((_token: string) => 'staff-9'),
    completeTotpLogin: vi.fn(),
    getTotpStatus: vi.fn(),
    startTotpSetup: vi.fn(),
    confirmTotpSetup: vi.fn(),
    replaceRecoveryCodes: vi.fn(),
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [
        { provide: AuthService, useValue: auth },
        { provide: LoginThrottle, useValue: throttle },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalFilters(new DomainExceptionFilter());
    app.use((req: { user?: unknown }, _res: unknown, next: () => void) => {
      req.user = { id: 'staff-1', userType: 'agent' };
      next();
    });
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it("changes the signed-in user's password and answers with the new session", async () => {
    const result = {
      userId: 'staff-1',
      userType: 'agent',
      tokens: { accessToken: 'a', refreshToken: 'r' },
      permissions: ['collections:act'],
      mustChangePassword: false,
    };
    auth.changePassword.mockResolvedValueOnce(result);
    const body = { current_password: 'old-one', new_password: 'new-one-1' };

    const res = await request(app.getHttpServer()).post('/auth/password').send(body);

    expect(res.status).toBe(200);
    expect(res.body).toEqual(result);
    expect(auth.changePassword).toHaveBeenCalledWith('staff-1', body, {
      actorId: 'staff-1',
      actorType: 'admin',
    });
  });

  it('answers 400, not 401, for a wrong current password, so the client stays signed in', async () => {
    auth.changePassword.mockRejectedValueOnce(new CurrentPasswordIncorrectError());
    const res = await request(app.getHttpServer())
      .post('/auth/password')
      .send({ current_password: 'nope', new_password: 'new-one-1' });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toMatch(/current password is not right/);
  });

  it('needs a session: it is not a public route', () => {
    const isPublic = Reflect.getMetadata(
      PUBLIC_KEY,
      AuthController.prototype.changePassword as object,
    );
    expect(isPublic).toBeFalsy();
  });

  it('runs the seller reset as three public steps', async () => {
    auth.merchantPasswordResetStart.mockResolvedValueOnce({ expiresAt: '2026-11-16T00:05:00Z' });
    auth.merchantPasswordResetVerifyCode.mockResolvedValueOnce({ resetToken: 't' });
    auth.merchantPasswordResetComplete.mockResolvedValueOnce({ userId: 'm-1' });
    const http = request(app.getHttpServer());

    expect(
      (await http.post('/auth/merchant/password-reset/start').send({ phone: '0244123456' })).status,
    ).toBe(202);
    const verify = await request(app.getHttpServer())
      .post('/auth/merchant/password-reset/verify-code')
      .send({ phone: '0244123456', code: '123456' });
    expect(verify.status).toBe(200);
    expect(verify.body).toEqual({ resetToken: 't' });
    const done = await request(app.getHttpServer())
      .post('/auth/merchant/password-reset/complete')
      .send({ resetToken: 't', new_password: 'new-one-1' });
    expect(done.status).toBe(200);
    expect(auth.merchantPasswordResetComplete).toHaveBeenCalledWith({
      resetToken: 't',
      new_password: 'new-one-1',
    });

    for (const m of [
      'merchantPasswordResetStart',
      'merchantPasswordResetVerifyCode',
      'merchantPasswordResetComplete',
    ] as const) {
      expect(Reflect.getMetadata(PUBLIC_KEY, AuthController.prototype[m] as object), m).toBe(true);
    }
  });

  describe('POST /auth/login, counted per account', () => {
    const body = { email: 'owner@shop.gh', password: 'guess' };

    it('counts a wrong password against the email it was for', async () => {
      auth.passwordLogin.mockRejectedValueOnce(new InvalidCredentialsError());
      const res = await request(app.getHttpServer()).post('/auth/login').send(body);
      expect(res.status).toBe(401);
      expect(throttle.recordFailure).toHaveBeenCalledWith('owner@shop.gh');
    });

    it('clears the count on a correct password', async () => {
      auth.passwordLogin.mockResolvedValueOnce({ userId: 'm-1' });
      const res = await request(app.getHttpServer()).post('/auth/login').send(body);
      expect(res.status).toBe(200);
      expect(throttle.clear).toHaveBeenCalledWith('owner@shop.gh');
    });

    it('does not even check the password while the account is paused', async () => {
      throttle.assertAllowed.mockRejectedValueOnce(
        new HttpException({ error: 'SignInPaused', message: 'Try again in 15 minutes.' }, 429),
      );
      auth.passwordLogin.mockClear();
      const res = await request(app.getHttpServer()).post('/auth/login').send(body);
      expect(res.status).toBe(429);
      expect(res.body.error).toBe('SignInPaused');
      expect(auth.passwordLogin).not.toHaveBeenCalled();
    });
  });

  describe('two-step sign-in', () => {
    const http = () => request(app.getHttpServer());

    it('trades the ticket and a code for a session, counting wrong codes per account', async () => {
      const body = { challengeToken: 'ticket', code: '123456' };
      auth.completeTotpLogin.mockRejectedValueOnce(new TotpCodeIncorrectError());
      const wrong = await http().post('/auth/login/totp').send(body);
      expect(wrong.status).toBe(400);
      expect(auth.totpChallengeUser).toHaveBeenCalledWith('ticket');
      expect(throttle.assertAllowed).toHaveBeenCalledWith(
        'totp:staff-9',
        expect.anything(),
        'code',
      );
      expect(throttle.recordFailure).toHaveBeenCalledWith('totp:staff-9');

      auth.completeTotpLogin.mockResolvedValueOnce({ userId: 'staff-9' });
      const right = await http().post('/auth/login/totp').send(body);
      expect(right.status).toBe(200);
      expect(right.body).toEqual({ userId: 'staff-9' });
      expect(right.headers['cache-control']).toBe('no-store');
      expect(throttle.clear).toHaveBeenCalledWith('totp:staff-9');
      expect(Reflect.getMetadata(PUBLIC_KEY, AuthController.prototype.loginTotp as object)).toBe(
        true,
      );
    });

    it('does not check a code while the account is paused', async () => {
      throttle.assertAllowed.mockRejectedValueOnce(
        new HttpException({ error: 'SignInPaused', message: 'Try again in 15 minutes.' }, 429),
      );
      auth.completeTotpLogin.mockClear();
      const res = await http().post('/auth/login/totp').send({ challengeToken: 't', code: '1' });
      expect(res.status).toBe(429);
      expect(auth.completeTotpLogin).not.toHaveBeenCalled();
    });

    it('answers set-up with the secret and a QR code to scan, never cached', async () => {
      auth.startTotpSetup.mockResolvedValueOnce({
        secret: 'JBSWY3DPEHPK3PXP',
        otpauthUrl: 'otpauth://totp/Ejua:esi%40ops.gh?secret=JBSWY3DPEHPK3PXP&issuer=Ejua',
      });
      const res = await http().post('/auth/totp/setup').send();
      expect(res.status).toBe(200);
      expect(auth.startTotpSetup).toHaveBeenCalledWith('staff-1');
      expect(res.body.secret).toBe('JBSWY3DPEHPK3PXP');
      expect(res.headers['cache-control']).toBe('no-store');
      const prefix = 'data:image/svg+xml;base64,';
      expect(res.body.qrCodeDataUrl.startsWith(prefix)).toBe(true);
      const svg = Buffer.from(res.body.qrCodeDataUrl.slice(prefix.length), 'base64').toString();
      expect(svg).toMatch(/^<svg[\s\S]*<\/svg>\s*$/);
    });

    it('confirms for the signed-in account, and replaces recovery codes counting wrong codes', async () => {
      auth.confirmTotpSetup.mockResolvedValueOnce({ recoveryCodes: ['abcd-efgh'] });
      const confirm = await http().post('/auth/totp/confirm').send({ code: '123456' });
      expect(confirm.status).toBe(200);
      expect(auth.confirmTotpSetup).toHaveBeenCalledWith(
        'staff-1',
        { code: '123456' },
        { actorId: 'staff-1', actorType: 'admin' },
      );

      throttle.recordFailure.mockClear();
      auth.replaceRecoveryCodes.mockRejectedValueOnce(new TotpCodeIncorrectError());
      const wrong = await http().post('/auth/totp/recovery-codes').send({ code: '000000' });
      expect(wrong.status).toBe(400);
      expect(throttle.recordFailure).toHaveBeenCalledWith('totp:staff-1');

      for (const m of ['totpStatus', 'totpSetup', 'totpConfirm', 'totpRecoveryCodes'] as const) {
        expect(
          Reflect.getMetadata(PUBLIC_KEY, AuthController.prototype[m] as object),
          m,
        ).toBeFalsy();
      }
    });
  });
});
