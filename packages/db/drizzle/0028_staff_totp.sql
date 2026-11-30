-- ============================================================================
-- 0028_staff_totp.sql  (Two-step sign-in for staff: an authenticator app code)
-- ============================================================================
-- The console can issue refunds, confirm payments made outside Paystack,
-- approve sellers and reset passwords, all behind one password. These columns
-- add a second step: a six-digit code from an authenticator app (TOTP, RFC
-- 6238), asked for after the password.
--
--   totp_secret_encrypted          The shared secret the codes are derived
--                                  from, encrypted (AES-256-GCM) with a key the
--                                  database never sees (TOTP_ENCRYPTION_KEY), so
--                                  a copy of this table cannot mint codes.
--   totp_pending_secret_encrypted  A secret being set up: shown to the person
--                                  as a QR code, and only made the real one
--                                  when they prove their app produces it.
--   totp_enabled_at                When two-step sign-in was turned on.
--   totp_last_step                 The 30-second window of the last code
--                                  accepted, so a code seen over a shoulder
--                                  cannot be used a second time.
--   totp_recovery_hashes           SHA-256 hashes of the single-use recovery
--                                  codes handed out at setup; one is removed
--                                  as it is used.
-- ============================================================================

BEGIN;

ALTER TABLE users
  ADD COLUMN totp_secret_encrypted TEXT,
  ADD COLUMN totp_pending_secret_encrypted TEXT,
  ADD COLUMN totp_enabled_at TIMESTAMPTZ,
  ADD COLUMN totp_last_step BIGINT,
  ADD COLUMN totp_recovery_hashes TEXT[] NOT NULL DEFAULT '{}';

-- On means a secret, and a secret means on.
ALTER TABLE users
  ADD CONSTRAINT users_totp_enabled_has_secret CHECK (
    (totp_enabled_at IS NULL) = (totp_secret_encrypted IS NULL)
  );

COMMENT ON COLUMN users.totp_secret_encrypted IS
  'TOTP secret, AES-256-GCM under TOTP_ENCRYPTION_KEY; null when two-step sign-in is off.';
COMMENT ON COLUMN users.totp_pending_secret_encrypted IS
  'A TOTP secret being set up, made real once the person proves their app produces it.';
COMMENT ON COLUMN users.totp_enabled_at IS 'When two-step sign-in was turned on.';
COMMENT ON COLUMN users.totp_last_step IS
  'The 30-second window of the last accepted code; codes from it or earlier are refused.';
COMMENT ON COLUMN users.totp_recovery_hashes IS
  'SHA-256 hashes of unused single-use recovery codes.';

COMMIT;
