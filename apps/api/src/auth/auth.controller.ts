import { Body, Controller, Get, HttpCode, Inject, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import { toString as qrCode } from 'qrcode';
import { AuthService, InvalidCredentialsError, TotpCodeIncorrectError } from '@installment/core';
import { CurrentUser, Public, type AuthenticatedUser } from './decorators';
import { actorOf } from './current-actor';
import { LoginThrottle, codeThrottleKey } from './login-throttle';
import {
  loginSchema,
  changePasswordSchema,
  otpStartSchema,
  otpVerifySchema,
  refreshSchema,
  signupStartSchema,
  signupVerifySchema,
  signupVerifyCodeSchema,
  signupCompleteSchema,
  merchantSignupStartSchema,
  merchantSignupVerifyCodeSchema,
  merchantSignupCompleteSchema,
  merchantPasswordResetStartSchema,
  merchantPasswordResetVerifyCodeSchema,
  merchantPasswordResetCompleteSchema,
  totpConfirmSchema,
  totpLoginSchema,
  totpRecoveryCodesSchema,
} from '@installment/core';
import { ApiZodBody } from '../common/api-zod';
import { RateLimit } from '../common/rate-limit.decorator';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  // By explicit token: the test build ignores `emitDecoratorMetadata`.
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(LoginThrottle) private readonly throttle: LoginThrottle,
  ) {}

  @Public()
  @Post('login')
  // Credential stuffing is the threat: a wrong password must stay cheap for us
  // and expensive for them. Bucketed with the OTP routes so an attacker cannot
  // switch login methods to refresh their allowance.
  @RateLimit({ limit: 10, windowSeconds: 300, bucket: 'auth' })
  @ApiZodBody(loginSchema)
  @HttpCode(200)
  @ApiOperation({ summary: 'Email + password login (staff / merchant)' })
  @ApiBody({ schema: { example: { email: 'admin@installment.local', password: 'secret123' } } })
  // And per account: wrong passwords against one email, from anywhere, pause
  // sign-ins to it for a while (LoginThrottle).
  async login(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    // A session, or the ticket for two-step sign-in's second step: neither for a cache.
    res.setHeader('Cache-Control', 'no-store');
    const email = emailOf(body);
    if (email) await this.throttle.assertAllowed(email, res);
    try {
      const result = await this.auth.passwordLogin(body);
      if (email) await this.throttle.clear(email);
      return result;
    } catch (err) {
      if (email && err instanceof InvalidCredentialsError) await this.throttle.recordFailure(email);
      throw err;
    }
  }

  /**
   * Two-step sign-in, second step. The password step answered
   * `{ totpRequired: true, challengeToken }` instead of a session; this trades
   * the ticket and a code for one.
   */
  @Public()
  @Post('login/totp')
  // Its own budget, not the sign-in one: every staff sign-in would otherwise
  // cost two of an office's shared allowance. Guessing is held back per
  // account instead (five wrong codes), and only after the password.
  @RateLimit({ limit: 10, windowSeconds: 300, bucket: 'auth-totp' })
  @ApiZodBody(totpLoginSchema)
  @HttpCode(200)
  @ApiOperation({
    summary: 'Two-step sign-in: a code for the ticket the password step gave',
    description:
      'The code is six digits from the authenticator app, or one of the single-use recovery ' +
      'codes (`recoveryCodesLeft` then says how many remain). Each app code is accepted once. ' +
      '400 for a wrong code; 401 for an expired ticket, or one a password change or reset has ' +
      'voided — sign in again. Wrong codes against one account pause it for 15 minutes after five.',
  })
  @ApiBody({ schema: { example: { challengeToken: 'eyJhbGciOi...', code: '123 456' } } })
  async loginTotp(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    const token = (body as { challengeToken?: unknown } | null)?.challengeToken;
    // A malformed body has no account to count against; validation answers it.
    if (typeof token !== 'string' || !token) return this.auth.completeTotpLogin(body);
    const userId = this.auth.totpChallengeUser(token);
    return this.countingWrongCodes(userId, res, () => this.auth.completeTotpLogin(body));
  }

  @Public()
  @Post('customer/otp/start')
  // Every call sends a real SMS: unbounded, this is both a bill and a way to
  // bomb someone's phone. Tighter than the rest of the auth family.
  @RateLimit({ limit: 5, windowSeconds: 300, bucket: 'auth' })
  @ApiZodBody(otpStartSchema)
  @HttpCode(202)
  @ApiOperation({ summary: 'Begin customer phone-OTP login (sends a code)' })
  @ApiBody({ schema: { example: { phone: '0244123456' } } })
  otpStart(@Body() body: unknown) {
    return this.auth.customerOtpStart(body);
  }

  @Public()
  @Post('customer/otp/verify')
  // A 6-digit code is guessable given enough attempts. OtpService already burns
  // the code after 5 tries; this stops an attacker restarting the flow to keep
  // guessing.
  @RateLimit({ limit: 10, windowSeconds: 300, bucket: 'auth' })
  @ApiZodBody(otpVerifySchema)
  @HttpCode(200)
  @ApiOperation({ summary: 'Complete customer OTP login, returns tokens' })
  @ApiBody({ schema: { example: { phone: '0244123456', code: '123456' } } })
  otpVerify(@Body() body: unknown) {
    return this.auth.customerOtpVerify(body);
  }

  /**
   * Self-signup, step 1. Verify-then-create: this sends a code and writes
   * nothing, so an abandoned or automated attempt leaves no customer record
   * behind and cannot squat a phone number.
   */
  @Public()
  @Post('customer/signup/start')
  @ApiZodBody(signupStartSchema)
  @HttpCode(202)
  @RateLimit({ limit: 5, windowSeconds: 300, bucket: 'auth' })
  @ApiOperation({ summary: 'Begin customer self-signup (sends a code)' })
  @ApiBody({ schema: { example: { phone: '0244123456' } } })
  signupStart(@Body() body: unknown) {
    return this.auth.customerSignupStart(body);
  }

  /**
   * Self-signup, step 2. Proves the code and hands back a short-lived ticket,
   * so the app can show the registration form only once the phone is confirmed
   * — rather than making someone fill it in and then telling them the code was
   * wrong. Still creates nothing.
   */
  @Public()
  @Post('customer/signup/verify-code')
  @ApiZodBody(signupVerifyCodeSchema)
  @HttpCode(200)
  @RateLimit({ limit: 10, windowSeconds: 300, bucket: 'auth' })
  @ApiOperation({ summary: 'Verify a signup code, returns a short-lived signup ticket' })
  @ApiBody({ schema: { example: { phone: '0244123456', code: '123456' } } })
  signupVerifyCode(@Body() body: unknown) {
    return this.auth.customerSignupVerifyCode(body);
  }

  /**
   * Self-signup, step 3: the ticket from step 2 plus the profile. The phone
   * comes from the ticket, never the body, so a caller cannot verify one number
   * and register another.
   */
  @Public()
  @Post('customer/signup/complete')
  @ApiZodBody(signupCompleteSchema)
  @HttpCode(201)
  @RateLimit({ limit: 10, windowSeconds: 300, bucket: 'auth' })
  @ApiOperation({ summary: 'Create the account from a signup ticket, returns tokens' })
  @ApiBody({
    schema: {
      example: {
        signupToken: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...',
        first_name: 'Ama',
        last_name: 'Mensah',
        email: 'ama@example.com',
        consents: { data_processing: true, credit_scoring: true, marketing: false },
      },
    },
  })
  signupComplete(@Body() body: unknown) {
    return this.auth.customerSignupComplete(body);
  }

  // --- Merchant self-signup -------------------------------------------------
  //
  // Same three steps as the customer flow above, on the same OTP machinery,
  // because a Ghanaian trader has a phone and this system has no email
  // delivery. Everything it creates is inert: the merchant lands `pending_kyc`
  // and the shopfront `draft`, so a seller can do all their own setup and none
  // of it is visible or purchasable until an admin activates them.

  /** Merchant signup, step 1: send a code to the number the business answers on. */
  @Public()
  @Post('merchant/signup/start')
  @ApiZodBody(merchantSignupStartSchema)
  @HttpCode(202)
  @RateLimit({ limit: 5, windowSeconds: 300, bucket: 'auth' })
  @ApiOperation({ summary: 'Begin merchant self-signup (sends a code)' })
  @ApiBody({ schema: { example: { phone: '0244123456' } } })
  merchantSignupStart(@Body() body: unknown) {
    return this.auth.merchantSignupStart(body);
  }

  /** Merchant signup, step 2: prove the code before the business form is shown. */
  @Public()
  @Post('merchant/signup/verify-code')
  @ApiZodBody(merchantSignupVerifyCodeSchema)
  @HttpCode(200)
  @RateLimit({ limit: 10, windowSeconds: 300, bucket: 'auth' })
  @ApiOperation({ summary: 'Verify a merchant signup code, returns a signup ticket' })
  @ApiBody({ schema: { example: { phone: '0244123456', code: '123456' } } })
  merchantSignupVerifyCode(@Body() body: unknown) {
    return this.auth.merchantSignupVerifyCode(body);
  }

  /**
   * Merchant signup, step 3: the ticket plus the business. Creates the
   * merchant, its login and its shopfront, and returns tokens.
   *
   * The phone comes from the ticket, never the body, so a caller cannot verify
   * one number and register another. Note what the body cannot carry: MDR,
   * reserve and business model come from the platform defaults, and the slug is
   * derived from the shop name — a merchant setting their own take-rate at
   * signup would be the business model handed over in a request body.
   */
  @Public()
  @Post('merchant/signup/complete')
  @ApiZodBody(merchantSignupCompleteSchema)
  @HttpCode(201)
  @RateLimit({ limit: 10, windowSeconds: 300, bucket: 'auth' })
  @ApiOperation({ summary: 'Create the merchant from a signup ticket, returns tokens' })
  @ApiBody({
    schema: {
      example: {
        signupToken: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...',
        business_name: 'Auntie Akos Kente',
        legal_name: 'Akosua Ventures Ltd',
        email: 'akosua@auntieakos.gh',
        password: 'a-strong-passphrase',
        tin: 'C0012345678',
      },
    },
  })
  merchantSignupComplete(@Body() body: unknown) {
    return this.auth.merchantSignupComplete(body);
  }

  /** Self-signup, step 2: the code plus the profile and consents to create. */
  @Public()
  @Post('customer/signup/verify')
  @ApiZodBody(signupVerifySchema)
  @HttpCode(201)
  @RateLimit({ limit: 10, windowSeconds: 300, bucket: 'auth' })
  @ApiOperation({ summary: 'Complete customer self-signup, returns tokens' })
  @ApiBody({
    schema: {
      example: {
        phone: '0244123456',
        code: '123456',
        first_name: 'Ama',
        last_name: 'Mensah',
        email: 'ama@example.com',
        consents: { data_processing: true, credit_scoring: true, marketing: false },
      },
    },
  })
  signupVerify(@Body() body: unknown) {
    return this.auth.customerSignupVerify(body);
  }

  @Public()
  @Post('refresh')
  @RateLimit({ limit: 30, windowSeconds: 300, bucket: 'auth' })
  @ApiZodBody(refreshSchema)
  @HttpCode(200)
  @ApiOperation({ summary: 'Rotate access + refresh tokens' })
  @ApiBody({ schema: { example: { refreshToken: 'eyJhbGciOi...' } } })
  refresh(@Body() body: unknown) {
    return this.auth.refresh(body);
  }

  /**
   * Seller password reset, step 1: text a code to the shop's phone.
   *
   * Answers 202 whether or not the number runs a shop, and texts nothing when
   * it does not, so the route cannot be used to learn which numbers do. Every
   * call can send a real SMS: limited like the other code-sending routes.
   */
  @Public()
  @Post('merchant/password-reset/start')
  @ApiZodBody(merchantPasswordResetStartSchema)
  @HttpCode(202)
  @RateLimit({ limit: 5, windowSeconds: 300, bucket: 'auth' })
  @ApiOperation({ summary: 'Begin a seller password reset (texts a code to the shop phone)' })
  @ApiBody({ schema: { example: { phone: '0244123456' } } })
  merchantPasswordResetStart(@Body() body: unknown) {
    return this.auth.merchantPasswordResetStart(body);
  }

  /** Seller password reset, step 2: the code buys a short-lived reset ticket. */
  @Public()
  @Post('merchant/password-reset/verify-code')
  @ApiZodBody(merchantPasswordResetVerifyCodeSchema)
  @HttpCode(200)
  @RateLimit({ limit: 10, windowSeconds: 300, bucket: 'auth' })
  @ApiOperation({ summary: 'Verify a seller password-reset code, returns a reset ticket' })
  @ApiBody({ schema: { example: { phone: '0244123456', code: '123456' } } })
  merchantPasswordResetVerifyCode(@Body() body: unknown) {
    return this.auth.merchantPasswordResetVerifyCode(body);
  }

  /**
   * Seller password reset, step 3: the ticket sets the new password and signs
   * the seller in. Every other session the account held ends.
   */
  @Public()
  @Post('merchant/password-reset/complete')
  @ApiZodBody(merchantPasswordResetCompleteSchema)
  @HttpCode(200)
  @RateLimit({ limit: 10, windowSeconds: 300, bucket: 'auth' })
  @ApiOperation({ summary: 'Set a new seller password from a reset ticket, returns tokens' })
  @ApiBody({
    schema: {
      example: { resetToken: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...', new_password: '...' },
    },
  })
  merchantPasswordResetComplete(@Body() body: unknown) {
    return this.auth.merchantPasswordResetComplete(body);
  }

  /**
   * The signed-in owner of a password login replaces it. Needs a session but no
   * permission, which is what lets a member of staff on a temporary password —
   * who holds no permissions — do the one thing they must.
   */
  @Post('password')
  @ApiBearerAuth()
  // A stolen session could otherwise guess at the current password here, where
  // login's own limit does not reach. Same bucket as login, for that reason.
  @RateLimit({ limit: 10, windowSeconds: 300, bucket: 'auth' })
  @ApiZodBody(changePasswordSchema)
  @HttpCode(200)
  @ApiOperation({
    summary: 'Change your own password (staff / merchant)',
    description:
      'Asks for the current password. Answers with a fresh session: this device stays signed in, ' +
      'and every other session for the account stops renewing. 400 for a wrong current password.',
  })
  changePassword(@CurrentUser() user: AuthenticatedUser, @Body() body: unknown) {
    return this.auth.changePassword(user.id, body, actorOf(user));
  }

  // --- Two-step sign-in, for the signed-in account ------------------------------
  //
  // Like changing a password, these need a session but no permission: an
  // account the policy makes set it up holds no permissions until it has.

  @Get('totp')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Your two-step sign-in: available, on, required, recovery codes left',
  })
  totpStatus(@CurrentUser() user: AuthenticatedUser) {
    return this.auth.getTotpStatus(user.id);
  }

  @Post('totp/setup')
  @ApiBearerAuth()
  @RateLimit({ limit: 10, windowSeconds: 300, bucket: 'auth' })
  @HttpCode(200)
  @ApiOperation({
    summary: 'Start setting up two-step sign-in',
    description:
      'Answers with a new secret, as text and as a QR code (an SVG data URL) for the ' +
      'authenticator app to scan. Nothing changes until the app proves it has it ' +
      '(`POST /auth/totp/confirm`); starting again replaces the secret. 409 when the server has ' +
      'no TOTP_ENCRYPTION_KEY, for a login that is not staff, or when it is already on.',
  })
  async totpSetup(
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Cache-Control', 'no-store');
    const setup = await this.auth.startTotpSetup(user.id);
    return { ...setup, qrCodeDataUrl: await qrCodeDataUrl(setup.otpauthUrl) };
  }

  @Post('totp/confirm')
  @ApiBearerAuth()
  @RateLimit({ limit: 10, windowSeconds: 300, bucket: 'auth' })
  @ApiZodBody(totpConfirmSchema)
  @HttpCode(200)
  @ApiOperation({
    summary: 'Finish setting up two-step sign-in with a code from the app',
    description:
      'Turns it on and answers with the eight recovery codes — shown this once, never again — ' +
      'and a fresh session: every other session for the account stops renewing. 400 for a ' +
      'wrong code.',
  })
  totpConfirm(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Cache-Control', 'no-store');
    return this.auth.confirmTotpSetup(user.id, body, actorOf(user));
  }

  @Post('totp/recovery-codes')
  @ApiBearerAuth()
  @RateLimit({ limit: 10, windowSeconds: 300, bucket: 'auth' })
  @ApiZodBody(totpRecoveryCodesSchema)
  @HttpCode(200)
  @ApiOperation({
    summary: 'Replace your recovery codes',
    description:
      'Costs a code from the authenticator app, so a session left open cannot take them. The ' +
      'old codes stop working. Counted with wrong sign-in codes.',
  })
  async totpRecoveryCodes(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Cache-Control', 'no-store');
    return this.countingWrongCodes(user.id, res, () =>
      this.auth.replaceRecoveryCodes(user.id, body, actorOf(user)),
    );
  }

  /**
   * Runs `fn`, counting a wrong two-step code against the account, and refusing
   * outright while it has had too many (LoginThrottle). Per account, not per
   * address, since whoever is guessing already has the password.
   */
  private async countingWrongCodes<T>(
    userId: string,
    res: Response,
    fn: () => Promise<T>,
  ): Promise<T> {
    const key = codeThrottleKey(userId);
    await this.throttle.assertAllowed(key, res, 'code');
    try {
      const result = await fn();
      await this.throttle.clear(key);
      return result;
    } catch (err) {
      if (err instanceof TotpCodeIncorrectError) await this.throttle.recordFailure(key);
      throw err;
    }
  }

  /** Protected by the global JWT guard — echoes the authenticated principal. */
  @Get('me')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Current authenticated principal' })
  me(@CurrentUser() user: AuthenticatedUser): AuthenticatedUser {
    return user;
  }
}

/** The email a sign-in is for, before validation: the throttle keys on what was sent. */
function emailOf(body: unknown): string | null {
  const email = (body as { email?: unknown } | null)?.email;
  return typeof email === 'string' && email.trim() ? email : null;
}

/** The QR code an authenticator app scans, as an image the console can show without a library. */
async function qrCodeDataUrl(otpauthUrl: string): Promise<string> {
  const svg = await qrCode(otpauthUrl, { type: 'svg', errorCorrectionLevel: 'M', margin: 2 });
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
}
