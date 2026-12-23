import { Prisma, type Coupon, type Currency } from '../generated/prisma/client';
import { toDecimal } from '../common/money';

/**
 * Order pricing rules, kept free of Nest and the database so they can be unit tested.
 * The server always prices an order itself: the client only sends variant ids, a coupon code
 * and a payment method, never an amount.
 */

export interface PricedLine {
  productId: string;
  productName: string;
  lineTotal: Prisma.Decimal;
}

/** Admin-managed checkout settings (stored as the `checkout` site setting). */
export interface CheckoutSettings {
  deliveryFeeUsd: number;
  deliveryFeeBdt: number;
  /** Delivery is free when the items total (after the coupon) reaches this. Null = never free. */
  freeDeliveryOverUsd: number | null;
  freeDeliveryOverBdt: number | null;
  codEnabled: boolean;
}

export const DEFAULT_CHECKOUT_SETTINGS: CheckoutSettings = {
  deliveryFeeUsd: 100,
  deliveryFeeBdt: 12000,
  freeDeliveryOverUsd: null,
  freeDeliveryOverBdt: null,
  codEnabled: true,
};

export type CouponRules = Pick<
  Coupon,
  | 'type'
  | 'percentOff'
  | 'amountOffUsd'
  | 'amountOffBdt'
  | 'maxDiscountUsd'
  | 'maxDiscountBdt'
  | 'minOrderUsd'
  | 'minOrderBdt'
  | 'productId'
  | 'startsAt'
  | 'endsAt'
  | 'usageLimit'
  | 'usedCount'
  | 'perUserLimit'
  | 'active'
> & { product?: { name: string } | null };

/** A coupon that can't be used. The message is shown to the customer as it is. */
export class CouponRejected extends Error {}

const SYMBOL: Record<Currency, string> = { USD: '$', BDT: '\u09F3' };

export const formatMoney = (amount: Prisma.Decimal | number, currency: Currency) =>
  `${SYMBOL[currency]}${toDecimal(amount).toNumber().toLocaleString('en-US', { maximumFractionDigits: 2 })}`;

const formatDate = (date: Date) => date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

const pick = <T>(currency: Currency, usd: T, bdt: T) => (currency === 'BDT' ? bdt : usd);

/**
 * The discount a coupon gives on these lines, or a CouponRejected saying exactly why it can't be
 * used. The discount never exceeds what it applies to: the whole items subtotal, or only the
 * chosen car's lines for a product coupon. Delivery is never discounted.
 */
export function couponDiscount(
  coupon: CouponRules,
  currency: Currency,
  lines: PricedLine[],
  usedByCustomer: number,
  now = new Date(),
): Prisma.Decimal {
  if (!coupon.active) throw new CouponRejected('This coupon code is not valid');
  if (coupon.startsAt > now) throw new CouponRejected(`This coupon can be used from ${formatDate(coupon.startsAt)}`);
  if (coupon.endsAt <= now) throw new CouponRejected('This coupon has expired');
  if (coupon.usageLimit !== null && coupon.usedCount >= coupon.usageLimit) throw new CouponRejected('This coupon has been fully used');
  if (coupon.perUserLimit !== null && usedByCustomer >= coupon.perUserLimit) {
    throw new CouponRejected(coupon.perUserLimit === 1 ? 'You have already used this coupon' : `You can use this coupon ${coupon.perUserLimit} times`);
  }

  const subtotal = lines.reduce((sum, line) => sum.add(line.lineTotal), toDecimal(0));
  const minimum = pick(currency, coupon.minOrderUsd, coupon.minOrderBdt);
  if (minimum !== null && subtotal.lessThan(minimum)) {
    throw new CouponRejected(`Spend at least ${formatMoney(minimum, currency)} to use this coupon`);
  }

  const eligible = coupon.productId
    ? lines.filter((line) => line.productId === coupon.productId).reduce((sum, line) => sum.add(line.lineTotal), toDecimal(0))
    : subtotal;
  if (eligible.isZero()) {
    throw new CouponRejected(`This coupon only applies to ${coupon.product?.name ?? 'a specific car'}`);
  }

  let discount: Prisma.Decimal;
  if (coupon.type === 'PERCENT') {
    discount = eligible.mul(coupon.percentOff ?? 0).div(100).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
    const cap = pick(currency, coupon.maxDiscountUsd, coupon.maxDiscountBdt);
    if (cap !== null) discount = Prisma.Decimal.min(discount, cap);
  } else {
    discount = toDecimal(pick(currency, coupon.amountOffUsd, coupon.amountOffBdt) ?? 0);
  }
  return Prisma.Decimal.min(discount, eligible);
}

/** The flat delivery fee, or zero once the items total after the coupon reaches the free-delivery threshold. */
export function deliveryFee(settings: CheckoutSettings, currency: Currency, itemsAfterDiscount: Prisma.Decimal): Prisma.Decimal {
  const freeOver = pick(currency, settings.freeDeliveryOverUsd, settings.freeDeliveryOverBdt);
  if (freeOver !== null && itemsAfterDiscount.greaterThanOrEqualTo(freeOver)) return toDecimal(0);
  return toDecimal(pick(currency, settings.deliveryFeeUsd, settings.deliveryFeeBdt));
}
