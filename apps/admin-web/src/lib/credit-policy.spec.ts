import { describe, expect, it } from 'vitest';
import type { EmploymentCreditPolicy } from '@installment/api-types';
import { consentText, employmentCardText, verifyText } from './credit-policy';

const policy = (
  base: number,
  verified: number,
  payroll: number,
  multiplier = 1,
): EmploymentCreditPolicy => ({
  starter_max_financed_ghs: { base, verified_employer: verified, payroll_consent: payroll },
  payroll_limit_multiplier: multiplier,
});

describe('what the console says employment is worth', () => {
  it('says payroll consent raises nothing under the default policy', () => {
    const p = policy(250, 750, 750);
    expect(employmentCardText(p)).toBe(
      'A verified job at a live employer raises what this customer may borrow on a first order from GHS 250 to GHS 750. Only their newest link to a live employer counts.',
    );
    expect(verifyText(p)).toBe(
      'Verifying lets a first-time customer borrow up to GHS 750 on their first order, rather than GHS 250, while the employer is active. Say how you know.',
    );
    expect(consentText(p)).toBe(
      "Only with a signed payroll-deduction mandate. For now it does not raise anyone's limit.",
    );
  });

  it('names what consent does once the policy gives it weight again', () => {
    const p = policy(250, 750, 2000, 2);
    expect(employmentCardText(p)).toContain('to GHS 750, and payroll consent to GHS 2,000.');
    expect(consentText(p)).toBe(
      "Only with a signed payroll-deduction mandate. With the job verified, a first order may go up to GHS 2,000; and with the job verified, a scored customer's limit is multiplied by 2.",
    );
  });

  it('does not promise anything when the starter policy is off', () => {
    const p = policy(0, 0, 0);
    expect(employmentCardText(p)).toContain('The starter limit is off');
    expect(verifyText(p)).toContain('does not change');
    expect(consentText(p)).toContain('does not raise');
  });

  it('falls back to wording without numbers before the policy loads', () => {
    expect(employmentCardText(undefined)).toContain('can raise');
    expect(verifyText(undefined)).toContain('Say how you know.');
    expect(consentText(undefined)).toBe('Only with a signed payroll-deduction mandate.');
  });
});
