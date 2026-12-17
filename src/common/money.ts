import { Prisma } from '../generated/prisma/client';
import type { Currency } from '../generated/prisma/client';

export type DecimalLike = Prisma.Decimal | number | string;

/**
 * Stripe's per-charge ceiling for two-decimal currencies is 99,999,999 minor units
 * (e.g. $999,999.99 or ৳999,999.99). Larger totals must be rejected before checkout.
 */
export const STRIPE_MAX_MINOR_AMOUNT = 99_999_999;

/** Both supported currencies use two decimal places in Stripe. */
const MINOR_UNIT_FACTOR: Record<Currency, number> = { USD: 100, BDT: 100 };

export const toDecimal = (value: DecimalLike): Prisma.Decimal => new Prisma.Decimal(value);

/** Exact conversion to Stripe minor units (cents / poisha), never via floating point. */
export function toMinorUnits(amount: DecimalLike, currency: Currency): number {
  return toDecimal(amount)
    .mul(MINOR_UNIT_FACTOR[currency])
    .toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP)
    .toNumber();
}

export function fromMinorUnits(amount: number, currency: Currency): Prisma.Decimal {
  return toDecimal(amount).div(MINOR_UNIT_FACTOR[currency]);
}

/** JSON-friendly number for API responses (all stored values fit safely in a double). */
export function toNumber(value: DecimalLike | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  return toDecimal(value).toNumber();
}

export function stripeCurrency(currency: Currency): string {
  return currency.toLowerCase();
}
