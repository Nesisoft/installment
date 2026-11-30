import { describe, expect, it } from 'vitest';
import {
  base32Decode,
  base32Encode,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  hotp,
  otpauthUrl,
  totpCode,
  totpStep,
  verifyTotp,
} from './totp';
import { TotpCipher } from './totp-cipher';

describe('TOTP against the RFC 6238 test vectors (SHA-1, 8 digits)', () => {
  // Appendix B: the secret is the ASCII "12345678901234567890".
  const secret = Buffer.from('12345678901234567890');
  const vectors: [number, string][] = [
    [59, '94287082'],
    [1111111109, '07081804'],
    [1111111111, '14050471'],
    [1234567890, '89005924'],
    [2000000000, '69279037'],
    [20000000000, '65353130'],
  ];
  it.each(vectors)('at %i seconds the code is %s', (seconds, code) => {
    expect(hotp(secret, Math.floor(seconds / 30), 8)).toBe(code);
  });
});

describe('verifyTotp', () => {
  const secret = generateTotpSecret();
  const now = new Date('2026-12-01T09:00:10.000Z');

  it('accepts the current code, and one a step either side for a drifting clock', () => {
    expect(verifyTotp(secret, totpCode(secret, now), { now })).toBe(totpStep(now));
    const before = new Date(now.getTime() - 30_000);
    const after = new Date(now.getTime() + 30_000);
    expect(verifyTotp(secret, totpCode(secret, before), { now })).toBe(totpStep(before));
    expect(verifyTotp(secret, totpCode(secret, after), { now })).toBe(totpStep(after));
  });

  it('refuses a code two steps away, a wrong one, and anything not six digits', () => {
    const old = new Date(now.getTime() - 90_000);
    expect(verifyTotp(secret, totpCode(secret, old), { now })).toBeNull();
    const right = totpCode(secret, now);
    const wrong = String((Number(right) + 1) % 1_000_000).padStart(6, '0');
    expect(verifyTotp(secret, wrong, { now })).toBeNull();
    expect(verifyTotp(secret, '12345', { now })).toBeNull();
    expect(verifyTotp(secret, 'abcdef', { now })).toBeNull();
  });

  it('refuses a code from a step already used, so a seen code cannot be replayed', () => {
    const code = totpCode(secret, now);
    const step = verifyTotp(secret, code, { now })!;
    expect(verifyTotp(secret, code, { now, lastStep: step })).toBeNull();
    const next = new Date(now.getTime() + 30_000);
    expect(verifyTotp(secret, totpCode(secret, next), { now: next, lastStep: step })).toBe(
      step + 1,
    );
  });

  it('takes a code typed with a space in the middle', () => {
    const code = totpCode(secret, now);
    expect(verifyTotp(secret, `${code.slice(0, 3)} ${code.slice(3)}`, { now })).toBe(totpStep(now));
  });
});

describe('secrets, addresses and recovery codes', () => {
  it('round-trips base32 and makes 160-bit secrets', () => {
    const bytes = Buffer.from('hello, ejua');
    expect(base32Decode(base32Encode(bytes)).equals(bytes)).toBe(true);
    expect(base32Decode(generateTotpSecret())).toHaveLength(20);
  });

  it('writes the otpauth address an authenticator app reads', () => {
    const url = otpauthUrl({ issuer: 'Ejua', account: 'ama@ejua.gh', secret: 'JBSWY3DPEHPK3PXP' });
    expect(url).toBe(
      'otpauth://totp/Ejua%3Aama%40ejua.gh?secret=JBSWY3DPEHPK3PXP&issuer=Ejua&algorithm=SHA1&digits=6&period=30',
    );
  });

  it('makes eight distinct recovery codes, matched however they are typed', () => {
    const codes = generateRecoveryCodes();
    expect(codes).toHaveLength(8);
    expect(new Set(codes).size).toBe(8);
    expect(codes.every((c) => /^[a-z2-7]{4}-[a-z2-7]{4}$/.test(c))).toBe(true);
    const h = hashRecoveryCode('user-1', codes[0]!);
    expect(hashRecoveryCode('user-1', codes[0]!.toUpperCase().replace('-', ' '))).toBe(h);
    expect(hashRecoveryCode('user-2', codes[0]!)).not.toBe(h);
  });
});

describe('TotpCipher', () => {
  const key = 'k'.repeat(40);
  it('round-trips, and never stores the secret in the clear', () => {
    const c = new TotpCipher(key);
    const stored = c.encrypt('JBSWY3DPEHPK3PXP');
    expect(stored.startsWith('v1.')).toBe(true);
    expect(stored).not.toContain('JBSWY3DPEHPK3PXP');
    expect(c.decrypt(stored)).toBe('JBSWY3DPEHPK3PXP');
    expect(c.encrypt('JBSWY3DPEHPK3PXP')).not.toBe(stored);
  });

  it('refuses a tampered value or the wrong key', () => {
    const stored = new TotpCipher(key).encrypt('JBSWY3DPEHPK3PXP');
    expect(() => new TotpCipher('x'.repeat(40)).decrypt(stored)).toThrow();
    const raw = Buffer.from(stored.slice(3), 'base64');
    raw[raw.length - 1] = raw[raw.length - 1]! ^ 1;
    expect(() => new TotpCipher(key).decrypt(`v1.${raw.toString('base64')}`)).toThrow();
  });

  it('refuses a short key', () => {
    expect(() => new TotpCipher('short')).toThrow(/at least 32/);
  });
});
