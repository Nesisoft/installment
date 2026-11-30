import { Money } from '../../shared/money/money';
import type { CustomerPlan, InstallmentScheduleRow } from '../schedules/customer-plans.service';

export interface Receipt {
  receiptNumber: string;
  issuedAt: string;
  customerName: string;
  merchantName: string | null;
  planId: string;
  /** The plan as a person reads it on paper: the first 8 characters of its id, upper-cased. */
  planReference: string;
  installmentSequence: number;
  /**
   * What this payment was: "Deposit", or "Instalment 2 of 3". Instalments are
   * counted without the deposit, because that is how the plan was sold —
   * "pay in 4" is a deposit and three instalments.
   */
  paymentLabel: string;
  amountPaid: string;
  paidAt: string | null;
  outstandingAfter: string;
  planStatus: string;
}

export interface ReceiptInput {
  plan: CustomerPlan;
  /** The PAID installment this receipt acknowledges. */
  installment: InstallmentScheduleRow;
  customerName: string;
  merchantName?: string | null;
  /** Rows on the plan's schedule, deposit included; without it the label has no "of N". */
  scheduleLength?: number;
  now?: Date;
}

const ghs = (pesewas: number): string => Money.fromPesewas(pesewas).format();

/** Builds a payment receipt (pure) from a paid installment + its plan. */
export function buildReceipt(input: ReceiptInput): Receipt {
  const { plan, installment } = input;
  return {
    receiptNumber: installment.provider_reference ?? installment.id,
    issuedAt: (input.now ?? new Date()).toISOString(),
    customerName: input.customerName,
    merchantName: input.merchantName ?? null,
    planId: plan.id,
    planReference: plan.id.slice(0, 8).toUpperCase(),
    installmentSequence: installment.sequence_number,
    paymentLabel: paymentLabel(plan, installment.sequence_number, input.scheduleLength),
    amountPaid: ghs(installment.amount_paid_pesewas),
    paidAt: installment.paid_at ? installment.paid_at.slice(0, 10) : null,
    outstandingAfter: ghs(plan.outstanding_pesewas),
    planStatus: plan.status,
  };
}

/**
 * "Deposit" for the first row of a plan sold with one; otherwise the
 * instalment's place among the instalments, counted without the deposit.
 */
function paymentLabel(plan: CustomerPlan, sequence: number, scheduleLength?: number): string {
  const hasDeposit = plan.down_payment_pesewas > 0;
  if (hasDeposit && sequence === 1) return 'Deposit';
  const n = hasDeposit ? sequence - 1 : sequence;
  const of = scheduleLength ? scheduleLength - (hasDeposit ? 1 : 0) : null;
  return of ? `Instalment ${n} of ${of}` : `Instalment ${n}`;
}

function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Renders a print-ready HTML receipt (the customer prints → PDF, or it goes in an email). */
export function renderReceiptHtml(r: Receipt): string {
  const rows = [
    ['Receipt no.', r.receiptNumber],
    ['Customer', r.customerName],
    ['Seller', r.merchantName ?? '—'],
    ['Plan', r.planReference],
    ['Payment', r.paymentLabel],
    ['Amount paid', r.amountPaid],
    ['Paid on', r.paidAt ?? '—'],
    ['Left to pay on this plan', r.outstandingAfter],
  ]
    .map(([k, v]) => `<tr><th>${esc(k!)}</th><td>${esc(v!)}</td></tr>`)
    .join('');

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Ejua payment receipt</title>
<style>
  body { font-family: system-ui, sans-serif; color: #1a1a1a; margin: 2rem; max-width: 480px; }
  h1 { font-size: 1.25rem; }
  .meta { color: #555; margin-bottom: 1rem; }
  table { border-collapse: collapse; width: 100%; }
  th, td { border: 1px solid #ddd; padding: 6px 10px; text-align: left; font-size: 0.9rem; }
  th { background: #f5f5f5; width: 45%; }
  .paid { color: #137333; font-weight: 600; }
</style></head><body>
<h1>Ejua payment receipt <span class="paid">✓ PAID</span></h1>
<div class="meta">Issued ${esc(r.issuedAt)}</div>
<table><tbody>${rows}</tbody></table>
</body></html>`;
}
