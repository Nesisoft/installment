import { beforeAll, describe, expect, it } from 'vitest';
import {
  configureZodForApps,
  changePasswordSchema,
  createMerchantSchema,
  loginSchema,
  signupCompleteSchema,
} from '@installment/api-types';

type Parsed = { success: boolean; error?: { issues: { message: string; path: PropertyKey[] }[] } };
const messageFor = (result: Parsed, field: string) =>
  result.error?.issues.find((i) => i.path[0] === field)?.message ?? null;

const merchant = {
  business_name: 'Shop',
  legal_name: 'Shop Ltd',
  email: 'shop@example.gh',
  phone: '0244123456',
};

/**
 * The console shows the first issue's message under a form. Zod 4's own
 * wording is for developers; these are the words staff see.
 */
describe('form messages in the console', () => {
  beforeAll(() => configureZodForApps());

  it('says Required for a field left empty or missing', () => {
    const { business_name: _omitted, ...missing } = merchant;
    expect(messageFor(createMerchantSchema.safeParse(missing), 'business_name')).toBe('Required');
    expect(
      messageFor(createMerchantSchema.safeParse({ ...merchant, legal_name: '' }), 'legal_name'),
    ).toBe('Required');
  });

  it('says what a valid email is', () => {
    expect(
      messageFor(createMerchantSchema.safeParse({ ...merchant, email: 'nope' }), 'email'),
    ).toBe('Enter a valid email address');
  });

  it('gives lengths, amounts and choices in plain words', () => {
    expect(
      messageFor(
        changePasswordSchema.safeParse({ current_password: 'old', new_password: 'short' }),
        'new_password',
      ),
    ).toBe('Use at least 8 characters');
    expect(messageFor(createMerchantSchema.safeParse({ ...merchant, phone: '024' }), 'phone')).toBe(
      'Use at least 7 characters',
    );
    expect(
      messageFor(
        createMerchantSchema.safeParse({ ...merchant, default_mdr_bps: 5000 }),
        'default_mdr_bps',
      ),
    ).toBe('Must be at most 2000');
    expect(
      messageFor(
        createMerchantSchema.safeParse({ ...merchant, default_business_model: 'barter' }),
        'default_business_model',
      ),
    ).toBe('Choose one of the options');
  });

  it("keeps a schema's own message", () => {
    expect(messageFor(loginSchema.safeParse({ email: 'nope', password: 'x' }), 'email')).toBe(
      'Enter a valid email',
    );
    expect(
      messageFor(
        changePasswordSchema.safeParse({
          current_password: 'same-one-1',
          new_password: 'same-one-1',
        }),
        'new_password',
      ),
    ).toBe('Choose a password different from the current one');
    const consent = signupCompleteSchema.safeParse({
      signupToken: 't',
      first_name: 'Ama',
      last_name: 'Mensah',
      consents: { data_processing: false, credit_scoring: true },
    });
    expect(consent.error?.issues.map((i) => i.message)).toContain(
      'Please agree to how we use your data',
    );
  });
});
