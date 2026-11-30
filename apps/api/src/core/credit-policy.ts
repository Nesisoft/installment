import type { ScoredLimitPolicy, StarterPolicy } from '@installment/core';

/** The credit policy the scoring engine applies, from the CREDIT_* settings. */
export const CREDIT_POLICY = Symbol('CREDIT_POLICY');

export interface CreditPolicy {
  starter: StarterPolicy;
  scoredLimits: ScoredLimitPolicy;
}
