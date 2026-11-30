import { PasswordService } from '../../shared/auth/password.service';
import { JwtService, TOTP_CHALLENGE_TTL_SECONDS } from '../../shared/auth/jwt.service';
import { OtpService } from '../../shared/auth/otp.service';
import { TotpCipher } from '../../shared/auth/totp-cipher';
import {
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  otpauthUrl,
  verifyTotp,
} from '../../shared/auth/totp';
import { UsersService, STAFF_USER_TYPES, type User, type UserActor } from '../users/users.service';
import { UserNotFoundError } from '../users/errors';
import { CustomersService } from '../customers/customers.service';
import { placeholderEmailFor } from '../customers/placeholder-email';
import { MerchantsService } from '../merchants/merchants.service';
import { SYSTEM_ACTORS } from '../../shared/constants/system-actors';
import { type GhanaRegion, type MomoProviderCode } from '../../shared/validators/ghana';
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
} from './dto';
import {
  AccountInactiveError,
  CurrentPasswordIncorrectError,
  InvalidCredentialsError,
  InvalidOtpError,
  InvalidTokenError,
  PhoneAlreadyRegisteredError,
  EmailAlreadyRegisteredError,
  TotpAlreadyEnabledError,
  TotpCodeIncorrectError,
  TotpSetupNotStartedError,
  TotpUnavailableError,
} from './errors';

/** Minimal SMS port — @installment/sms-client's clients satisfy it structurally. */
export interface SmsSender {
  send(message: { to: string; sender: string; message: string }): Promise<unknown>;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
}

export interface AuthResult {
  userId: string;
  userType: string;
  tokens: AuthTokens;
  permissions: string[];
  /**
   * The password was chosen by someone else and must be replaced before the
   * login can do anything; `permissions` is empty until it is.
   */
  mustChangePassword: boolean;
  /**
   * Two-step sign-in is required of this account and not set up yet; like
   * `mustChangePassword`, `permissions` is empty until it is.
   */
  mustEnrollTotp: boolean;
  /** Present when a recovery code was used to sign in: how many are left. */
  recoveryCodesLeft?: number;
}

/**
 * The password was right, and the account uses two-step sign-in: no session
 * yet, only a ticket to trade for one with a code from the authenticator app.
 */
export interface TotpChallenge {
  totpRequired: true;
  challengeToken: string;
  /** When the ticket stops being accepted (ISO 8601). */
  expiresAt: string;
}

/** What an email-and-password sign-in answers: a session, or the request for a code. */
export type PasswordLoginResult = AuthResult | TotpChallenge;

/** What setting up two-step sign-in shows: the secret, as text and as the QR's address. */
export interface TotpSetup {
  /** Base32, for typing into an app by hand when the QR cannot be scanned. */
  secret: string;
  /** `otpauth://totp/...` — the QR code encodes this. */
  otpauthUrl: string;
}

export interface TotpStatus {
  /** The server can do two-step sign-in at all (it has TOTP_ENCRYPTION_KEY). */
  available: boolean;
  enabled: boolean;
  enabledAt: string | null;
  /** The policy makes this account use it. */
  required: boolean;
  recoveryCodesLeft: number;
}

export interface AuthServiceDeps {
  users: UsersService;
  passwords: PasswordService;
  jwt: JwtService;
  otp: OtpService;
  /** Optional SMS delivery for customer OTP. If absent, OTP is generated but not sent. */
  sms?: SmsSender;
  /** Registered SMS sender id. Default 'Installmt'. */
  smsSenderId?: string;
  /** Override the OTP SMS body. */
  otpMessage?: (code: string) => string;
  /** Required for customer self-signup; without it the signup methods refuse. */
  customers?: CustomersService;
  /** Required for merchant self-signup; without it the merchant methods refuse. */
  merchants?: MerchantsService;
  /**
   * Gives a newly signed-up merchant their shopfront.
   *
   * A callback rather than a StoresService, because stores live in
   * `@installment/commerce`, which depends on core — taking the service
   * directly would invert that. The API wires it; core never learns what a
   * store is beyond "somebody else provisions one".
   *
   * Called after the merchant and its login exist, in its own transaction, so a
   * failure here leaves a merchant with no shopfront rather than no account.
   * That state is recoverable and visible: the portal answers "no store has
   * been created for this merchant yet", and an admin reviews every signup
   * before it can trade anyway.
   */
  provisionStore?: (input: {
    merchantId: string;
    shopName: string;
    categorySlug?: string;
    city?: string;
    region?: GhanaRegion;
  }) => Promise<void>;
  /**
   * Refuses a shop category that does not exist, before anything is written.
   *
   * Separate from `provisionStore` and called first, because that one runs
   * after the merchant and its login are committed: a bad slug there would cost
   * somebody an account they then cannot re-register with. Commerce owns what a
   * valid shop category is; core only asks.
   */
  assertShopCategory?: (slug: string) => Promise<void>;
  /**
   * Turns the MoMo number a merchant gave at signup into a real payout
   * destination.
   *
   * A callback for the same reason as `provisionStore`, and one more: it is the
   * only thing in signup that talks to a payment provider, and taking
   * `PayoutAccountService` directly would make every AuthService fixture grow a
   * Paystack stub.
   *
   * Called after the account exists and allowed to fail. A merchant who mistyped
   * a digit, or a provider having a bad afternoon, must not cost somebody their
   * shop — and the failure is visible and recoverable: the payout-account screen
   * says "not connected" and the settlement run skips them until it is.
   */
  setMobileMoneyPayout?: (input: {
    merchantId: string;
    momoNumber: string;
    momoProvider: MomoProviderCode;
  }) => Promise<void>;
  /**
   * Encrypts the secrets behind two-step sign-in. Without it the feature is
   * off: nobody can set it up, and the policy enforces nothing (the API passes
   * `staffTotp: 'none'` to UsersService). An account that already has it on
   * still has to give a second step — a recovery code, which needs no key.
   */
  totpCipher?: TotpCipher;
  /** The name the authenticator app files the codes under. Default `Ejua`. */
  totpIssuer?: string;
}

/** Signup codes live in their own keyspace so a login code cannot create an account. */
const signupTarget = (phone: string): string => `signup:${phone}`;

/**
 * And merchant signup codes in their own again, so a code sent to open a
 * shopper account cannot be burned to register a business on the same number.
 */
const merchantSignupTarget = (phone: string): string => `merchant-signup:${phone}`;

/** And password-reset codes in a third, so no other flow's code can reset a password. */
const merchantResetTarget = (phone: string): string => `merchant-reset:${phone}`;

/** How long a reset code lives; what the caller is told when no code was sent. */
const RESET_CODE_TTL_MS = 5 * 60_000;

const resetMessage = (code: string): string =>
  `Your Ejua Sell password reset code is ${code}. It expires in 5 minutes. ` +
  `If you did not ask for it, ignore this message: your password has not changed.`;

const defaultOtpMessage = (code: string): string =>
  `Your Installment verification code is ${code}. It expires in 5 minutes.`;

/**
 * Authentication for the three actor classes:
 *   * staff (admin/agent) and merchants → email + password
 *   * customers → phone + OTP
 * Issues HS256 access/refresh JWTs; refresh() rotates the pair.
 *
 * Every token carries the account's `token_version` as `tv`. Changing or
 * resetting a password moves the account to the next version, and refresh()
 * refuses a token from an older one — so a password change signs out every
 * other device, and a stolen refresh token stops working. A token from before
 * versions existed has no `tv` and reads as 0, the version every account
 * started at.
 */
export class AuthService {
  constructor(private readonly deps: AuthServiceDeps) {}

  async passwordLogin(rawInput: unknown): Promise<PasswordLoginResult> {
    const { email, password } = loginSchema.parse(rawInput);
    const user = await this.deps.users.findByEmail(email);
    if (!user || !user.password_hash) throw new InvalidCredentialsError();
    if (!user.is_active || user.deleted_at) throw new AccountInactiveError();

    const ok = await this.deps.passwords.verify(password, user.password_hash);
    if (!ok) throw new InvalidCredentialsError();

    // With two-step sign-in on, the right password only earns the chance to
    // give a code. The ticket carries the token version, so a password change
    // or a reset of two-step sign-in in the meantime voids it.
    if (user.totp_enabled_at) {
      return {
        totpRequired: true,
        challengeToken: this.deps.jwt.signTotpChallenge(user.id, user.token_version),
        expiresAt: new Date(Date.now() + TOTP_CHALLENGE_TTL_SECONDS * 1000).toISOString(),
      };
    }

    await this.deps.users.recordLogin(user.id);
    return this.result(user);
  }

  // --- Two-step sign-in -------------------------------------------------------

  /**
   * Whose sign-in a challenge ticket is, without using it. The API counts
   * wrong codes per account, and needs to know the account before it checks.
   */
  totpChallengeUser(challengeToken: string): string {
    try {
      return this.deps.jwt.verifyTotpChallenge(challengeToken).userId;
    } catch {
      throw new InvalidTokenError();
    }
  }

  /**
   * The second step: the ticket from the password step, and a code — six
   * digits from the authenticator app, or one of the recovery codes, which is
   * used up. Answers with the session.
   */
  async completeTotpLogin(rawInput: unknown): Promise<AuthResult> {
    const { challengeToken, code } = totpLoginSchema.parse(rawInput);
    let claim: { userId: string; tokenVersion: number };
    try {
      claim = this.deps.jwt.verifyTotpChallenge(challengeToken);
    } catch {
      throw new InvalidTokenError();
    }
    const user = await this.deps.users.getById(claim.userId).catch(() => null);
    if (!user || !user.is_active || user.deleted_at) throw new AccountInactiveError();
    if (user.token_version !== claim.tokenVersion || !user.totp_enabled_at) {
      throw new InvalidTokenError();
    }

    let recoveryCodesLeft: number | undefined;
    const digits = code.replace(/\s/g, '');
    if (/^\d{6}$/.test(digits)) {
      await this.acceptTotpCode(user, digits);
    } else {
      const left = await this.deps.users.consumeRecoveryCode(
        user.id,
        hashRecoveryCode(user.id, code),
        actorFor(user),
      );
      if (left === null) throw new TotpCodeIncorrectError();
      recoveryCodesLeft = left;
    }

    await this.deps.users.recordLogin(user.id);
    const result = await this.result(user);
    return recoveryCodesLeft === undefined ? result : { ...result, recoveryCodesLeft };
  }

  /** Where the account stands, for its settings page. */
  async getTotpStatus(userId: string): Promise<TotpStatus> {
    const user = await this.activeUser(userId);
    return {
      available: Boolean(this.deps.totpCipher),
      enabled: Boolean(user.totp_enabled_at),
      enabledAt: user.totp_enabled_at,
      required: await this.deps.users.totpRequiredFor(user),
      recoveryCodesLeft: user.totp_enabled_at ? user.totp_recovery_hashes.length : 0,
    };
  }

  /**
   * Setting up, step 1: a new secret, kept pending until the person proves
   * their app has it. Starting again replaces the pending one, so a QR code
   * shown on a screen someone photographed goes stale with the next attempt.
   */
  async startTotpSetup(userId: string): Promise<TotpSetup> {
    const cipher = this.requireCipher();
    const user = await this.activeUser(userId);
    if (!(STAFF_USER_TYPES as readonly string[]).includes(user.user_type)) {
      throw new TotpUnavailableError('Two-step sign-in is for staff accounts.');
    }
    if (user.totp_enabled_at) throw new TotpAlreadyEnabledError();

    const secret = generateTotpSecret();
    await this.deps.users.setPendingTotp(user.id, cipher.encrypt(secret));
    return {
      secret,
      otpauthUrl: otpauthUrl({
        issuer: this.deps.totpIssuer ?? 'Ejua',
        account: user.email,
        secret,
      }),
    };
  }

  /**
   * Setting up, step 2: a code from the app proves it has the secret. Turns
   * two-step sign-in on and hands back the recovery codes — the only time they
   * are ever shown — with a fresh session: every other one has just ended.
   */
  async confirmTotpSetup(
    userId: string,
    rawInput: unknown,
    actor: UserActor,
  ): Promise<AuthResult & { recoveryCodes: string[] }> {
    const { code } = totpConfirmSchema.parse(rawInput);
    const cipher = this.requireCipher();
    const user = await this.activeUser(userId);
    if (user.totp_enabled_at) throw new TotpAlreadyEnabledError();
    if (!user.totp_pending_secret_encrypted) throw new TotpSetupNotStartedError();

    let secret: string;
    try {
      secret = cipher.decrypt(user.totp_pending_secret_encrypted);
    } catch {
      // Encrypted under a key the server no longer has: start again.
      throw new TotpSetupNotStartedError();
    }
    const step = verifyTotp(secret, code);
    if (step === null) throw new TotpCodeIncorrectError();

    const recoveryCodes = generateRecoveryCodes();
    const updated = await this.deps.users.enableTotp(
      user.id,
      { recoveryHashes: recoveryCodes.map((c) => hashRecoveryCode(user.id, c)), lastStep: step },
      actor,
    );
    if (!updated) throw new TotpSetupNotStartedError();
    return { ...(await this.result(updated)), recoveryCodes };
  }

  /**
   * A new set of recovery codes, for someone running low. Costs a code from
   * the app, so a session left open on a shared computer cannot take them.
   */
  async replaceRecoveryCodes(
    userId: string,
    rawInput: unknown,
    actor: UserActor,
  ): Promise<{ recoveryCodes: string[] }> {
    const { code } = totpRecoveryCodesSchema.parse(rawInput);
    const user = await this.activeUser(userId);
    if (!user.totp_enabled_at) throw new TotpSetupNotStartedError();
    await this.acceptTotpCode(user, code);

    const recoveryCodes = generateRecoveryCodes();
    await this.deps.users.replaceRecoveryCodes(
      user.id,
      recoveryCodes.map((c) => hashRecoveryCode(user.id, c)),
      actor,
    );
    return { recoveryCodes };
  }

  /**
   * Checks a six-digit code against the account's secret and spends its
   * 30-second window: a code is good once, even within its own window.
   */
  private async acceptTotpCode(user: User, code: string): Promise<void> {
    const unavailable = () =>
      new TotpUnavailableError(
        'Codes from an authenticator app cannot be checked on this server just now. ' +
          'Use one of your recovery codes, or ask an administrator.',
      );
    const cipher = this.deps.totpCipher;
    if (!cipher || !user.totp_secret_encrypted) throw unavailable();
    let secret: string;
    try {
      secret = cipher.decrypt(user.totp_secret_encrypted);
    } catch {
      // TOTP_ENCRYPTION_KEY was changed: this secret cannot be read any more.
      throw unavailable();
    }
    const step = verifyTotp(secret, code, { lastStep: user.totp_last_step });
    if (step === null) throw new TotpCodeIncorrectError();
    // Claimed in one statement: of two sign-ins racing with one code, one wins.
    if (!(await this.deps.users.recordTotpStep(user.id, step))) {
      throw new TotpCodeIncorrectError();
    }
  }

  private requireCipher(): TotpCipher {
    if (!this.deps.totpCipher) throw new TotpUnavailableError();
    return this.deps.totpCipher;
  }

  private async activeUser(userId: string): Promise<User> {
    const user = await this.deps.users.getById(userId).catch(() => null);
    if (!user || !user.is_active || user.deleted_at) throw new AccountInactiveError();
    return user;
  }

  async customerOtpStart(rawInput: unknown): Promise<{ expiresAt: Date }> {
    const { phone } = otpStartSchema.parse(rawInput);
    const user = await this.deps.users.findByPhone(phone);
    if (!user || !user.is_active) throw new UserNotFoundError(phone);

    const { code, expiresAt } = await this.deps.otp.start(phone);
    if (this.deps.sms) {
      await this.deps.sms.send({
        to: phone,
        sender: this.deps.smsSenderId ?? 'Installmt',
        message: (this.deps.otpMessage ?? defaultOtpMessage)(code),
      });
    }
    return { expiresAt };
  }

  async customerOtpVerify(rawInput: unknown): Promise<AuthResult> {
    const { phone, code } = otpVerifySchema.parse(rawInput);
    const ok = await this.deps.otp.verify(phone, code);
    if (!ok) throw new InvalidOtpError();

    const user = await this.deps.users.findByPhone(phone);
    if (!user || !user.is_active) throw new InvalidOtpError();

    await this.deps.users.recordLogin(user.id);
    return this.result(user);
  }

  /**
   * Step 1 of self-signup: send a code, create nothing.
   *
   * Verify-then-create, deliberately. If rows were written here, every bot that
   * hit this endpoint would leave a customer record and an SMS bill behind, and
   * an abandoned signup would squat the phone number that a real customer needs.
   */
  async customerSignupStart(rawInput: unknown): Promise<{ expiresAt: Date }> {
    const { phone } = signupStartSchema.parse(rawInput);
    const existing = await this.deps.users.findByPhone(phone);
    if (existing) throw new PhoneAlreadyRegisteredError();

    const { code, expiresAt } = await this.deps.otp.start(signupTarget(phone));
    if (this.deps.sms) {
      await this.deps.sms.send({
        to: phone,
        sender: this.deps.smsSenderId ?? 'Installmt',
        message: (this.deps.otpMessage ?? defaultOtpMessage)(code),
      });
    }
    return { expiresAt };
  }

  /**
   * Step 2: the code checks out, so create the account and sign them in.
   *
   * The customer record and the login are written in separate transactions
   * (each service owns its own). A crash between them leaves an unlinked
   * customer rather than a broken account, and the reuse branch below adopts it
   * on the next attempt instead of colliding with the unique phone.
   */
  /**
   * Step 2: prove the code before the registration form is shown.
   *
   * The code is burned here, and a short-lived ticket takes its place. Doing it
   * this way means someone cannot be asked to fill in a whole form only to be
   * told at the end that the code was wrong or had expired — and because the
   * OTP itself lives five minutes, the ticket is what gives them time to type.
   *
   * Still creates nothing: the ticket is a claim about a phone, not an account.
   */
  async customerSignupVerifyCode(rawInput: unknown): Promise<{ signupToken: string }> {
    const input = signupVerifyCodeSchema.parse(rawInput);

    if (await this.deps.users.findByPhone(input.phone)) throw new PhoneAlreadyRegisteredError();

    const ok = await this.deps.otp.verify(signupTarget(input.phone), input.code);
    if (!ok) throw new InvalidOtpError();

    return { signupToken: this.deps.jwt.signSignup(input.phone) };
  }

  /**
   * Step 3: the ticket plus the profile — the call that actually creates the
   * account. The phone comes from the ticket, never from the request body, so a
   * caller cannot verify one number and register a different one.
   */
  async customerSignupComplete(rawInput: unknown): Promise<AuthResult> {
    const input = signupCompleteSchema.parse(rawInput);

    let phone: string;
    try {
      phone = this.deps.jwt.verifySignup(input.signupToken);
    } catch {
      throw new InvalidTokenError();
    }

    return this.createVerifiedCustomer({
      phone,
      first_name: input.first_name,
      last_name: input.last_name,
      ...(input.email ? { email: input.email } : {}),
      date_of_birth: input.date_of_birth,
      consents: input.consents,
    });
  }

  /**
   * Single-call signup: code and profile together. Kept for callers that submit
   * both at once; the three-step flow (start -> verify-code -> complete) is what
   * the customer app uses, so a bad code is caught before the form is filled.
   */
  async customerSignupVerify(rawInput: unknown): Promise<AuthResult> {
    const input = signupVerifySchema.parse(rawInput);

    const ok = await this.deps.otp.verify(signupTarget(input.phone), input.code);
    if (!ok) throw new InvalidOtpError();

    return this.createVerifiedCustomer(input);
  }

  // --- Merchant self-signup -------------------------------------------------
  //
  // The same three steps as the customer flow, on the same OTP machinery: a
  // Ghanaian trader has a phone, and this system has no email delivery. The
  // phone proves a person is behind the account before any row is written;
  // email and password are what they log in with afterwards.
  //
  // Everything created here is inert. The merchant lands `pending_kyc` and the
  // shopfront `draft`, so a merchant can do all their own setup — branding,
  // products, photos, stock — and none of it is visible or purchasable until an
  // admin activates them. Since #61 that is enforced on both the storefront and
  // checkout, which is what makes self-signup safe to open at all.

  /**
   * Step 1: send a code. Refuses a phone that already backs a merchant.
   *
   * `merchants.findByPhone`, not `users.findByPhone`: a merchant's phone lives
   * on the merchant row and never on their `users` row, because merchants log
   * in with email and password and `createMerchantUser` takes no phone. The
   * users lookup looked right, sent the SMS, let the applicant fill in the
   * whole form, and only failed at the last step on `merchants_phone_key`.
   *
   * Scoped to merchants on purpose: a shopper who decides to open a shop should
   * not be turned away for already buying here on that number.
   */
  async merchantSignupStart(rawInput: unknown): Promise<{ expiresAt: Date }> {
    const { phone } = merchantSignupStartSchema.parse(rawInput);
    const merchants = this.deps.merchants;
    if (!merchants) {
      throw new Error('AuthService: merchants dependency is required for merchant signup');
    }
    if (await merchants.findByPhone(phone)) throw new PhoneAlreadyRegisteredError();

    const { code, expiresAt } = await this.deps.otp.start(merchantSignupTarget(phone));
    if (this.deps.sms) {
      await this.deps.sms.send({
        to: phone,
        sender: this.deps.smsSenderId ?? 'Installmt',
        message: (this.deps.otpMessage ?? defaultOtpMessage)(code),
      });
    }
    return { expiresAt };
  }

  /** Step 2: prove the code, before the business form is shown. */
  async merchantSignupVerifyCode(rawInput: unknown): Promise<{ signupToken: string }> {
    const input = merchantSignupVerifyCodeSchema.parse(rawInput);
    if (await this.deps.merchants?.findByPhone(input.phone)) {
      throw new PhoneAlreadyRegisteredError();
    }

    const ok = await this.deps.otp.verify(merchantSignupTarget(input.phone), input.code);
    if (!ok) throw new InvalidOtpError();

    return { signupToken: this.deps.jwt.signSignup(input.phone, 'merchant') };
  }

  /**
   * Step 3: the ticket plus the business — the call that creates the merchant,
   * its login and its shopfront.
   *
   * The phone comes from the ticket, never from the body, so a caller cannot
   * verify one number and register another. The ticket is scoped, so one minted
   * by the customer flow is refused here.
   */
  async merchantSignupComplete(rawInput: unknown): Promise<AuthResult> {
    const input = merchantSignupCompleteSchema.parse(rawInput);
    const merchants = this.deps.merchants;
    if (!merchants) {
      throw new Error('AuthService: merchants dependency is required for merchant signup');
    }

    let phone: string;
    try {
      phone = this.deps.jwt.verifySignup(input.signupToken, 'merchant');
    } catch {
      throw new InvalidTokenError();
    }

    // Re-check under the proven phone and the claimed email: another signup may
    // have won the race between step 2 and step 3. The email is checked against
    // logins, because that is what a merchant signs in with and `users.email`
    // is unique across every actor class.
    if (await merchants.findByPhone(phone)) throw new PhoneAlreadyRegisteredError();
    if (await this.deps.users.findByEmail(input.email)) throw new EmailAlreadyRegisteredError();

    // Before the first write, for the reason on the dep itself.
    if (input.primary_category_slug && this.deps.assertShopCategory) {
      await this.deps.assertShopCategory(input.primary_category_slug);
    }

    const systemActor = { actorId: SYSTEM_ACTORS.SYSTEM, actorType: 'system' as const };

    // No commercial terms in the input, so the platform's defaults apply. A
    // merchant naming their own take-rate at signup would be the business model
    // handed over in a request body.
    const merchant = await merchants.create(
      {
        business_name: input.business_name,
        legal_name: input.legal_name,
        email: input.email,
        phone,
        ...(input.tin ? { tin: input.tin } : {}),
        ...(input.registration_number ? { registration_number: input.registration_number } : {}),
      },
      systemActor,
    );

    const user = await this.deps.users.createMerchantUser(
      {
        email: input.email,
        name: input.business_name,
        password: input.password,
        merchant_id: merchant.id,
      },
      systemActor,
    );

    if (this.deps.provisionStore) {
      await this.deps.provisionStore({
        merchantId: merchant.id,
        shopName: input.business_name,
        categorySlug: input.primary_category_slug,
        city: input.city,
        region: input.region,
      });
    }

    // Last, and swallowed. Everything above is this person's account; this is a
    // convenience that saves them a trip to the payout screen, and it reaches a
    // third party over the network to do it. A merchant with a shop and no
    // payout account is a state the portal already explains and already lets
    // them fix. A merchant with no shop because Paystack timed out is not.
    if (this.deps.setMobileMoneyPayout && input.momo_number && input.momo_provider) {
      try {
        await this.deps.setMobileMoneyPayout({
          merchantId: merchant.id,
          momoNumber: input.momo_number,
          momoProvider: input.momo_provider,
        });
      } catch {
        // Nothing was written: `set` resolves and creates the recipient before
        // it touches the row, so a failure here leaves the bank columns null
        // rather than holding an unverified number that looks like a
        // destination.
      }
    }

    await this.deps.users.recordLogin(user.id);
    return this.result(user);
  }

  // --- Merchant password reset ----------------------------------------------
  //
  // A seller who has forgotten their password proves the phone the shop was
  // opened with — the one thing signup already verified — and chooses a new
  // password. Phone, not email, because this system has no email delivery and
  // a Ghanaian trader's phone is the channel they actually have.

  /**
   * Step 1: text a code to the shop's phone, if it is one.
   *
   * Answers the same whether or not the number belongs to a shop, and sends
   * nothing when it does not, so this cannot be used to learn which numbers
   * run shops — the reset form says "if that number belongs to a shop".
   */
  async merchantPasswordResetStart(rawInput: unknown): Promise<{ expiresAt: Date }> {
    const { phone } = merchantPasswordResetStartSchema.parse(rawInput);
    const login = await this.merchantOwnerLoginByPhone(phone);
    if (!login || !login.is_active) {
      return { expiresAt: new Date(Date.now() + RESET_CODE_TTL_MS) };
    }

    const { code, expiresAt } = await this.deps.otp.start(merchantResetTarget(phone));
    if (this.deps.sms) {
      await this.deps.sms.send({
        to: phone,
        sender: this.deps.smsSenderId ?? 'Installmt',
        message: resetMessage(code),
      });
    }
    return { expiresAt };
  }

  /** Step 2: the code buys a short-lived ticket for that phone, scoped to resets. */
  async merchantPasswordResetVerifyCode(rawInput: unknown): Promise<{ resetToken: string }> {
    const input = merchantPasswordResetVerifyCodeSchema.parse(rawInput);
    const ok = await this.deps.otp.verify(merchantResetTarget(input.phone), input.code);
    if (!ok) throw new InvalidOtpError();
    return { resetToken: this.deps.jwt.signSignup(input.phone, 'merchant-reset') };
  }

  /**
   * Step 3: the ticket sets the new password and signs the seller in. Every
   * other session the account held ends, as with any password change.
   */
  async merchantPasswordResetComplete(rawInput: unknown): Promise<AuthResult> {
    const input = merchantPasswordResetCompleteSchema.parse(rawInput);
    let phone: string;
    try {
      phone = this.deps.jwt.verifySignup(input.resetToken, 'merchant-reset');
    } catch {
      throw new InvalidTokenError();
    }

    const login = await this.merchantOwnerLoginByPhone(phone);
    if (!login) throw new InvalidTokenError();
    if (!login.is_active || login.deleted_at) throw new AccountInactiveError();

    const updated = await this.deps.users.changeOwnPassword(
      login.id,
      input.new_password,
      { actorId: login.id, actorType: 'merchant' },
      'recovered',
    );
    await this.deps.users.recordLogin(updated.id);
    return this.result(updated);
  }

  /** The login the shop on this phone was opened with, if there is one. */
  private async merchantOwnerLoginByPhone(phone: string): Promise<User | undefined> {
    const merchant = await this.deps.merchants?.findByPhone(phone);
    if (!merchant) return undefined;
    return this.deps.users.findMerchantOwnerLogin(merchant.id, merchant.email);
  }

  /**
   * Creates the account for a phone whose ownership has already been proven —
   * by a burned OTP or by a signup ticket. Never call this without one.
   */
  private async createVerifiedCustomer(input: {
    phone: string;
    first_name: string;
    last_name: string;
    email?: string;
    /**
     * Required on the way in, because `gate.age_range` is a hard gate that
     * declines an unknown age and this column is the only thing it reads.
     */
    date_of_birth: string;
    consents: { marketing?: boolean };
  }): Promise<AuthResult> {
    const customers = this.deps.customers;
    if (!customers) throw new Error('AuthService: customers dependency is required for signup');

    // Re-check under the proven phone: another signup may have won the race.
    if (await this.deps.users.findByPhone(input.phone)) throw new PhoneAlreadyRegisteredError();

    const systemActor = { actorId: SYSTEM_ACTORS.SYSTEM, actorType: 'system' as const };
    const existing = await customers.findByPhone(input.phone);
    const customer =
      existing && !existing.user_id
        ? existing // adopt an earlier attempt that never got its login
        : await customers.register(
            {
              first_name: input.first_name,
              last_name: input.last_name,
              email: input.email ?? placeholderEmailFor(input.phone),
              phone: input.phone,
              date_of_birth: input.date_of_birth,
            },
            systemActor,
          );

    // Links the customer by phone (claiming only an unlinked one) and grants
    // the customer role.
    const user = await this.deps.users.createCustomerUser(
      {
        phone: input.phone,
        name: `${input.first_name} ${input.last_name}`,
        ...(input.email ? { email: input.email } : {}),
      },
      systemActor,
    );

    // Now that the person has an identity, their consents are recorded as their
    // own act rather than the system's.
    const selfActor = { actorId: customer.id, actorType: 'customer' as const };
    await customers.recordConsent(customer.id, { type: 'data_processing' }, selfActor);
    await customers.recordConsent(customer.id, { type: 'credit_scoring' }, selfActor);
    if (input.consents.marketing) {
      await customers.recordConsent(customer.id, { type: 'marketing' }, selfActor);
    }

    await this.deps.users.recordLogin(user.id);
    return this.result(user);
  }

  async refresh(rawInput: unknown): Promise<AuthTokens> {
    const { refreshToken } = refreshSchema.parse(rawInput);
    let claims: { sub: string; tv?: unknown };
    try {
      claims = this.deps.jwt.verifyRefresh(refreshToken);
    } catch {
      throw new InvalidTokenError();
    }

    const user = await this.deps.users.getById(claims.sub).catch(() => null);
    if (!user || !user.is_active || user.deleted_at) throw new AccountInactiveError();
    // Issued before the password last changed: that session has ended.
    if ((typeof claims.tv === 'number' ? claims.tv : 0) !== user.token_version) {
      throw new InvalidTokenError();
    }
    return this.issueTokens(user);
  }

  /**
   * The signed-in owner of a password login replaces it.
   *
   * Answers with a fresh session at the account's new token version, so the
   * device that made the change stays signed in while every other one is
   * signed out. A wrong current password is `CurrentPasswordIncorrectError`,
   * not `InvalidCredentialsError`, so the client does not read it as the
   * session ending.
   */
  async changePassword(userId: string, rawInput: unknown, actor: UserActor): Promise<AuthResult> {
    const { current_password, new_password } = changePasswordSchema.parse(rawInput);
    const user = await this.deps.users.getById(userId).catch(() => null);
    if (!user || !user.is_active || user.deleted_at) throw new AccountInactiveError();
    // A phone-code login has no password to change.
    if (!user.password_hash) throw new CurrentPasswordIncorrectError();

    const ok = await this.deps.passwords.verify(current_password, user.password_hash);
    if (!ok) throw new CurrentPasswordIncorrectError();

    const updated = await this.deps.users.changeOwnPassword(user.id, new_password, actor);
    return this.result(updated);
  }

  private issueTokens(user: User): AuthTokens {
    const claims = { sub: user.id, user_type: user.user_type, tv: user.token_version };
    return {
      accessToken: this.deps.jwt.signAccess(claims),
      refreshToken: this.deps.jwt.signRefresh(claims),
    };
  }

  private async result(user: User): Promise<AuthResult> {
    const permissions = await this.deps.users.getPermissions(user.id);
    return {
      userId: user.id,
      userType: user.user_type,
      tokens: this.issueTokens(user),
      permissions: [...permissions],
      mustChangePassword: user.must_change_password,
      mustEnrollTotp: await this.deps.users.totpEnrollmentRequired(user),
    };
  }
}

/** The account acting on itself, as the audit log records it. */
function actorFor(user: User): UserActor {
  const actorType =
    user.user_type === 'merchant'
      ? 'merchant'
      : user.user_type === 'customer'
        ? 'customer'
        : 'admin';
  return { actorId: user.id, actorType };
}
