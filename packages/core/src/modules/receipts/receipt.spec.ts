import { describe, expect, it } from 'vitest';
import { buildReceipt, renderReceiptHtml, type ReceiptInput } from './receipt';
import type { CustomerPlan, InstallmentScheduleRow } from '../schedules/customer-plans.service';

const plan = {
  id: 'plan-1',
  status: 'active',
  outstanding_pesewas: 375_000,
  down_payment_pesewas: 0,
} as unknown as CustomerPlan;

const installment = {
  id: 'sched-1',
  sequence_number: 1,
  amount_paid_pesewas: 125_000,
  status: 'paid',
  paid_at: '2026-01-08T09:30:00.000Z',
  provider_reference: 'INSTL-sched-1-1',
} as unknown as InstallmentScheduleRow;

const input: ReceiptInput = {
  plan,
  installment,
  customerName: 'Ama Mensah',
  merchantName: 'Acme Electronics',
  now: new Date('2026-01-08T10:00:00.000Z'),
};

describe('buildReceipt', () => {
  it('summarises a paid installment with GHS money and a date-only paid date', () => {
    const r = buildReceipt(input);
    expect(r).toMatchObject({
      receiptNumber: 'INSTL-sched-1-1',
      customerName: 'Ama Mensah',
      merchantName: 'Acme Electronics',
      planId: 'plan-1',
      installmentSequence: 1,
      amountPaid: 'GHS 1,250.00',
      paidAt: '2026-01-08',
      outstandingAfter: 'GHS 3,750.00',
      planStatus: 'active',
    });
  });

  it('falls back to the schedule id when no provider reference is present', () => {
    const r = buildReceipt({
      ...input,
      installment: {
        ...installment,
        provider_reference: null,
      } as unknown as InstallmentScheduleRow,
    });
    expect(r.receiptNumber).toBe('sched-1');
  });
});

describe('renderReceiptHtml', () => {
  it('produces an HTML doc and escapes customer-supplied text', () => {
    const html = renderReceiptHtml(buildReceipt({ ...input, customerName: 'A<b> & "co"' }));
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain('GHS 1,250.00');
    expect(html).toContain('A&lt;b&gt; &amp; &quot;co&quot;');
    expect(html).not.toContain('<b>');
  });
});

describe('what a receipt calls the payment', () => {
  const withDeposit = {
    ...plan,
    id: '1f3e9a7c-0000-4000-8000-000000000000',
    down_payment_pesewas: 100_000,
  } as unknown as CustomerPlan;
  const row = (sequence_number: number) =>
    ({ ...installment, sequence_number }) as unknown as InstallmentScheduleRow;

  it('names the deposit, and counts instalments without it', () => {
    // "Pay in 4": a deposit and three instalments, four schedule rows.
    expect(
      buildReceipt({ ...input, plan: withDeposit, installment: row(1), scheduleLength: 4 })
        .paymentLabel,
    ).toBe('Deposit');
    expect(
      buildReceipt({ ...input, plan: withDeposit, installment: row(2), scheduleLength: 4 })
        .paymentLabel,
    ).toBe('Instalment 1 of 3');
    expect(
      buildReceipt({ ...input, plan: withDeposit, installment: row(4), scheduleLength: 4 })
        .paymentLabel,
    ).toBe('Instalment 3 of 3');
  });

  it('counts every row on a plan sold without a deposit', () => {
    expect(buildReceipt({ ...input, installment: row(1), scheduleLength: 4 }).paymentLabel).toBe(
      'Instalment 1 of 4',
    );
    expect(buildReceipt({ ...input, installment: row(2) }).paymentLabel).toBe('Instalment 2');
  });

  it('prints a short plan reference, not the internal id', () => {
    const r = buildReceipt({ ...input, plan: withDeposit, installment: row(2), scheduleLength: 4 });
    expect(r.planReference).toBe('1F3E9A7C');
    const html = renderReceiptHtml(r);
    expect(html).toContain('1F3E9A7C');
    expect(html).not.toContain(withDeposit.id);
    expect(html).toContain('Instalment 1 of 3');
    expect(html).toContain('Ejua payment receipt');
  });
});
