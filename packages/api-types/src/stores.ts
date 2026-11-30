import { z } from './zod';

// Mirrors packages/commerce/src/modules/stores/dto.ts for client-side validation.
// Browser-safe copy: this package never imports the backend packages.

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const slug = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(SLUG_RE, 'must be lowercase kebab-case (a-z, 0-9, hyphen-separated)');

/**
 * Ghana's sixteen administrative regions.
 *
 * A closed list because `delivery_zones.region` is matched against this same
 * vocabulary when a shipping quote is priced. Mirrors `GHANA_REGIONS` in
 * packages/core/src/shared/validators/ghana.ts — `api-types-mirror.spec.ts`
 * fails if the two drift.
 */
export const GHANA_REGIONS = [
  'Ahafo',
  'Ashanti',
  'Bono',
  'Bono East',
  'Central',
  'Eastern',
  'Greater Accra',
  'North East',
  'Northern',
  'Oti',
  'Savannah',
  'Upper East',
  'Upper West',
  'Volta',
  'Western',
  'Western North',
] as const;
export type GhanaRegion = (typeof GHANA_REGIONS)[number];

export const createStoreSchema = z.object({
  merchant_id: z.guid(),
  slug,
  display_name: z.string().trim().min(1).max(200),
  about: z.string().trim().max(5000).optional(),
  logo_key: z.string().trim().min(1).max(500).optional(),
  banner_key: z.string().trim().min(1).max(500).optional(),
  support_email: z.string().email().optional(),
  support_phone: z.string().trim().min(7).max(20).optional(),
  /** Where the shop trades. `null` clears it; `undefined` leaves it alone. */
  city: z.string().trim().min(1).max(120).nullable().optional(),
  region: z.enum(GHANA_REGIONS).nullable().optional(),
  /** What the shop mainly sells, as a slug from `GET /storefront/categories`. */
  primary_category_slug: z.string().trim().min(1).max(120).optional(),
  policies: z.record(z.string(), z.unknown()).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});
export type CreateStoreInput = z.infer<typeof createStoreSchema>;

export const updateStoreSchema = createStoreSchema.omit({ merchant_id: true }).partial();
export type UpdateStoreInput = z.infer<typeof updateStoreSchema>;

/**
 * What a merchant may change about their own shopfront.
 *
 * Not `slug`: it is the storefront's public URL, so a merchant renaming it
 * silently breaks every link anyone has shared, every QR code on a flyer and
 * every search result — a platform decision with an admin behind it, not a
 * settings field. Not `status` either; going live is a transition with its own
 * route and its own audit trail.
 */
export const updateMyStoreSchema = updateStoreSchema.omit({ slug: true });
export type UpdateMyStoreInput = z.infer<typeof updateMyStoreSchema>;

export const transitionStoreSchema = z.object({
  event: z.enum(['activate', 'suspend', 'unsuspend']),
  reason: z.string().trim().min(1).max(500).optional(),
});
export type TransitionStoreInput = z.infer<typeof transitionStoreSchema>;

export interface ListStoresParams {
  status?: string;
  /** Narrow to one merchant's shopfront — what the admin review screen asks for. */
  merchant_id?: string;
  limit?: number;
  offset?: number;
}
