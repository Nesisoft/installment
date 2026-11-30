import type { EmploymentCreditPolicy } from '@installment/api-types';

/**
 * What the console tells staff employment is worth, from the policy the API
 * actually applies (GET /admin/employers/credit-policy) — so the words cannot
 * promise a higher limit the scoring engine no longer grants. Until the
 * policy has loaded, each falls back to wording without numbers.
 */

const ghs = (n: number) => `GHS ${n.toLocaleString('en-GH')}`;

/** Under a customer's employment card. */
export function employmentCardText(p: EmploymentCreditPolicy | undefined): string {
  const suffix = ' Only their newest link to a live employer counts.';
  if (!p)
    return `A verified job at a live employer can raise what this customer may borrow on a first order.${suffix}`;
  const {
    base,
    verified_employer: verified,
    payroll_consent: payroll,
  } = p.starter_max_financed_ghs;
  if (base <= 0)
    return `The starter limit is off, so employment does not change a first order.${suffix}`;
  const consent = payroll > verified ? `, and payroll consent to ${ghs(payroll)}` : '';
  const job =
    verified > base
      ? `A verified job at a live employer raises what this customer may borrow on a first order from ${ghs(base)} to ${ghs(verified)}${consent}.`
      : `A verified job does not change what this customer may borrow on a first order${consent ? `; payroll consent raises it to ${ghs(payroll)}` : ''}.`;
  return job + suffix;
}

/** Above the form for verifying a job. */
export function verifyText(p: EmploymentCreditPolicy | undefined): string {
  const ask = ' Say how you know.';
  if (!p)
    return `Verifying can let a first-time customer borrow more on their first order while the employer is active.${ask}`;
  const { base, verified_employer: verified } = p.starter_max_financed_ghs;
  if (base > 0 && verified > base) {
    return `Verifying lets a first-time customer borrow up to ${ghs(verified)} on their first order, rather than ${ghs(base)}, while the employer is active.${ask}`;
  }
  return `Verifying records how the job was confirmed; it does not change a first order's limit at present.${ask}`;
}

/** Above the form for recording payroll-deduction consent. */
export function consentText(p: EmploymentCreditPolicy | undefined): string {
  const lead = 'Only with a signed payroll-deduction mandate.';
  if (!p) return lead;
  const {
    base,
    verified_employer: verified,
    payroll_consent: payroll,
  } = p.starter_max_financed_ghs;
  const effects: string[] = [];
  if (base > 0 && payroll > verified) {
    effects.push(`with the job verified, a first order may go up to ${ghs(payroll)}`);
  }
  if (p.payroll_limit_multiplier > 1) {
    effects.push(
      `with the job verified, a scored customer's limit is multiplied by ${p.payroll_limit_multiplier}`,
    );
  }
  if (effects.length === 0) return `${lead} For now it does not raise anyone's limit.`;
  const sentence = effects.join('; and ');
  return `${lead} ${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}.`;
}
