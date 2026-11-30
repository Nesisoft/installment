import type { SupportInfo } from '@installment/api-types';

/** One way to reach Ejua, as the Help screen lists it. */
export interface ContactOption {
  kind: 'whatsapp' | 'phone' | 'email';
  label: string;
  /** What the row shows: the number as a Ghanaian writes it, or the address. */
  detail: string;
  /** What opening it does. */
  url: string;
}

/** "+233244123456" as a Ghanaian reads it: "024 412 3456". */
export function localPhone(e164: string): string {
  const digits = e164.replace(/\D/g, '');
  const national = `0${digits.slice(-9)}`;
  return `${national.slice(0, 3)} ${national.slice(3, 6)} ${national.slice(6)}`;
}

/**
 * The ways to reach Ejua that this deployment has set, WhatsApp first —
 * it is how most Ghanaian shoppers would rather talk to a business, and it
 * costs them data rather than airtime.
 */
export function contactOptions(info: SupportInfo | undefined): ContactOption[] {
  if (!info) return [];
  const options: ContactOption[] = [];
  if (info.whatsapp) {
    options.push({
      kind: 'whatsapp',
      label: 'Chat on WhatsApp',
      detail: localPhone(info.whatsapp),
      url: `https://wa.me/${info.whatsapp.replace(/\D/g, '')}`,
    });
  }
  if (info.phone) {
    options.push({
      kind: 'phone',
      label: 'Call us',
      detail: localPhone(info.phone),
      url: `tel:${info.phone}`,
    });
  }
  if (info.email) {
    options.push({
      kind: 'email',
      label: 'Email us',
      detail: info.email,
      url: `mailto:${info.email}`,
    });
  }
  return options;
}
