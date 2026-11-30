import { describe, expect, it } from 'vitest';
import { validateEnv } from './env.validation';

const BASE = {
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
  REDIS_URL: 'redis://localhost:6379',
};

/** The settings behind GET /storefront/support. */
describe('support settings', () => {
  it('are all optional', () => {
    const env = validateEnv(BASE);
    expect(env.SUPPORT_PHONE).toBeUndefined();
    expect(env.SUPPORT_WHATSAPP).toBeUndefined();
    expect(env.SUPPORT_EMAIL).toBeUndefined();
    expect(env.SUPPORT_HOURS).toBeUndefined();
    expect(env.SELL_SITE_URL).toBeUndefined();
  });

  it('read an empty value as not set, not as invalid', () => {
    const env = validateEnv({ ...BASE, SUPPORT_EMAIL: '', SUPPORT_PHONE: '  ', SELL_SITE_URL: '' });
    expect(env.SUPPORT_EMAIL).toBeUndefined();
    expect(env.SUPPORT_PHONE).toBeUndefined();
    expect(env.SELL_SITE_URL).toBeUndefined();
  });

  it('store a Ghana number in any usual form as E.164', () => {
    for (const raw of ['0244 123 456', '0244-123-456', '233244123456', '+233244123456']) {
      expect(validateEnv({ ...BASE, SUPPORT_PHONE: raw }).SUPPORT_PHONE, raw).toBe('+233244123456');
    }
    expect(validateEnv({ ...BASE, SUPPORT_WHATSAPP: '020 000 0001' }).SUPPORT_WHATSAPP).toBe(
      '+233200000001',
    );
  });

  it('refuse a malformed value at boot rather than printing it on a Help screen', () => {
    expect(() => validateEnv({ ...BASE, SUPPORT_PHONE: '12345' })).toThrow(/SUPPORT_PHONE/);
    expect(() => validateEnv({ ...BASE, SUPPORT_EMAIL: 'help at ejua' })).toThrow(/SUPPORT_EMAIL/);
    expect(() => validateEnv({ ...BASE, SELL_SITE_URL: 'ejua-sell' })).toThrow(/SELL_SITE_URL/);
  });
});
