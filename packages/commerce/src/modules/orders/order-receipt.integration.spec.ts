import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { createTestDb, schema } from '@installment/db';
import {
  ApplicationsService,
  AuditLogger,
  CustomerPlansService,
  LedgerService,
  MerchantsService,
  PlanTemplatesService,
  SYSTEM_ACTORS,
  approveRequiredMerchantKyc,
} from '@installment/core';
import { StoresService } from '../stores/stores.service';
import { ProductsService } from '../catalog/products.service';
import { InventoryService } from '../catalog/inventory.service';
import { CartService } from './cart.service';
import { OrdersService } from './orders.service';
import { OrderNotFoundError, OrderReceiptNotAvailableError } from './errors';
import { renderOrderReceiptHtml } from './order-receipt';

const RUN_DB = Boolean(process.env.DATABASE_URL);

/**
 * The receipt for an order paid in full, against real rows: the order as
 * checked out and paid through `OrdersService`, its seller's shop name, the
 * customer's name and the paid event's time.
 */
describe.skipIf(!RUN_DB)('order receipts (integration)', () => {
  const { db, pool } = createTestDb();
  const audit = new AuditLogger();
  const merchants = new MerchantsService(db, audit);
  const stores = new StoresService(db, audit);
  const products = new ProductsService(db, audit);
  const inventory = new InventoryService(db);
  const applications = new ApplicationsService(db, audit);
  const plans = new CustomerPlansService(db, audit);
  const templates = new PlanTemplatesService(db, audit);
  const cart = new CartService(db);
  const orders = new OrdersService(
    db,
    inventory,
    applications,
    plans,
    new LedgerService(db),
    audit,
  );
  const ACTOR = { actorId: SYSTEM_ACTORS.SYSTEM, actorType: 'system' as const };

  afterAll(async () => {
    await pool.end();
  });

  async function customer(first = 'Ama', last = 'Mensah'): Promise<string> {
    const id = randomUUID();
    const [row] = await db
      .insert(schema.customers)
      .values({
        first_name: first,
        last_name: last,
        email: `receipt+${id}@example.gh`,
        phone: `+233${id.replace(/\D/g, '').slice(0, 9).padEnd(9, '0')}`,
      })
      .returning({ id: schema.customers.id });
    return row!.id;
  }

  async function shopVariant(price: number, title: string) {
    const id = randomUUID();
    const merchant = await merchants.create(
      {
        business_name: `Receipt Shop ${id}`,
        legal_name: `Receipt Shop Ltd ${id}`,
        email: `shop+${id}@example.gh`,
        phone: '+233244555556',
      },
      ACTOR,
    );
    const store = await stores.create(
      {
        merchant_id: merchant.id,
        slug: `rcpt-${id.slice(0, 8)}`,
        display_name: 'Auntie Akos Kente',
      },
      ACTOR,
    );
    await approveRequiredMerchantKyc(db, merchant.id, ACTOR);
    await merchants.transition(merchant.id, { event: 'activate' }, ACTOR);
    await stores.transition(store.id, { event: 'activate' }, ACTOR);
    const product = await products.create(
      {
        store_id: store.id,
        title,
        base_price_pesewas: price,
        status: 'active',
        variants: [
          { sku: `SKU-${randomUUID().slice(0, 8)}`, price_pesewas: null, quantity_available: 100 },
        ],
      },
      ACTOR,
    );
    return product.variants[0]!.id;
  }

  it('gives a paid-in-full order a receipt with its lines, total and payment reference', async () => {
    const customerId = await customer();
    const v = await shopVariant(9_000, 'Ankara Wrap Dress');
    await cart.addItem(customerId, { variant_id: v, quantity: 2 });
    const [order] = await orders.checkout(customerId, { payment_type: 'full' }, ACTOR);
    await orders.confirmPayment(
      order!.id,
      { provider_reference: `ps_rcpt_${randomUUID()}` },
      ACTOR,
    );

    const r = await orders.receipt(customerId, order!.id);

    const paid = await orders.get(customerId, order!.id);
    expect(r.receiptNumber).toBe(paid.payment_reference);
    expect(r.orderNumber).toBe(paid.order_number);
    expect(r.customerName).toBe('Ama Mensah');
    expect(r.sellerName).toBe('Auntie Akos Kente');
    expect(r.paidAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(r.lines).toEqual([
      { title: 'Ankara Wrap Dress', quantity: 2, unitPrice: 'GHS 90.00', total: 'GHS 180.00' },
    ]);
    expect(r.subtotal).toBe('GHS 180.00');
    expect(r.total).toMatch(/^GHS /);
    expect(renderOrderReceiptHtml(r)).toContain(paid.order_number);
  });

  it('has no receipt before the order is paid', async () => {
    const customerId = await customer();
    const v = await shopVariant(5_000, 'Kente Stole');
    await cart.addItem(customerId, { variant_id: v, quantity: 1 });
    const [order] = await orders.checkout(customerId, { payment_type: 'full' }, ACTOR);
    await expect(orders.receipt(customerId, order!.id)).rejects.toBeInstanceOf(
      OrderReceiptNotAvailableError,
    );
  });

  it('is not another customer’s to read', async () => {
    const customerId = await customer();
    const v = await shopVariant(5_000, 'Kente Stole');
    await cart.addItem(customerId, { variant_id: v, quantity: 1 });
    const [order] = await orders.checkout(customerId, { payment_type: 'full' }, ACTOR);
    await orders.confirmPayment(
      order!.id,
      { provider_reference: `ps_rcpt_${randomUUID()}` },
      ACTOR,
    );

    const stranger = await customer('Kofi', 'Boateng');
    await expect(orders.receipt(stranger, order!.id)).rejects.toBeInstanceOf(OrderNotFoundError);
  });

  it('sends an instalment order to its per-payment receipts', async () => {
    const customerId = await customer();
    const v = await shopVariant(40_000, 'Gas Cooker');
    const template = (
      await templates.create(
        {
          name: `BNPL ${randomUUID()}`,
          business_model: 'bnpl',
          number_of_installments: 4,
          installment_frequency_days: 7,
          min_amount_pesewas: 1_000,
          max_amount_pesewas: 10_000_000,
        },
        ACTOR,
      )
    ).id;
    await cart.addItem(customerId, { variant_id: v, quantity: 1 });
    const [order] = await orders.checkout(
      customerId,
      { payment_type: 'installment', plan_template_id: template },
      ACTOR,
    );
    await expect(orders.receipt(customerId, order!.id)).rejects.toThrow(
      /each instalment payment has its own receipt/,
    );
  });
});
