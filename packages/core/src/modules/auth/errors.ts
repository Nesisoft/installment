/** Generic credentials failure — deliberately does not say which part was wrong. */
export class InvalidCredentialsError extends Error {
  constructor() {
    super('Invalid email or password');
    this.name = 'InvalidCredentialsError';
  }
}

/**
 * The current password given when changing it was wrong.
 *
 * Not `InvalidCredentialsError`, because that answers 401 and every client
 * reads a 401 as "the session is over" and signs out. Someone who mistypes
 * their current password on the change form is still signed in.
 */
export class CurrentPasswordIncorrectError extends Error {
  constructor() {
    super('Your current password is not right');
    this.name = 'CurrentPasswordIncorrectError';
  }
}

export class AccountInactiveError extends Error {
  constructor() {
    super('Account is inactive');
    this.name = 'AccountInactiveError';
  }
}

export class InvalidOtpError extends Error {
  constructor() {
    super('Invalid or expired one-time passcode');
    this.name = 'InvalidOtpError';
  }
}

export class InvalidTokenError extends Error {
  constructor() {
    super('Invalid or expired token');
    this.name = 'InvalidTokenError';
  }
}

/**
 * Signup was attempted for a phone that already has a login.
 *
 * This does confirm to an unauthenticated caller that a number is registered.
 * The alternative — a silent success that sends a code which then fails — is
 * worse: it strands a real customer who simply forgot they had an account, and
 * it still burns an SMS. Rate limiting is what makes enumeration expensive.
 */
export class PhoneAlreadyRegisteredError extends Error {
  constructor() {
    super('That number already has an account. Sign in instead.');
    this.name = 'PhoneAlreadyRegisteredError';
  }
}

/**
 * Merchant signup was attempted with an email that already has a login.
 *
 * Same trade-off as the phone above: it confirms the address is registered, and
 * the alternative — accepting the signup and failing on a unique violation
 * after the merchant row is written — leaves an orphaned business behind. Rate
 * limiting is what makes enumeration expensive.
 */
export class EmailAlreadyRegisteredError extends Error {
  constructor() {
    super('That email already has an account. Sign in instead.');
    this.name = 'EmailAlreadyRegisteredError';
  }
}

/**
 * A two-step sign-in code — from the authenticator app, or a recovery code —
 * was wrong, already used, or from too far in the past or future.
 *
 * 400 rather than 401 for the same reason as a wrong current password: every
 * client reads 401 as "the session is over", and someone setting the feature
 * up is signed in and must stay so.
 */
export class TotpCodeIncorrectError extends Error {
  constructor() {
    super('That code is not right. Codes change every 30 seconds — try the one showing now.');
    this.name = 'TotpCodeIncorrectError';
  }
}

/**
 * Two-step sign-in cannot be used here: the server has no TOTP_ENCRYPTION_KEY,
 * or the key it has cannot read this account's secret (it was changed), or the
 * account is not a member of staff.
 */
export class TotpUnavailableError extends Error {
  constructor(message = 'Two-step sign-in is not available on this server.') {
    super(message);
    this.name = 'TotpUnavailableError';
  }
}

/** Setting two-step sign-in up again while it is on. */
export class TotpAlreadyEnabledError extends Error {
  constructor() {
    super('Two-step sign-in is already on for this account.');
    this.name = 'TotpAlreadyEnabledError';
  }
}

/** Confirming a set-up that was never started, or that a reset has since wiped. */
export class TotpSetupNotStartedError extends Error {
  constructor() {
    super('Start setting up two-step sign-in first.');
    this.name = 'TotpSetupNotStartedError';
  }
}
