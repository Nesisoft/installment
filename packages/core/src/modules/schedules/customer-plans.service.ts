import { and, desc, eq, inArray, lte, sql } from 'drizzle-orm';
import { schema, type Database } from '@installment/db';
import { AuditLogger, type AuditActorType } from '../audit/audit-logger.service';
import { runInTransaction, type TransactionalTx } from '../../shared/event-bus/transaction';
import { isUniqueViolation } from '../../shared/db/pg-errors';
import { MANUAL_CASH_REF, PROVIDER_CASH_REF, PlanCashLedger } from './plan-cash-ledger';
import { ScheduleGenerator, type ScheduleBusinessModel } from './schedule-generator';
import {
  SCHEDULE_TERMINAL_STATES,
  nextScheduleStatus,
  type ScheduleEvent,
  type ScheduleStatus,
} from './state-machine';
import { recordManualPaymentSchema, refundInstallmentSchema } from './dto';
import {
  CustomerPlanNotFoundError,
  InstallmentNotPayableError,
  InstallmentRefundDueDateInPastError,
  InstallmentRefundNotForgivableError,
  InstallmentRefundNotRecollectableError,
  PlanActivationError,
  PlanAlreadyActiveError,
  PlanDefaultError,
  ReceiptNotAvailableError,
  ScheduleConcurrencyError,
  ScheduleNotFoundError,
} from './errors';
import { buildStatement, type Statement } from '../statements/statement';
import { orderShareOf } from './refund-shares';
import { buildReceipt, type Receipt } from '../receipts/receipt';
import type { PayoutRecorder, RecordPayoutAccrualInput } from '../settlements/payout-recorder';
import type { ReserveReleaseService } from '../settlements/reserve-release.service';
import type { DefaultService } from '../settlements/default.service';
import { effectiveRates, type BusinessModel } from '../settlements/model-config';
import { planTermsSchema } from '../applications/plan-terms';

const cp = schema.customer_plans;
const sched = schema.installment_schedule;
const apps = schema.applications;
const merchants = schema.merchants;
const customers = schema.customers;
const auditEvents = schema.audit_events;

export type CustomerPlan = typeof schema.customer_plans.$inferSelect;
export type InstallmentScheduleRow = typeof schema.installment_schedule.$inferSelect;

export interface PlanActor {
  actorId: string;
  actorType: AuditActorType;
}

export interface ActivatedPlan {
  plan: CustomerPlan;
  schedule: InstallmentScheduleRow[];
}

export interface ManualPaymentResult {
  schedule: InstallmentScheduleRow;
  plan: CustomerPlan;
}

/**
 * The only thing this service needs from the refund module, expressed as a port
 * so refunds can depend on schedules without schedules depending back.
 * Satisfied by `RefundService.recordIntent`.
 */
export interface RefundIntentRecorder {
  recordIntent(
    input: { customerPlanId: string; scheduleId: string; amountPesewas: number },
    tx: TransactionalTx,
  ): Promise<void>;
}

/**
 * Which settlement event to apply for the state the schedule is actually in
 * when confirmed money arrives. Anything not listed uses
 * `late_payment_received` (see the state machine's late-settlement edges).
 */
const SETTLEMENT_EVENT: Partial<Record<ScheduleStatus, ScheduleEvent>> = {
  processing: 'charge_succeeded',
  in_collections: 'payment_recovered',
};

/**
 * Owns the `customer_plans` lifecycle. Activation turns an approved application
 * into an active plan plus its full installment schedule, atomically: the plan
 * row, every schedule row, and the audit entry commit together.
 */
export class CustomerPlansService {
  constructor(
    private readonly db: Database,
    private readonly audit: AuditLogger,
    private readonly generator: ScheduleGenerator = new ScheduleGenerator(),
    /**
     * Books merchant payout accruals as plans hit their model-defined triggers.
     * Optional so framework-free callers / tests can omit settlement plumbing.
     */
    private readonly payoutRecorder?: PayoutRecorder,
    /**
     * Tracks the reserve withheld by each accrual for later release. Wired
     * alongside {@link payoutRecorder}; optional for the same reason.
     */
    private readonly reserveRelease?: ReserveReleaseService,
    /**
     * Allocates the loss when a plan defaults. Wired alongside the other
     * settlement services; optional for the same reason.
     */
    private readonly defaultService?: DefaultService,
    /**
     * Books the customer-side cash legs. Optional so framework-free callers and
     * tests can omit ledger plumbing — but production must wire it: without it
     * the ledger has no inbound leg at all and cannot be reconciled against the
     * provider.
     */
    private readonly cashLedger?: PlanCashLedger,
    /**
     * Records the obligation to return a refunded installment to the customer,
     * inside the refund's own transaction. Optional for the same reason as the
     * rest — but without it a refund updates the books and nothing ever sends
     * the money.
     */
    private readonly refunds?: RefundIntentRecorder,
  ) {}

  /**
   * Books one accrual and, when it withholds reserve, records the matching
   * held-reserve tracking row — both inside the caller's transaction. Returns
   * nothing; callers fire it per trigger. A replayed accrual books nothing, so
   * it tracks nothing either: a plan that completes, re-opens on a re-collect
   * and completes again would otherwise hold its reserve twice, and the second
   * row would release money the ledger never withheld.
   */
  private async accrueAndTrack(
    tx: TransactionalTx,
    input: RecordPayoutAccrualInput,
    heldAt: Date,
  ): Promise<void> {
    if (!this.payoutRecorder) return;
    const breakdown = await this.payoutRecorder.recordPayoutAccrual(input, tx);
    if (breakdown && !breakdown.replayed && breakdown.reservePesewas > 0 && this.reserveRelease) {
      await this.reserveRelease.recordHeldReserve(
        {
          merchantId: input.merchantId,
          customerPlanId: input.customerPlanId,
          model: input.model,
          amountPesewas: breakdown.reservePesewas,
          heldAt,
        },
        tx,
      );
    }
  }

  async activateFromApplication(
    applicationId: string,
    actor: PlanActor,
    now: Date = new Date(),
  ): Promise<ActivatedPlan> {
    const application = (
      await this.db.select().from(apps).where(eq(apps.id, applicationId)).limit(1)
    )[0];
    if (!application) throw new PlanActivationError(`Application ${applicationId} not found`);
    if (application.status !== 'approved') {
      throw new PlanActivationError(
        `Application ${applicationId} is "${application.status}", not approved`,
      );
    }

    // The terms the customer applied under, locked at submit — never the
    // template's current ones. A template's interest, fees and grace period are
    // editable while it is live; reading them here priced an application that
    // waited in manual review by whatever staff had since set. Withdrawing the
    // template does not stop this either: the customer already applied, and
    // nothing would release an approved order that could not activate.
    const parsed = planTermsSchema.safeParse(application.plan_terms);
    if (!parsed.success) {
      throw new PlanActivationError(`Application ${applicationId} has no valid locked plan terms`);
    }
    const terms = parsed.data;

    const merchant = (
      await this.db
        .select({
          mdrOverride: merchants.mdr_bps_override,
          reserveOverride: merchants.reserve_bps_override,
        })
        .from(merchants)
        .where(eq(merchants.id, application.merchant_id))
        .limit(1)
    )[0];
    if (!merchant) throw new PlanActivationError(`Merchant ${application.merchant_id} not found`);

    // Freeze the effective rates onto the plan. A NULL override means this
    // merchant never negotiated, so the business model's own risk-based rate
    // applies — layaway carries a lower reserve than rent_to_own for a reason.
    // Snapshotting rather than re-reading means changing a merchant's terms can
    // never retroactively alter accruals already booked on an append-only book.
    const { mdrBps: effectiveMdrBps, reserveBps: effectiveReserveBps } = effectiveRates(
      terms.business_model as BusinessModel,
      { mdrBpsOverride: merchant.mdrOverride, reserveBpsOverride: merchant.reserveOverride },
    );

    // Schedule is derived from the locked terms. (Accepted counter-offer
    // amounts on the application are honoured in a later refinement.)
    const generated = this.generator.generate({
      businessModel: terms.business_model as ScheduleBusinessModel,
      orderAmountPesewas: application.order_amount_pesewas,
      downPaymentBps: terms.down_payment_bps,
      interestRateBps: terms.interest_rate_bps,
      serviceFeeFlatPesewas: terms.service_fee_flat_pesewas,
      numberOfInstallments: terms.number_of_installments,
      installmentFrequencyDays: terms.installment_frequency_days,
      gracePeriodDays: terms.grace_period_days,
      startDate: now,
    });

    const nowIso = now.toISOString();

    return runInTransaction(this.db, async (tx) => {
      const existing = await tx
        .select({ id: cp.id })
        .from(cp)
        .where(eq(cp.application_id, applicationId))
        .limit(1);
      if (existing[0]) throw new PlanAlreadyActiveError(applicationId);

      // The check above is only a friendly-error fast path — it races under
      // READ COMMITTED. customer_plans_application_uq (0007) is what actually
      // guarantees one plan per application; translate it to the same error so
      // the loser of a race is indistinguishable from a sequential duplicate.
      let plan: CustomerPlan | undefined;
      try {
        [plan] = await tx
          .insert(cp)
          .values({
            customer_id: application.customer_id,
            merchant_id: application.merchant_id,
            plan_template_id: application.plan_template_id,
            application_id: applicationId,
            business_model: terms.business_model,
            number_of_installments: terms.number_of_installments,
            installment_frequency_days: terms.installment_frequency_days,
            grace_period_days: terms.grace_period_days,
            mdr_bps: effectiveMdrBps,
            reserve_bps: effectiveReserveBps,
            // The plan is the contract: snapshot the late-fee terms here so
            // repricing the template later cannot change what this customer
            // agreed to. LateFeeService reads these columns and nothing else,
            // so omitting them (as this insert did) left every plan at the
            // column default of 0 and made accrual unreachable.
            late_fee_bps_per_week: terms.late_fee_bps_per_week,
            late_fee_cap_bps: terms.late_fee_cap_bps,
            order_amount_pesewas: application.order_amount_pesewas,
            down_payment_pesewas: generated.downPaymentPesewas,
            financed_amount_pesewas: generated.financedAmountPesewas,
            total_interest_pesewas: generated.totalInterestPesewas,
            total_fees_pesewas: generated.totalFeesPesewas,
            total_payable_pesewas: generated.totalPayablePesewas,
            outstanding_pesewas: generated.totalPayablePesewas,
            status: 'active',
            approved_at: nowIso,
            activated_at: nowIso,
          })
          .returning();
      } catch (err) {
        if (isUniqueViolation(err, 'customer_plans_application_uq')) {
          throw new PlanAlreadyActiveError(applicationId);
        }
        throw err;
      }
      if (!plan) throw new Error('customer_plans insert returned no row');

      const schedule = await tx
        .insert(sched)
        .values(
          generated.installments.map((i) => ({
            customer_plan_id: plan.id,
            sequence_number: i.sequenceNumber,
            amount_due_pesewas: i.amountDuePesewas,
            due_date: i.dueDate,
            grace_until_date: i.graceUntilDate,
          })),
        )
        .returning();

      await this.audit.append(tx, {
        entityType: 'customer_plan',
        entityId: plan.id,
        eventType: 'customer_plan.activated',
        toState: 'active',
        actorId: actor.actorId,
        actorType: actor.actorType,
        metadata: {
          application_id: applicationId,
          installments: schedule.length,
          total_payable_pesewas: generated.totalPayablePesewas,
        },
      });

      // Book the order_approved accrual atomically with activation. MODEL_CONFIG
      // decides whether anything books — bnpl/rent_to_own pay 100% here, hybrid/
      // layaway pay nothing on activation (the recorder returns null).
      await this.accrueAndTrack(
        tx,
        {
          customerPlanId: plan.id,
          merchantId: application.merchant_id,
          orderAmountPesewas: application.order_amount_pesewas,
          model: terms.business_model as BusinessModel,
          trigger: 'order_approved',
        },
        now,
      );

      schedule.sort((a, b) => a.sequence_number - b.sequence_number);
      return { plan, schedule };
    });
  }

  /**
   * Records an out-of-band payment against one installment (admin override):
   * marks it paid, decrements the plan's outstanding balance, completes the
   * plan when nothing remains, and audits each change — all atomically.
   */
  async recordManualPayment(
    scheduleId: string,
    rawInput: unknown,
    actor: PlanActor,
    now: Date = new Date(),
  ): Promise<ManualPaymentResult> {
    const input = recordManualPaymentSchema.parse(rawInput);
    const nowIso = now.toISOString();
    const providerReference = input.provider_reference ?? 'manual';

    return runInTransaction(this.db, async (tx) => {
      const installment = (
        await tx.select().from(sched).where(eq(sched.id, scheduleId)).for('update').limit(1)
      )[0];
      if (!installment) throw new ScheduleNotFoundError(scheduleId);

      const from = installment.status as ScheduleStatus;
      if (from === 'paid' || SCHEDULE_TERMINAL_STATES.has(from)) {
        throw new InstallmentNotPayableError(scheduleId, from);
      }

      return this.finalisePaidInstallment(tx, installment, from, 'schedule.manual_payment', actor, {
        nowIso,
        providerReference,
        reason: input.reason,
        // Out-of-band cash never reached the provider; keep it out of the
        // account we reconcile against their balance.
        cashRef: MANUAL_CASH_REF,
      });
    });
  }

  /**
   * Settles an installment that Paystack confirmed as charged. Only valid from
   * `processing` (the state machine's charge_succeeded transition) — replays
   * land here as an illegal transition, which the caller treats idempotently.
   */
  async recordChargeSuccess(
    scheduleId: string,
    opts: { providerReference: string },
    actor: PlanActor,
    now: Date = new Date(),
  ): Promise<ManualPaymentResult> {
    const nowIso = now.toISOString();
    return runInTransaction(this.db, async (tx) => {
      const installment = (
        await tx.select().from(sched).where(eq(sched.id, scheduleId)).for('update').limit(1)
      )[0];
      if (!installment) throw new ScheduleNotFoundError(scheduleId);

      const from = installment.status as ScheduleStatus;
      // Money confirmed by the provider settles the installment regardless of
      // where the schedule had moved to in the meantime. Only the event name
      // differs, so the audit trail records *how* the payment arrived.
      // nextScheduleStatus still rejects the genuinely illegal cases — an
      // already-`paid` row, or a terminal one.
      const event = SETTLEMENT_EVENT[from] ?? 'late_payment_received';
      nextScheduleStatus(from, event);
      return this.finalisePaidInstallment(tx, installment, from, `schedule.${event}`, actor, {
        nowIso,
        providerReference: opts.providerReference,
      });
    });
  }

  /** Loads one installment row (throws if it doesn't exist). */
  async getInstallment(scheduleId: string): Promise<InstallmentScheduleRow> {
    const row = (await this.db.select().from(sched).where(eq(sched.id, scheduleId)).limit(1))[0];
    if (!row) throw new ScheduleNotFoundError(scheduleId);
    return row;
  }

  /**
   * Refunds a paid installment. The money goes back either way; what happens
   * to the debt is the caller's choice (`refundInstallmentSchema`):
   *
   * - `forgive` (default) — the instalment is written off. `outstanding` is
   *   left where the payment put it and the plan completes when the rest is
   *   paid. The seller gives back what they were credited for its order share
   *   (`reverseAccrualsForRefund`), and the platform gives back its interest
   *   and fees (`refund-shares.ts`). A cancellation or a return.
   * - `recollect` — the customer still owes it. `outstanding` goes back up by
   *   the instalment, the plan re-opens if it had completed, the seller keeps
   *   the sale, and a new instalment for the same amount is scheduled.
   *
   * There used to be one refund that did half of each: it put the debt back on
   * the plan, reversed the seller's credit, and left no instalment to collect
   * the debt with — `refunded` is terminal — so the plan could never complete.
   *
   * Either way the late fee paid on it is handed back from revenue, where
   * collection booked it, and is not re-collected.
   *
   * The state machine enforces the precondition (only `paid` may refund);
   * replays land on `refunded`, which is terminal, so a re-call throws
   * {@link ScheduleTerminalStateError}.
   */
  async refundInstallment(
    scheduleId: string,
    rawInput: unknown,
    actor: PlanActor,
    now: Date = new Date(),
  ): Promise<ManualPaymentResult & { recollect?: InstallmentScheduleRow }> {
    const input = refundInstallmentSchema.parse(rawInput ?? {});
    const nowIso = now.toISOString();
    return runInTransaction(this.db, async (tx) => {
      const installment = (
        await tx.select().from(sched).where(eq(sched.id, scheduleId)).for('update').limit(1)
      )[0];
      if (!installment) throw new ScheduleNotFoundError(scheduleId);

      const from = installment.status as ScheduleStatus;
      nextScheduleStatus(from, 'refund_issued'); // only `paid` allowed; throws otherwise

      const plan = (
        await tx
          .select()
          .from(cp)
          .where(eq(cp.id, installment.customer_plan_id))
          .for('update')
          .limit(1)
      )[0];
      if (!plan) throw new CustomerPlanNotFoundError(installment.customer_plan_id);

      // What goes back to the customer is everything they paid on it: the
      // instalment and any late fee. The two are handed back from different
      // places, so they are kept apart. `restoredDebt` (re-collect only) is the
      // instalment alone: `finalisePaidInstallment` only ever took `amount_due`
      // off `outstanding_pesewas`, because a late fee is a penalty on top of
      // the contract, not part of `total_payable_pesewas`.
      const refundAmount = installment.amount_paid_pesewas;
      const lateFeeRefunded = Math.min(installment.late_fee_pesewas, refundAmount);
      const principalRefunded = refundAmount - lateFeeRefunded;
      const restoredDebt = installment.amount_due_pesewas;

      if (input.mode === 'recollect' && plan.status !== 'active' && plan.status !== 'completed') {
        throw new InstallmentRefundNotRecollectableError(plan.id, plan.status);
      }
      const today = nowIso.slice(0, 10);
      if (input.mode === 'recollect' && input.due_date !== undefined && input.due_date < today) {
        throw new InstallmentRefundDueDateInPastError(input.due_date, today);
      }

      // A forgive splits the instalment: the order share is the seller's to
      // give back, the rest is the platform's interest and fees.
      const orderShare =
        input.mode === 'forgive'
          ? Math.min(principalRefunded, await this.orderShareOf(tx, plan, installment.id))
          : 0;
      const financeShare = input.mode === 'forgive' ? principalRefunded - orderShare : 0;
      if (input.mode === 'forgive' && this.payoutRecorder && orderShare > 0) {
        const credited = await this.payoutRecorder.creditedNotReversed(plan.id, tx);
        if (credited < orderShare) {
          throw new InstallmentRefundNotForgivableError(installment.id, credited, orderShare);
        }
      }

      const [updatedSchedule] = await tx
        .update(sched)
        .set({
          status: 'refunded',
          status_changed_at: nowIso,
          // Nothing was net paid on this installment any more. Leaving the
          // column intact double-counted the money: `buildStatement` sums
          // `amount_paid_pesewas` across every row regardless of status.
          // The amount survives on the refunds row and in the audit event.
          amount_paid_pesewas: 0,
          version: installment.version + 1,
        })
        .where(and(eq(sched.id, installment.id), eq(sched.version, installment.version)))
        .returning();
      if (!updatedSchedule) throw new ScheduleConcurrencyError(installment.id);

      let updatedPlan = plan;
      let recollect: InstallmentScheduleRow | undefined;
      if (input.mode === 'recollect') {
        // The debt is back, so the plan is no longer satisfied.
        const newOutstanding = plan.outstanding_pesewas + restoredDebt;
        const reopen = plan.status === 'completed' && newOutstanding > 0;
        const [row] = await tx
          .update(cp)
          .set({
            outstanding_pesewas: newOutstanding,
            ...(reopen ? { status: 'active', completed_at: null } : {}),
          })
          .where(eq(cp.id, plan.id))
          .returning();
        if (!row) throw new Error('customer_plans update returned no row');
        updatedPlan = row;
        if (reopen) {
          // Money is owed on it again, so its reserve buffers live risk: the
          // release clock restarts at the next completion.
          await this.reserveRelease?.markPlanReopened(plan.id, tx);
          await this.audit.append(tx, {
            entityType: 'customer_plan',
            entityId: plan.id,
            eventType: 'customer_plan.reopened',
            fromState: 'completed',
            toState: 'active',
            actorId: actor.actorId,
            actorType: actor.actorType,
            reason: 'refund_issued',
          });
        }

        // And something to collect it with: the same amount, after the last
        // instalment, on the date asked for.
        const [last] = await tx
          .select({ n: sched.sequence_number })
          .from(sched)
          .where(eq(sched.customer_plan_id, plan.id))
          .orderBy(desc(sched.sequence_number))
          .limit(1);
        const dueDate = input.due_date ?? addDays(nowIso.slice(0, 10), 7);
        [recollect] = await tx
          .insert(sched)
          .values({
            customer_plan_id: plan.id,
            sequence_number: (last?.n ?? 0) + 1,
            amount_due_pesewas: restoredDebt,
            due_date: dueDate,
            grace_until_date: addDays(dueDate, plan.grace_period_days),
          })
          .returning();
      }

      await this.audit.append(tx, {
        entityType: 'installment_schedule',
        entityId: installment.id,
        eventType: 'schedule.refund_issued',
        fromState: from,
        toState: 'refunded',
        actorId: actor.actorId,
        actorType: actor.actorType,
        reason: input.reason,
        metadata: {
          refund_amount_pesewas: refundAmount,
          late_fee_refunded_pesewas: lateFeeRefunded,
          mode: input.mode,
          ...(input.mode === 'forgive'
            ? { order_share_pesewas: orderShare, finance_share_pesewas: financeShare }
            : {}),
          ...(recollect
            ? { recollect_schedule_id: recollect.id, recollect_due_date: recollect.due_date }
            : {}),
        },
      });

      // Forgiving makes the seller bear the refund of what they sold: they give
      // back what they were credited for the order share. Re-collecting leaves
      // the sale standing, so the seller keeps their credit and the new
      // instalment pays it off.
      if (input.mode === 'forgive' && this.payoutRecorder && orderShare > 0) {
        await this.payoutRecorder.reverseAccrualsForRefund(
          {
            customerPlanId: plan.id,
            scheduleId: installment.id,
            // The order share only. The interest, fees and late fee were never
            // the seller's.
            refundAmountPesewas: orderShare,
            model: plan.business_model as BusinessModel,
            // Mirror the forward accrual exactly.
            mdrBps: plan.mdr_bps,
            reserveBps: plan.reserve_bps,
          },
          tx,
        );
      }

      // Undo the collection's own credit, and record what is owed back. The
      // obligation lands in `refund_payable` and stays there until the money
      // physically leaves (S7).
      await this.cashLedger?.reverseCollection(
        {
          scheduleId: installment.id,
          customerPlanId: plan.id,
          amountPesewas: principalRefunded,
          lateFeePesewas: lateFeeRefunded,
          financeSharePesewas: financeShare,
        },
        tx,
      );

      // The obligation now exists as a durable, chaseable record rather than a
      // ledger balance nothing reads. It commits with the flip: there is no
      // window in which the schedule says "refunded" and no one is on the hook
      // for sending the money.
      await this.refunds?.recordIntent(
        {
          customerPlanId: plan.id,
          scheduleId: installment.id,
          amountPesewas: refundAmount,
        },
        tx,
      );

      return { schedule: updatedSchedule, plan: updatedPlan, ...(recollect ? { recollect } : {}) };
    });
  }

  /**
   * The order share of one instalment (`refund-shares.ts`). A re-collected
   * instalment is a copy of the one it replaced, and carries that one's share:
   * it is traced back through the refund that created it to a row the
   * generator wrote.
   */
  private async orderShareOf(
    tx: TransactionalTx,
    plan: CustomerPlan,
    scheduleId: string,
  ): Promise<number> {
    const rows = await tx
      .select({
        id: sched.id,
        sequence_number: sched.sequence_number,
        amount_due_pesewas: sched.amount_due_pesewas,
      })
      .from(sched)
      .where(eq(sched.customer_plan_id, plan.id));
    const copies = await tx
      .select({
        replaced: auditEvents.entity_id,
        copy: sql<string | null>`${auditEvents.metadata} ->> 'recollect_schedule_id'`,
      })
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.entity_type, 'installment_schedule'),
          eq(auditEvents.event_type, 'schedule.refund_issued'),
          inArray(
            auditEvents.entity_id,
            rows.map((r) => r.id),
          ),
        ),
      );
    const copiedFrom = new Map<string, string>();
    for (const c of copies) if (c.copy) copiedFrom.set(c.copy, c.replaced);

    let origin = scheduleId;
    for (let hops = 0; copiedFrom.has(origin) && hops <= rows.length; hops++) {
      origin = copiedFrom.get(origin)!;
    }
    return orderShareOf(
      plan,
      rows.filter((r) => !copiedFrom.has(r.id)),
      origin,
    );
  }

  /**
   * Writes a plan off as defaulted: transitions the plan active → defaulted,
   * stamps `defaulted_at`, and allocates the unrecovered loss across the
   * model's risk split (reserve / merchant claw-back / platform pool) — all in
   * one transaction. The unrecovered amount defaults to the plan's outstanding.
   */
  async markPlanDefaulted(
    planId: string,
    opts: { reason?: string; unrecoveredAmountPesewas?: number },
    actor: PlanActor,
    now: Date = new Date(),
  ): Promise<CustomerPlan> {
    const nowIso = now.toISOString();
    return runInTransaction(this.db, async (tx) => {
      const plan = (await tx.select().from(cp).where(eq(cp.id, planId)).for('update').limit(1))[0];
      if (!plan) throw new CustomerPlanNotFoundError(planId);
      if (plan.status !== 'active') throw new PlanDefaultError(planId, plan.status);

      const unrecovered = opts.unrecoveredAmountPesewas ?? plan.outstanding_pesewas;

      const [updated] = await tx
        .update(cp)
        .set({ status: 'defaulted', defaulted_at: nowIso })
        .where(eq(cp.id, planId))
        .returning();
      if (!updated) throw new Error('customer_plans update returned no row');

      await this.audit.append(tx, {
        entityType: 'customer_plan',
        entityId: planId,
        eventType: 'customer_plan.defaulted',
        fromState: 'active',
        toState: 'defaulted',
        actorId: actor.actorId,
        actorType: actor.actorType,
        reason: opts.reason,
        metadata: { unrecovered_amount_pesewas: unrecovered },
      });

      if (this.defaultService) {
        await this.defaultService.handleDefault(
          {
            customerPlanId: planId,
            merchantId: plan.merchant_id,
            model: plan.business_model as BusinessModel,
            unrecoveredAmountPesewas: unrecovered,
          },
          tx,
        );
      }

      // Whatever reserve survives the loss allocation still belongs to the
      // merchant. Default is the last event this plan will ever have — it can
      // no longer complete or be delivered — so it starts the release clock the
      // buffer policies would otherwise wait on forever.
      await this.reserveRelease?.markPlanDefaulted(planId, now, tx);

      return updated;
    });
  }

  /**
   * Records that the merchant delivered the goods for a plan.
   *
   * This is the trigger the `after_delivery` release policy waits on, and
   * nothing used to fire it: a layaway merchant's 2% reserve was withheld at
   * completion and then held for the life of the database. Stamps both the plan
   * (the customer-facing fact) and every open held-reserve row (the release
   * clock) in one transaction.
   *
   * Idempotent: re-recording delivery on an already-delivered plan returns the
   * plan unchanged rather than moving the release date.
   */
  async markDelivered(
    planId: string,
    opts: { deliveredAt?: Date; reason?: string } = {},
    actor: PlanActor,
    now: Date = new Date(),
  ): Promise<CustomerPlan> {
    const deliveredAt = opts.deliveredAt ?? now;
    return runInTransaction(this.db, async (tx) => {
      const plan = (await tx.select().from(cp).where(eq(cp.id, planId)).for('update').limit(1))[0];
      if (!plan) throw new CustomerPlanNotFoundError(planId);
      if (plan.product_delivered_at) return plan;

      const [updated] = await tx
        .update(cp)
        .set({ product_delivered_at: deliveredAt.toISOString() })
        .where(eq(cp.id, planId))
        .returning();
      if (!updated) throw new Error('customer_plans update returned no row');

      await this.audit.append(tx, {
        entityType: 'customer_plan',
        entityId: planId,
        eventType: 'customer_plan.delivered',
        actorId: actor.actorId,
        actorType: actor.actorType,
        reason: opts.reason,
        metadata: { delivered_at: deliveredAt.toISOString() },
      });

      await this.reserveRelease?.markDelivered(planId, deliveredAt, tx);

      return updated;
    });
  }

  /**
   * Marks an installment paid and applies the plan-level effect (reduce
   * outstanding, complete when cleared) within the caller's transaction.
   * Shared by the manual-override and the charge-success paths.
   */
  private async finalisePaidInstallment(
    tx: TransactionalTx,
    installment: InstallmentScheduleRow,
    from: ScheduleStatus,
    eventType: string,
    actor: PlanActor,
    opts: { nowIso: string; providerReference: string; reason?: string; cashRef?: string },
  ): Promise<ManualPaymentResult> {
    const amountDue = installment.amount_due_pesewas;
    const settled = amountDue + installment.late_fee_pesewas;
    const [updatedSchedule] = await tx
      .update(sched)
      .set({
        status: 'paid',
        amount_paid_pesewas: settled,
        paid_at: opts.nowIso,
        status_changed_at: opts.nowIso,
        provider_reference: opts.providerReference,
        version: installment.version + 1,
      })
      .where(and(eq(sched.id, installment.id), eq(sched.version, installment.version)))
      .returning();
    if (!updatedSchedule) throw new ScheduleConcurrencyError(installment.id);

    const plan = (
      await tx
        .select()
        .from(cp)
        .where(eq(cp.id, installment.customer_plan_id))
        .for('update')
        .limit(1)
    )[0];
    if (!plan) throw new CustomerPlanNotFoundError(installment.customer_plan_id);

    const newOutstanding = Math.max(0, plan.outstanding_pesewas - amountDue);
    const completed = newOutstanding === 0 && plan.status === 'active';
    const [updatedPlan] = await tx
      .update(cp)
      .set({
        outstanding_pesewas: newOutstanding,
        ...(completed ? { status: 'completed', completed_at: opts.nowIso } : {}),
      })
      .where(eq(cp.id, plan.id))
      .returning();

    await this.audit.append(tx, {
      entityType: 'installment_schedule',
      entityId: installment.id,
      eventType,
      fromState: from,
      toState: 'paid',
      actorId: actor.actorId,
      actorType: actor.actorType,
      reason: opts.reason,
      metadata: { amount_pesewas: settled, provider_reference: opts.providerReference },
    });
    if (completed) {
      await this.audit.append(tx, {
        entityType: 'customer_plan',
        entityId: plan.id,
        eventType: 'customer_plan.completed',
        fromState: 'active',
        toState: 'completed',
        actorId: actor.actorId,
        actorType: actor.actorType,
      });
    }

    // Book the cash BEFORE any accrual. Placement matters twice over: it must
    // be after the optimistic-lock check above, so a lost version race never
    // leaves a ledger row for a payment that did not apply; and before the
    // accrual, so the waterfall sees the pre-accrual receivable balance and
    // floats money the merchant has not yet been credited for.
    await this.cashLedger?.collect(
      {
        scheduleId: installment.id,
        customerPlanId: plan.id,
        amountDuePesewas: amountDue,
        lateFeePesewas: installment.late_fee_pesewas,
        cashRef: opts.cashRef ?? PROVIDER_CASH_REF,
      },
      tx,
    );

    // Payout accruals — MODEL_CONFIG decides whether each trigger books anything;
    // the recorder returns null on unmapped triggers, so it's safe to attempt
    // both. Stays in the caller's tx so the accrual lives or dies with the row.
    if (this.payoutRecorder) {
      const base = {
        customerPlanId: plan.id,
        merchantId: plan.merchant_id,
        orderAmountPesewas: plan.order_amount_pesewas,
        model: plan.business_model as BusinessModel,
        // The merchant's negotiated terms, snapshotted onto the plan at
        // activation. Until now these were written and never read, so every
        // accrual silently used the model default instead.
        mdrBps: plan.mdr_bps,
        reserveBps: plan.reserve_bps,
      };
      const heldAt = new Date(opts.nowIso);
      // Hybrid plans accrue 40% when the down-payment row (sequence 1) settles.
      if (installment.sequence_number === 1) {
        await this.accrueAndTrack(tx, { ...base, trigger: 'down_payment_received' }, heldAt);
        // The accrual just recognised new debt — apply cash already held to it.
        await this.cashLedger?.sweepFloatToReceivable(plan.id, 'down_payment_received', tx);
      }
      // Layaway 100% / hybrid 60% accrue at completion.
      if (completed) {
        await this.accrueAndTrack(tx, { ...base, trigger: 'plan_completed' }, heldAt);
        await this.cashLedger?.sweepFloatToReceivable(plan.id, 'plan_completed', tx);
        // Both buffer-policy models start their release clock at completion.
        await this.reserveRelease?.markPlanCompleted(plan.id, heldAt, tx);
      }
    }

    // Whatever float survives a completed plan is interest and fees — the
    // platform's finance income. Collections total order + interest + fees while
    // accruals only ever debit the order amount, so without this the difference
    // would sit in float forever on an append-only table.
    if (completed) {
      await this.cashLedger?.recogniseFinanceIncome(plan.id, tx);
    }

    return { schedule: updatedSchedule, plan: updatedPlan! };
  }

  async get(id: string): Promise<CustomerPlan> {
    const row = (await this.db.select().from(cp).where(eq(cp.id, id)).limit(1))[0];
    if (!row) throw new CustomerPlanNotFoundError(id);
    return row;
  }

  async listForCustomer(customerId: string): Promise<CustomerPlan[]> {
    return this.db
      .select()
      .from(cp)
      .where(eq(cp.customer_id, customerId))
      .orderBy(desc(cp.created_at));
  }

  /** Plans (orders) for a merchant, newest first; optional status filter. */
  async listByMerchant(
    merchantId: string,
    opts: { status?: string; limit?: number; offset?: number } = {},
  ): Promise<CustomerPlan[]> {
    const limit = Math.min(opts.limit ?? 50, 200);
    const offset = Math.max(0, opts.offset ?? 0);
    const filters = [eq(cp.merchant_id, merchantId)];
    if (opts.status) filters.push(eq(cp.status, opts.status));
    const where = filters.length === 1 ? filters[0] : and(...filters);
    return this.db
      .select()
      .from(cp)
      .where(where)
      .orderBy(desc(cp.created_at))
      .limit(limit)
      .offset(offset);
  }

  /** The installment rows for a plan, ordered by sequence. */
  async getSchedule(planId: string): Promise<InstallmentScheduleRow[]> {
    return this.db
      .select()
      .from(sched)
      .where(eq(sched.customer_plan_id, planId))
      .orderBy(sched.sequence_number);
  }

  /**
   * Installments ripe for a first auto-debit attempt: `pending`/`due` and on or
   * past their due date as of `asOf`. Excludes `retry_scheduled` (owned by the
   * retry queue) and `processing`/terminal rows, so the debit sweep and the
   * retry worker never contend for the same installment. Oldest first.
   */
  async listDueForAutoDebit(
    asOf: Date = new Date(),
    limit = 500,
  ): Promise<InstallmentScheduleRow[]> {
    const dueDate = asOf.toISOString().slice(0, 10);
    const rows = await this.db
      .select({ row: sched })
      .from(sched)
      .innerJoin(cp, eq(cp.id, sched.customer_plan_id))
      .where(
        and(
          inArray(sched.status, ['pending', 'due']),
          lte(sched.due_date, dueDate),
          // The customer can turn automatic collection off (the Installments
          // screen offers the switch). Switching it off stops us reaching for
          // their money unasked; it does not waive the instalment, which is why
          // late-fee accrual and the reminder sweep both ignore this flag.
          eq(cp.autopay_enabled, true),
        ),
      )
      .orderBy(sched.due_date)
      .limit(limit);
    return rows.map((r) => r.row);
  }

  /**
   * Turns automatic Mobile Money collection on or off for one of a customer's
   * own plans. Scoped by customer id in the WHERE clause, so another customer's
   * plan is indistinguishable from a missing one.
   */
  async setAutopay(
    planId: string,
    customerId: string,
    enabled: boolean,
    actor: PlanActor,
  ): Promise<CustomerPlan> {
    return runInTransaction(this.db, async (tx) => {
      const rows = await tx
        .update(cp)
        .set({ autopay_enabled: enabled })
        .where(and(eq(cp.id, planId), eq(cp.customer_id, customerId)))
        .returning();
      const plan = rows[0];
      if (!plan) throw new CustomerPlanNotFoundError(planId);

      await this.audit.append(tx, {
        entityType: 'customer_plan',
        entityId: planId,
        eventType: enabled ? 'plan.autopay_enabled' : 'plan.autopay_disabled',
        actorId: actor.actorId,
        actorType: actor.actorType,
      });

      return plan;
    });
  }

  /**
   * Pending/due installments whose due date is exactly `dueDate` (YYYY-MM-DD) —
   * the set the pre-debit reminder sweep texts "your debit is tomorrow".
   */
  async listDueOn(dueDate: string, limit = 1_000): Promise<InstallmentScheduleRow[]> {
    return this.db
      .select()
      .from(sched)
      .where(and(inArray(sched.status, ['pending', 'due']), eq(sched.due_date, dueDate)))
      .orderBy(sched.customer_plan_id)
      .limit(limit);
  }

  /** Assembles a customer-facing statement (plan summary + installment lines). */
  async getStatement(planId: string, now: Date = new Date()): Promise<Statement> {
    const plan = await this.get(planId);
    const schedule = await this.getSchedule(planId);
    const { customerName, merchantName } = await this.loadParties(plan);
    return buildStatement({ plan, schedule, customerName, merchantName, now });
  }

  /** Builds a payment receipt for a paid installment. */
  async getReceipt(scheduleId: string, now: Date = new Date()): Promise<Receipt> {
    const installment = await this.getInstallment(scheduleId);
    if (installment.status !== 'paid') {
      throw new ReceiptNotAvailableError(scheduleId, installment.status);
    }
    const plan = await this.get(installment.customer_plan_id);
    const { customerName, merchantName } = await this.loadParties(plan);
    const scheduleLength = (await this.getSchedule(plan.id)).length;
    return buildReceipt({ plan, installment, customerName, merchantName, scheduleLength, now });
  }

  /** Resolves the customer + merchant display names for a plan. */
  private async loadParties(
    plan: CustomerPlan,
  ): Promise<{ customerName: string; merchantName: string | null }> {
    const cust = (
      await this.db
        .select({ first: customers.first_name, last: customers.last_name })
        .from(customers)
        .where(eq(customers.id, plan.customer_id))
        .limit(1)
    )[0];
    const merch = (
      await this.db
        .select({ name: merchants.business_name })
        .from(merchants)
        .where(eq(merchants.id, plan.merchant_id))
        .limit(1)
    )[0];
    return {
      customerName: cust ? `${cust.first} ${cust.last}` : 'Unknown',
      merchantName: merch?.name ?? null,
    };
  }
}

/** `YYYY-MM-DD` plus whole days, in UTC — a due date has no time of day. */
function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
