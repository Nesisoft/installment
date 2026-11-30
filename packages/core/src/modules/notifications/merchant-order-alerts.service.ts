import type { PushOutcome } from './push-notifier.service';
import type { SendNotificationInput, NotificationResult } from './notification.service';

/** What `OrdersService` hands over about a paid order. */
export interface MerchantOrderAlert {
  merchantId: string;
  orderId: string;
  orderNumber: string;
  itemSummary: string;
  totalGhs: string;
}

/** The slices of the push notifier, the SMS notifier and the merchants this needs. */
export interface MerchantOrderAlertsDeps {
  push: { notifyMerchantOfOrder(alert: MerchantOrderAlert): Promise<PushOutcome> };
  sms: { send(input: SendNotificationInput): Promise<NotificationResult> };
  merchants: { get(merchantId: string): Promise<{ phone: string | null }> };
}

export interface MerchantOrderAlertOutcome {
  push: PushOutcome;
  /** What happened to the SMS: not needed because a handset took the push, or the send's status. */
  sms: 'not_needed' | 'no_phone' | NotificationResult['status'];
}

/** Longest item summary an SMS carries, so the whole message stays one SMS. */
const ITEMS_MAX = 40;

/**
 * Tells a seller a paid order is waiting: by push, and by SMS when no handset
 * took the push.
 *
 * Push alone reached only sellers with the app installed and signed in. A seller
 * working from the website has no handset registered — the browser cannot hold
 * an Expo push token — and so heard nothing about a new order until they
 * happened to look. An order nobody confirms is a buyer left waiting.
 *
 * SMS only as the fallback, never alongside: a seller with the app gets the
 * push and no text, so the aggregator is paid only where it is the one channel
 * that works. "Took the push" means a provider accepted it for at least one
 * handset; no handsets, or every one refused, falls back.
 *
 * Never throws, like both notifiers it composes: the order is already paid for,
 * and a provider being down must not turn that into an error the buyer sees.
 */
export class MerchantOrderAlerts {
  constructor(private readonly deps: MerchantOrderAlertsDeps) {}

  async notifyMerchantOfOrder(alert: MerchantOrderAlert): Promise<MerchantOrderAlertOutcome> {
    const push = await this.deps.push.notifyMerchantOfOrder(alert);
    if (push.sent > 0) return { push, sms: 'not_needed' };

    const merchant = await this.deps.merchants.get(alert.merchantId).catch(() => null);
    if (!merchant?.phone) return { push, sms: 'no_phone' };

    try {
      const result = await this.deps.sms.send({
        recipientType: 'merchant',
        recipientId: alert.merchantId,
        templateId: 'merchant_order_placed',
        variables: {
          order: alert.orderNumber,
          items: shorten(alert.itemSummary, ITEMS_MAX),
          total: alert.totalGhs,
        },
        toAddress: merchant.phone,
      });
      return { push, sms: result.status };
    } catch {
      return { push, sms: 'failed' };
    }
  }
}

/**
 * Cut to `max` characters with a plain "..." — not "…", which is outside the
 * GSM-7 alphabet: one such character re-encodes the whole SMS as UCS-2, where a
 * segment holds 70 characters instead of 160, and the alert bills as two or
 * three messages.
 */
function shorten(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 3).trimEnd()}...`;
}
