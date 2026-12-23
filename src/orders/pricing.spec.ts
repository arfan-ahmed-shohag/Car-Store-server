import { Prisma } from '../generated/prisma/client';
import { couponDiscount, CouponRejected, deliveryFee, DEFAULT_CHECKOUT_SETTINGS, type CouponRules, type PricedLine } from './pricing';

const d = (value: number) => new Prisma.Decimal(value);
const now = new Date('2026-12-23T12:00:00Z');
const base: CouponRules = {
  type: 'PERCENT',
  percentOff: 10,
  amountOffUsd: null,
  amountOffBdt: null,
  maxDiscountUsd: null,
  maxDiscountBdt: null,
  minOrderUsd: null,
  minOrderBdt: null,
  productId: null,
  startsAt: new Date('2026-12-01T00:00:00Z'),
  endsAt: new Date('2026-12-31T00:00:00Z'),
  usageLimit: null,
  usedCount: 0,
  perUserLimit: 1,
  active: true,
};
const lines: PricedLine[] = [
  { productId: 'car-a', productName: 'Audi A4', lineTotal: d(40000) },
  { productId: 'car-b', productName: 'BMW X5', lineTotal: d(60000) },
];
const rejects = (coupon: Partial<CouponRules>, message: string, used = 0) =>
  expect(() => couponDiscount({ ...base, ...coupon }, 'USD', lines, used, now)).toThrow(new CouponRejected(message));

describe('couponDiscount', () => {
  it('takes a percentage of the items subtotal, capped when a cap is set', () => {
    expect(couponDiscount(base, 'USD', lines, 0, now).toNumber()).toBe(10000);
    expect(couponDiscount({ ...base, maxDiscountUsd: d(2500) }, 'USD', lines, 0, now).toNumber()).toBe(2500);
  });

  it('uses the amount for the order currency for fixed coupons', () => {
    const fixed = { ...base, type: 'FIXED' as const, percentOff: null, amountOffUsd: d(500), amountOffBdt: d(60000) };
    expect(couponDiscount(fixed, 'USD', lines, 0, now).toNumber()).toBe(500);
    expect(couponDiscount(fixed, 'BDT', lines, 0, now).toNumber()).toBe(60000);
  });

  it('only discounts the chosen car for a product coupon, and never more than its price', () => {
    expect(couponDiscount({ ...base, productId: 'car-a' }, 'USD', lines, 0, now).toNumber()).toBe(4000);
    const big = { ...base, type: 'FIXED' as const, percentOff: null, amountOffUsd: d(99999), amountOffBdt: d(1), productId: 'car-a' };
    expect(couponDiscount(big, 'USD', lines, 0, now).toNumber()).toBe(40000);
  });

  it('says exactly why a coupon cannot be used', () => {
    rejects({ active: false }, 'This coupon code is not valid');
    rejects({ startsAt: new Date('2026-12-25T00:00:00Z') }, 'This coupon can be used from Dec 25, 2026');
    rejects({ endsAt: new Date('2026-12-20T00:00:00Z') }, 'This coupon has expired');
    rejects({ usageLimit: 5, usedCount: 5 }, 'This coupon has been fully used');
    rejects({}, 'You have already used this coupon', 1);
    rejects({ minOrderUsd: d(150000) }, 'Spend at least $150,000 to use this coupon');
    rejects({ productId: 'car-z', product: { name: 'Tesla Model 3' } }, 'This coupon only applies to Tesla Model 3');
  });
});

describe('deliveryFee', () => {
  it('charges the flat fee until the free-delivery threshold', () => {
    const settings = { ...DEFAULT_CHECKOUT_SETTINGS, freeDeliveryOverUsd: 50000 };
    expect(deliveryFee(settings, 'USD', d(49999)).toNumber()).toBe(100);
    expect(deliveryFee(settings, 'USD', d(50000)).toNumber()).toBe(0);
    expect(deliveryFee(settings, 'BDT', d(9_000_000)).toNumber()).toBe(12000);
  });
});
