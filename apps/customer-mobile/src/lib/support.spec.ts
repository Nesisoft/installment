import { describe, expect, it } from 'vitest';
import { contactOptions, localPhone } from './support';

const none = { phone: null, whatsapp: null, email: null, hours: null, sell_url: null };

describe('localPhone', () => {
  it('writes an E.164 number the way it is read in Ghana', () => {
    expect(localPhone('+233244123456')).toBe('024 412 3456');
    expect(localPhone('+233200000001')).toBe('020 000 0001');
  });
});

describe('contactOptions', () => {
  it('lists only what the deployment has set, WhatsApp first', () => {
    expect(contactOptions(undefined)).toEqual([]);
    expect(contactOptions(none)).toEqual([]);
    const all = contactOptions({
      ...none,
      phone: '+233244123456',
      whatsapp: '+233200000001',
      email: 'help@ejua.gh',
    });
    expect(all.map((o) => o.kind)).toEqual(['whatsapp', 'phone', 'email']);
    expect(all.map((o) => o.url)).toEqual([
      'https://wa.me/233200000001',
      'tel:+233244123456',
      'mailto:help@ejua.gh',
    ]);
    expect(all[0]!.detail).toBe('020 000 0001');
  });

  it('works with any one channel on its own', () => {
    expect(contactOptions({ ...none, email: 'help@ejua.gh' }).map((o) => o.kind)).toEqual([
      'email',
    ]);
  });
});
