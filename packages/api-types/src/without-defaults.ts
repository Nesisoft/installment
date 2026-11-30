import { z } from './zod';

/** An object shape with each field's top-level `.default()` removed. */
export type WithoutDefaults<T extends z.ZodRawShape> = {
  [K in keyof T]: T[K] extends z.ZodDefault<infer Inner extends z.ZodType> ? Inner : T[K];
};

/**
 * The same object schema without its fields' `.default()`s — the base for an
 * update schema: `withoutDefaults(createX).partial()`.
 *
 * Zod 4 applies a default inside an optional field (Zod 3 did not), so
 * `createX.partial()` alone fills every field the caller left out with its
 * create-time default: a rename would quietly reset a merchant's MDR, reserve
 * and business model. Without the defaults, a field left out stays out, and
 * the update leaves it alone.
 */
export function withoutDefaults<T extends z.ZodRawShape>(
  schema: z.ZodObject<T>,
): z.ZodObject<WithoutDefaults<T>> {
  const shape: Record<string, z.ZodType> = {};
  for (const [key, field] of Object.entries(schema.shape)) {
    shape[key] =
      field instanceof z.ZodDefault ? (field.unwrap() as z.ZodType) : (field as z.ZodType);
  }
  return schema.extend(shape) as unknown as z.ZodObject<WithoutDefaults<T>>;
}
