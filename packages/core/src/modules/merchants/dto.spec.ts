import { describe, expect, it } from 'vitest';
import {
  attachPaystackRecipientSchema,
  createMerchantSchema,
  listMerchantsSchema,
  transitionMerchantSchema,
  updateMerchantSchema,
} from './dto';

const valid = {
  business_name: 'Ejua Mart',
  legal_name: 'Ejua Ghana Limited',
  email: 'ops@ejua.gh',
  phone: '+233244123456',
};

describe('createMerchantSchema', () => {
  it('accepts a minimal merchant and fills defaults', () => {
    const parsed = createMerchantSchema.parse(valid);
    expect(parsed).toMatchObject({
      ...valid,
      default_business_model: 'bnpl',
      default_mdr_bps: 400,
      default_reserve_bps: 500,
    });
  });

  it('clamps and validates basis-points fields', () => {
    expect(createMerchantSchema.safeParse({ ...valid, default_mdr_bps: -1 }).success).toBe(false);
    expect(createMerchantSchema.safeParse({ ...valid, default_mdr_bps: 2001 }).success).toBe(false);
    expect(createMerchantSchema.safeParse({ ...valid, default_reserve_bps: 5001 }).success).toBe(
      false,
    );
  });

  it('rejects invalid business model and bad email', () => {
    expect(
      createMerchantSchema.safeParse({ ...valid, default_business_model: 'crypto' }).success,
    ).toBe(false);
    expect(createMerchantSchema.safeParse({ ...valid, email: 'not-an-email' }).success).toBe(false);
  });
});

describe('negotiated rates', () => {
  // These, not `default_*`, are what activation freezes onto a plan. Zod strips
  // unknown keys, so before they were declared here an admin sending one got a
  // 200 and a merchant charged the model rate regardless.
  it('accepts a negotiated rate, and leaves it absent when none is sent', () => {
    const parsed = createMerchantSchema.parse({ ...valid, mdr_bps_override: 250 });
    expect(parsed.mdr_bps_override).toBe(250);
    expect(createMerchantSchema.parse(valid).mdr_bps_override).toBeUndefined();
  });

  it('accepts null, which is how a deal ends', () => {
    expect(updateMerchantSchema.parse({ mdr_bps_override: null })).toEqual({
      mdr_bps_override: null,
    });
    expect(updateMerchantSchema.parse({ reserve_bps_override: null })).toEqual({
      reserve_bps_override: null,
    });
  });

  it('accepts 0%, which is a rate and not the absence of one', () => {
    expect(createMerchantSchema.parse({ ...valid, mdr_bps_override: 0 }).mdr_bps_override).toBe(0);
  });

  it('holds the same bounds as the column CHECKs', () => {
    for (const [field, max] of [
      ['mdr_bps_override', 2000],
      ['reserve_bps_override', 5000],
    ] as const) {
      expect(createMerchantSchema.safeParse({ ...valid, [field]: max }).success).toBe(true);
      expect(createMerchantSchema.safeParse({ ...valid, [field]: max + 1 }).success).toBe(false);
      expect(createMerchantSchema.safeParse({ ...valid, [field]: -1 }).success).toBe(false);
      expect(createMerchantSchema.safeParse({ ...valid, [field]: 2.5 }).success).toBe(false);
    }
  });
});

describe('updateMerchantSchema', () => {
  it('accepts a partial patch', () => {
    expect(updateMerchantSchema.parse({ business_name: 'Renamed' })).toEqual({
      business_name: 'Renamed',
    });
  });

  it('does not reset terms a patch never mentioned', () => {
    // Zod 4 applies a `.default()` inside an optional field, so `.partial()`
    // alone would write the create-time 400/500/bnpl over a merchant's terms
    // on every rename. withoutDefaults() keeps a field left out, out.
    const patch = updateMerchantSchema.parse({ business_name: 'Renamed' });
    for (const field of [
      'default_business_model',
      'default_mdr_bps',
      'default_reserve_bps',
      'mdr_bps_override',
    ]) {
      expect(patch).not.toHaveProperty(field);
    }
    expect(updateMerchantSchema.parse({})).toEqual({});
    // Creating still fills them in.
    expect(createMerchantSchema.parse(valid)).toMatchObject({
      default_business_model: 'bnpl',
      default_mdr_bps: 400,
      default_reserve_bps: 500,
    });
  });
});

describe('transitionMerchantSchema', () => {
  it('accepts each legal event', () => {
    for (const event of ['activate', 'suspend', 'reactivate', 'offboard'] as const) {
      expect(transitionMerchantSchema.parse({ event })).toEqual({ event });
    }
  });

  it('rejects unknown events', () => {
    expect(transitionMerchantSchema.safeParse({ event: 'archive' }).success).toBe(false);
  });
});

describe('attachPaystackRecipientSchema', () => {
  it('requires a non-empty recipient code', () => {
    expect(attachPaystackRecipientSchema.safeParse({ paystack_recipient_code: '' }).success).toBe(
      false,
    );
    expect(
      attachPaystackRecipientSchema.parse({ paystack_recipient_code: 'RCP_xyz' }),
    ).toMatchObject({ paystack_recipient_code: 'RCP_xyz' });
  });
});

describe('listMerchantsSchema', () => {
  it('defaults limit=50 and offset=0', () => {
    expect(listMerchantsSchema.parse({})).toEqual({ limit: 50, offset: 0 });
  });

  it('clamps limit to <=200', () => {
    expect(listMerchantsSchema.safeParse({ limit: 500 }).success).toBe(false);
  });
});
