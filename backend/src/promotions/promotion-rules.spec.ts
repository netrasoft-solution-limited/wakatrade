import {
  allocate,
  describe as label,
  evaluate,
  type GroupInput,
  type PromoRule,
} from './promotion-rules';

const now = new Date('2026-12-12T12:00:00Z');
const promo = (over: Partial<PromoRule> = {}): PromoRule => ({
  id: 'p',
  merchantId: 'm',
  name: 'Test',
  code: 'TEST',
  type: 'PERCENT',
  percentOff: 10,
  amountOffKobo: null,
  maxDiscountKobo: null,
  minSpendKobo: 0n,
  startsAt: new Date('2026-12-01T00:00:00Z'),
  endsAt: null,
  totalLimit: null,
  perCustomerLimit: null,
  usedCount: 0,
  active: true,
  ...over,
});
const group: GroupInput = {
  storeName: 'Iya Basira',
  itemsKobo: 1_000_000n,
  deliveryFeeKobo: 150_000n,
  method: 'DELIVERY',
};

describe('promotion rules', () => {
  it('computes percentage, capped percentage, fixed and free delivery discounts', () => {
    expect(evaluate(promo(), group, now)).toEqual({
      ok: true,
      discountKobo: 100_000n,
    });
    expect(evaluate(promo({ maxDiscountKobo: 50_000n }), group, now)).toEqual({
      ok: true,
      discountKobo: 50_000n,
    });
    expect(
      evaluate(
        promo({ type: 'FIXED', percentOff: null, amountOffKobo: 200_000n }),
        group,
        now,
      ),
    ).toEqual({ ok: true, discountKobo: 200_000n });
    // A fixed discount never exceeds the items.
    expect(
      evaluate(
        promo({ type: 'FIXED', percentOff: null, amountOffKobo: 5_000_000n }),
        group,
        now,
      ),
    ).toEqual({ ok: true, discountKobo: 1_000_000n });
    expect(
      evaluate(promo({ type: 'FREE_DELIVERY', percentOff: null }), group, now),
    ).toEqual({ ok: true, discountKobo: 150_000n });
  });

  it('explains why a promotion does not apply', () => {
    const why = (p: Partial<PromoRule>, g = group, used = 0) => {
      const r = evaluate(promo(p), g, now, used);
      return r.ok ? 'applies' : r.reason;
    };
    expect(why({ endsAt: new Date('2026-12-10T00:00:00Z') })).toBe(
      'That code has expired.',
    );
    expect(why({ startsAt: new Date('2026-12-20T00:00:00Z') })).toBe(
      'That code isn’t active yet.',
    );
    expect(why({ active: false })).toBe('That code isn’t active yet.');
    expect(why({ totalLimit: 5, usedCount: 5 })).toBe(
      'That code has been fully used.',
    );
    expect(why({ perCustomerLimit: 1 }, group, 1)).toBe(
      'You’ve already used this code.',
    );
    expect(why({ minSpendKobo: 2_000_000n })).toBe(
      'Spend ₦20,000 or more at Iya Basira to use this promotion.',
    );
    expect(
      why(
        { type: 'FREE_DELIVERY', percentOff: null },
        { ...group, method: 'PICKUP' },
      ),
    ).toContain('choose delivery');
  });

  it('labels promotions for customers', () => {
    expect(label(promo())).toBe('10% off');
    expect(
      label(promo({ maxDiscountKobo: 50_000n, minSpendKobo: 500_000n })),
    ).toBe('10% off (up to ₦500) on orders of ₦5,000 or more');
    expect(label(promo({ type: 'FREE_DELIVERY', percentOff: null }))).toBe(
      'Free delivery',
    );
  });

  it('splits a discount across lines exactly, in proportion, never above a line', () => {
    expect(allocate(100n, [300n, 700n])).toEqual([30n, 70n]);
    const odd = allocate(100n, [1n, 1n, 1n]);
    expect(odd.reduce((a, b) => a + b, 0n)).toBe(3n); // capped by the lines
    const shares = allocate(1_001n, [3_333n, 3_333n, 3_334n]);
    expect(shares.reduce((a, b) => a + b, 0n)).toBe(1_001n);
    expect(shares.every((s, i) => s <= [3_333n, 3_333n, 3_334n][i])).toBe(true);
    expect(allocate(0n, [500n])).toEqual([0n]);
  });
});
