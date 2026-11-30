import { describe, expect, it } from 'vitest';
import { buildOrderReceipt, renderOrderReceiptHtml, type OrderReceiptInput } from './order-receipt';

const input: OrderReceiptInput = {
  order: {
    order_number: 'EJ-1042',
    payment_reference: 'ps_ref_123',
    subtotal_pesewas: 24_000,
    shipping_pesewas: 1_500,
    discount_pesewas: 0,
    total_pesewas: 25_500,
  },
  items: [
    {
      title: 'Ankara Wrap Dress',
      quantity: 2,
      unit_price_pesewas: 9_000,
      line_total_pesewas: 18_000,
    },
    { title: 'Head wrap', quantity: 1, unit_price_pesewas: 6_000, line_total_pesewas: 6_000 },
  ],
  customerName: 'Ama Mensah',
  sellerName: 'Auntie Akos Kente',
  paidAt: '2026-11-20T09:30:00.000Z',
  now: new Date('2026-11-21T10:00:00.000Z'),
};

describe('buildOrderReceipt', () => {
  it('carries the payment reference, the lines and the totals in GHS', () => {
    const r = buildOrderReceipt(input);
    expect(r).toMatchObject({
      receiptNumber: 'ps_ref_123',
      orderNumber: 'EJ-1042',
      paidAt: '2026-11-20',
      subtotal: 'GHS 240.00',
      delivery: 'GHS 15.00',
      discount: null,
      total: 'GHS 255.00',
    });
    expect(r.lines).toEqual([
      { title: 'Ankara Wrap Dress', quantity: 2, unitPrice: 'GHS 90.00', total: 'GHS 180.00' },
      { title: 'Head wrap', quantity: 1, unitPrice: 'GHS 60.00', total: 'GHS 60.00' },
    ]);
  });

  it('falls back to the order number, says free delivery, and shows a discount', () => {
    const r = buildOrderReceipt({
      ...input,
      order: {
        ...input.order,
        payment_reference: null,
        shipping_pesewas: 0,
        discount_pesewas: 1_000,
      },
    });
    expect(r.receiptNumber).toBe('EJ-1042');
    expect(r.delivery).toBe('Free');
    expect(r.discount).toBe('− GHS 10.00');
  });
});

describe('renderOrderReceiptHtml', () => {
  it('produces a page with every line and the total paid, escaping shop-supplied text', () => {
    const html = renderOrderReceiptHtml(
      buildOrderReceipt({
        ...input,
        sellerName: 'Akos & <b>Sons</b>',
        items: [{ ...input.items[0]!, title: 'Dress "special"' }],
      }),
    );
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain('Ejua receipt');
    expect(html).toContain('Total paid');
    expect(html).toContain('GHS 255.00');
    expect(html).toContain('Akos &amp; &lt;b&gt;Sons&lt;/b&gt;');
    expect(html).toContain('Dress &quot;special&quot;');
    expect(html).not.toContain('<b>Sons</b>');
    expect(html).not.toContain('<script');
  });
});
