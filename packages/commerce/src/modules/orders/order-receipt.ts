import { Money } from '@installment/core';

/** A receipt for an order paid in full, as the shopper prints or saves it. */
export interface OrderReceipt {
  /** The payment's own reference (Paystack's), or the order number when there is none. */
  receiptNumber: string;
  orderNumber: string;
  issuedAt: string;
  customerName: string;
  sellerName: string;
  /** `YYYY-MM-DD`, from the order's paid event. */
  paidAt: string | null;
  lines: { title: string; quantity: number; unitPrice: string; total: string }[];
  subtotal: string;
  delivery: string;
  discount: string | null;
  total: string;
}

export interface OrderReceiptInput {
  order: {
    order_number: string;
    payment_reference: string | null;
    subtotal_pesewas: number;
    shipping_pesewas: number;
    discount_pesewas: number;
    total_pesewas: number;
  };
  items: {
    title: string;
    quantity: number;
    unit_price_pesewas: number;
    line_total_pesewas: number;
  }[];
  customerName: string;
  sellerName: string;
  paidAt: string | null;
  now?: Date;
}

const ghs = (pesewas: number): string => Money.fromPesewas(pesewas).format();

/**
 * The receipt for an order paid in full, built from the order as stored.
 *
 * Paystack emails a receipt for every charge, but to the address on file — and
 * a shopper who signed up with a phone number has only a stand-in address that
 * accepts no mail, so for them this is the only receipt there is.
 */
export function buildOrderReceipt(input: OrderReceiptInput): OrderReceipt {
  const { order } = input;
  return {
    receiptNumber: order.payment_reference ?? order.order_number,
    orderNumber: order.order_number,
    issuedAt: (input.now ?? new Date()).toISOString(),
    customerName: input.customerName,
    sellerName: input.sellerName,
    paidAt: input.paidAt ? input.paidAt.slice(0, 10) : null,
    lines: input.items.map((i) => ({
      title: i.title,
      quantity: i.quantity,
      unitPrice: ghs(i.unit_price_pesewas),
      total: ghs(i.line_total_pesewas),
    })),
    subtotal: ghs(order.subtotal_pesewas),
    delivery: order.shipping_pesewas > 0 ? ghs(order.shipping_pesewas) : 'Free',
    discount: order.discount_pesewas > 0 ? `− ${ghs(order.discount_pesewas)}` : null,
    total: ghs(order.total_pesewas),
  };
}

function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** A print-ready HTML receipt, styled like the instalment receipt beside it. */
export function renderOrderReceiptHtml(r: OrderReceipt): string {
  const head = [
    ['Receipt no.', r.receiptNumber],
    ['Order', r.orderNumber],
    ['Customer', r.customerName],
    ['Seller', r.sellerName],
    ['Paid on', r.paidAt ?? '—'],
  ]
    .map(([k, v]) => `<tr><th>${esc(k!)}</th><td>${esc(v!)}</td></tr>`)
    .join('');
  const lines = r.lines
    .map(
      (l) =>
        `<tr><td>${esc(l.title)}</td><td class="n">${l.quantity}</td><td class="n">${esc(l.unitPrice)}</td><td class="n">${esc(l.total)}</td></tr>`,
    )
    .join('');
  const totals = [
    ['Subtotal', r.subtotal],
    ['Delivery', r.delivery],
    ...(r.discount ? [['Discount', r.discount]] : []),
    ['Total paid', r.total],
  ]
    .map(
      ([k, v], i, all) =>
        `<tr${i === all.length - 1 ? ' class="total"' : ''}><td colspan="3">${esc(k!)}</td><td class="n">${esc(v!)}</td></tr>`,
    )
    .join('');

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Ejua receipt ${esc(r.orderNumber)}</title>
<style>
  body { font-family: system-ui, sans-serif; color: #1a1a1a; margin: 2rem; max-width: 560px; }
  h1 { font-size: 1.25rem; }
  .meta { color: #555; margin-bottom: 1rem; }
  table { border-collapse: collapse; width: 100%; margin-bottom: 1rem; }
  th, td { border: 1px solid #ddd; padding: 6px 10px; text-align: left; font-size: 0.9rem; }
  th { background: #f5f5f5; width: 40%; }
  thead th { width: auto; }
  .n { text-align: right; white-space: nowrap; }
  .total td { font-weight: 600; }
  .paid { color: #137333; font-weight: 600; }
</style></head><body>
<h1>Ejua receipt <span class="paid">✓ PAID</span></h1>
<div class="meta">Issued ${esc(r.issuedAt)}</div>
<table><tbody>${head}</tbody></table>
<table><thead><tr><th>Item</th><th class="n">Qty</th><th class="n">Price</th><th class="n">Amount</th></tr></thead>
<tbody>${lines}${totals}</tbody></table>
</body></html>`;
}
