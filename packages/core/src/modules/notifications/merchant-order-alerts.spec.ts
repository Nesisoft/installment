import { describe, expect, it, vi } from 'vitest';
import { MerchantOrderAlerts, type MerchantOrderAlert } from './merchant-order-alerts.service';
import { renderNotification } from './notification-templates';
import type { SendNotificationInput } from './notification.service';

const alert: MerchantOrderAlert = {
  merchantId: 'm-1',
  orderId: 'o-1',
  orderNumber: 'EJ-1042',
  itemSummary: 'Ankara Wrap Dress and 2 more items',
  totalGhs: 'GHS 240.00',
};

function setup(opts: { sent: number; noDevices?: boolean; phone?: string | null }) {
  const push = {
    notifyMerchantOfOrder: vi.fn(async () => ({
      sent: opts.sent,
      failed: opts.noDevices || opts.sent > 0 ? 0 : 1,
      deactivated: 0,
      noDevices: opts.noDevices ?? false,
    })),
  };
  const sms = {
    send: vi.fn(async (_input: SendNotificationInput) => ({
      status: 'queued' as const,
      notification: {} as never,
    })),
  };
  const merchants = {
    get: vi.fn(async () => ({ phone: opts.phone === undefined ? '+233244555555' : opts.phone })),
  };
  return { alerts: new MerchantOrderAlerts({ push, sms, merchants }), push, sms, merchants };
}

describe('MerchantOrderAlerts', () => {
  it('pushes, and sends no SMS when a handset took the push', async () => {
    const { alerts, sms } = setup({ sent: 1 });
    const outcome = await alerts.notifyMerchantOfOrder(alert);
    expect(outcome.sms).toBe('not_needed');
    expect(sms.send).not.toHaveBeenCalled();
  });

  it('texts the shop phone when the seller has no handset (a seller on the website)', async () => {
    const { alerts, sms } = setup({ sent: 0, noDevices: true });
    const outcome = await alerts.notifyMerchantOfOrder(alert);
    expect(outcome.sms).toBe('queued');
    expect(sms.send).toHaveBeenCalledWith({
      recipientType: 'merchant',
      recipientId: 'm-1',
      templateId: 'merchant_order_placed',
      variables: {
        order: 'EJ-1042',
        items: 'Ankara Wrap Dress and 2 more items',
        total: 'GHS 240.00',
      },
      toAddress: '+233244555555',
    });
  });

  it('texts too when every handset refused the push', async () => {
    const { alerts, sms } = setup({ sent: 0 });
    await alerts.notifyMerchantOfOrder(alert);
    expect(sms.send).toHaveBeenCalledOnce();
  });

  it('does nothing more for a shop with no phone on file', async () => {
    const { alerts, sms } = setup({ sent: 0, noDevices: true, phone: null });
    expect((await alerts.notifyMerchantOfOrder(alert)).sms).toBe('no_phone');
    expect(sms.send).not.toHaveBeenCalled();
  });

  it('never throws, whatever the SMS side does', async () => {
    const { alerts, sms, merchants } = setup({ sent: 0, noDevices: true });
    sms.send.mockRejectedValueOnce(new Error('aggregator down'));
    expect((await alerts.notifyMerchantOfOrder(alert)).sms).toBe('failed');
    merchants.get.mockRejectedValueOnce(new Error('db blip'));
    expect((await alerts.notifyMerchantOfOrder(alert)).sms).toBe('no_phone');
  });

  it('shortens a long item summary so the message stays one SMS', async () => {
    const { alerts, sms } = setup({ sent: 0, noDevices: true });
    await alerts.notifyMerchantOfOrder({
      ...alert,
      itemSummary: 'Hand-woven Bonwire Kente Cloth, full piece, gold and green, and 4 more items',
    });
    const vars = sms.send.mock.calls[0]![0].variables;
    expect(vars.items!.length).toBeLessThanOrEqual(40);
    // ASCII, so the message stays in the GSM-7 alphabet and bills as one SMS.
    expect(vars.items!.endsWith('...')).toBe(true);
    expect(/^[\x20-\x7e]*$/.test(vars.items!)).toBe(true);
    const text = renderNotification('merchant_order_placed', vars);
    expect(text.length).toBeLessThanOrEqual(160);
    expect(text).toMatch(/^New order EJ-1042: .+, GHS 240\.00\. Open Ejua Sell to confirm it\./);
  });
});
