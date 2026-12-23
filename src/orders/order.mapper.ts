import type { Prisma } from '../generated/prisma/client';
import { toNumber } from '../common/money';
import { hasInvoice } from './invoice';

/** One select for every order view; items and payment are batched by Prisma (no N+1). */
export const orderSelect = {
  id: true,
  number: true,
  status: true,
  paymentStatus: true,
  currency: true,
  paymentMethod: true,
  subtotal: true,
  discount: true,
  deliveryFee: true,
  total: true,
  couponCode: true,
  itemCount: true,
  shippingName: true,
  shippingPhone: true,
  shippingAddress: true,
  shippingCity: true,
  shippingPostal: true,
  shippingCountry: true,
  shippingRegion: true,
  shippingArea: true,
  notes: true,
  expiresAt: true,
  paidAt: true,
  cancelledAt: true,
  deliveredAt: true,
  createdAt: true,
  updatedAt: true,
  items: {
    orderBy: { id: 'asc' },
    select: {
      id: true,
      productId: true,
      variantId: true,
      productName: true,
      variantName: true,
      colorHex: true,
      imageUrl: true,
      sku: true,
      unitPrice: true,
      quantity: true,
      lineTotal: true,
      product: { select: { slug: true } },
    },
  },
  payment: {
    select: { status: true, amountRefunded: true, stripeCheckoutUrl: true, stripePaymentIntentId: true, failureReason: true },
  },
} as const satisfies Prisma.OrderSelect;

export const adminOrderSelect = {
  ...orderSelect,
  user: { select: { id: true, firstName: true, lastName: true, email: true, phoneNumber: true } },
} as const satisfies Prisma.OrderSelect;

type OrderRow = Prisma.OrderGetPayload<{ select: typeof orderSelect }>;
type AdminOrderRow = Prisma.OrderGetPayload<{ select: typeof adminOrderSelect }>;

export const formatOrderNumber = (number: number) => `AS-${number}`;

/** How long after placing an order a customer who left checkout can still pay for it. */
export const REOPEN_WINDOW_DAYS = 7;

/**
 * An order whose checkout timed out (or whose payment failed) can be reopened for payment
 * within the window. Orders the customer or an admin cancelled stay cancelled.
 */
export function isReopenable(order: { status: string; paymentStatus: string; createdAt: Date }): boolean {
  return (
    order.status === 'CANCELLED' &&
    (order.paymentStatus === 'EXPIRED' || order.paymentStatus === 'FAILED') &&
    order.createdAt.getTime() > Date.now() - REOPEN_WINDOW_DAYS * 24 * 60 * 60 * 1000
  );
}

export function toOrderResponse(order: OrderRow) {
  const awaitingPayment =
    order.paymentStatus === 'UNPAID' && order.status === 'PENDING' && !!order.expiresAt && order.expiresAt > new Date();
  return {
    id: order.id,
    number: formatOrderNumber(order.number),
    status: order.status,
    paymentStatus: order.paymentStatus,
    currency: order.currency,
    paymentMethod: order.paymentMethod,
    subtotal: toNumber(order.subtotal)!,
    discount: toNumber(order.discount)!,
    deliveryFee: toNumber(order.deliveryFee)!,
    total: toNumber(order.total)!,
    couponCode: order.couponCode,
    amountRefunded: toNumber(order.payment?.amountRefunded) ?? 0,
    itemCount: order.itemCount,
    items: order.items.map((item) => ({
      id: item.id,
      productId: item.productId,
      productSlug: item.product.slug,
      variantId: item.variantId,
      name: item.productName,
      variantName: item.variantName,
      color: item.colorHex,
      image: item.imageUrl,
      sku: item.sku,
      unitPrice: toNumber(item.unitPrice)!,
      quantity: item.quantity,
      lineTotal: toNumber(item.lineTotal)!,
    })),
    shipping: {
      name: order.shippingName,
      phone: order.shippingPhone,
      address: order.shippingAddress,
      city: order.shippingCity,
      region: order.shippingRegion,
      area: order.shippingArea,
      postalCode: order.shippingPostal,
      country: order.shippingCountry,
    },
    notes: order.notes,
    /** Present only while the customer can still pay. */
    checkoutUrl: awaitingPayment ? (order.payment?.stripeCheckoutUrl ?? null) : null,
    // Expired orders can be reopened from "Pay now" (stock is reserved again on click).
    canPay: awaitingPayment || isReopenable(order),
    // Online orders while awaiting payment; cash orders until they ship.
    canCancel:
      order.paymentStatus === 'UNPAID' &&
      (order.paymentMethod === 'COD' ? order.status === 'PROCESSING' : order.status === 'PENDING'),
    /** A PDF invoice can be downloaded (paid online, or placed for cash on delivery). */
    hasInvoice: hasInvoice(order),
    expiresAt: order.expiresAt,
    paidAt: order.paidAt,
    cancelledAt: order.cancelledAt,
    // The shipping time isn't stored yet: while an order is SHIPPED, its last update is when it shipped.
    shippedAt: order.status === 'SHIPPED' ? order.updatedAt : null,
    deliveredAt: order.deliveredAt,
    createdAt: order.createdAt,
  };
}

export function toAdminOrderResponse(order: AdminOrderRow) {
  return {
    ...toOrderResponse(order),
    customer: {
      id: order.user.id,
      name: `${order.user.firstName} ${order.user.lastName}`.trim(),
      email: order.user.email,
      phone: order.user.phoneNumber,
    },
    paymentIntentId: order.payment?.stripePaymentIntentId ?? null,
    failureReason: order.payment?.failureReason ?? null,
  };
}
