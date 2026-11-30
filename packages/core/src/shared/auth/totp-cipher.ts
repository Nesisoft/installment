import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

/**
 * Encrypts TOTP secrets at rest (AES-256-GCM).
 *
 * A TOTP secret is a standing ability to mint codes: anyone holding it can pass
 * the second step for that person forever. Stored plain, a database backup or
 * a read-only SQL session would be enough to defeat two-step sign-in for every
 * member of staff. Encrypted under a key that lives only in the API's
 * environment, the table alone is not.
 *
 * The key is any long random string; SHA-256 turns it into the 32 bytes
 * AES-256 needs. Stored as `v1.<base64 of iv|tag|ciphertext>`, so a future key
 * or algorithm can be told apart.
 */
export class TotpCipher {
  private readonly key: Buffer;

  constructor(secretKey: string) {
    if (!secretKey || secretKey.length < 32) {
      throw new Error('TotpCipher: the key must be at least 32 characters');
    }
    this.key = createHash('sha256').update(secretKey).digest();
  }

  encrypt(plain: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `v1.${Buffer.concat([iv, tag, ct]).toString('base64')}`;
  }

  /** Throws on a tampered value or the wrong key: GCM authenticates as well as encrypts. */
  decrypt(stored: string): string {
    if (!stored.startsWith('v1.')) throw new Error('TotpCipher: unknown format');
    const raw = Buffer.from(stored.slice(3), 'base64');
    const iv = raw.subarray(0, 12);
    const tag = raw.subarray(12, 28);
    const ct = raw.subarray(28);
    const decipher = createDecipheriv('aes-256-gcm', this.key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
  }
}
