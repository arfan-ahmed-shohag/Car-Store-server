import { BadRequestException, ConflictException, Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import type Stripe from 'stripe';
import { Prisma, type Currency } from '../generated/prisma/client';
import { AppConfig } from '../config/app-config.service';
import { fromMinorUnits, stripeCurrency, toMinorUnits } from '../common/money';
import { PrismaService } from '../prisma/prisma.service';
import { StripeService } from '../payments/stripe.service';
import { syncProductStock } from '../products/stock';
import { formatOrderNumber, isReopenable } from './order.mapper';
import { OrderMailService } from './order-mail.service';

type ReleaseReason = 'EXPIRED' | 'FAILED' | 'CANCELLED_BY_CUSTOMER' | 'CANCELLED_BY_ADMIN';

/**
 * Owns the payment lifecycle of an order.
 *
 * How "one order can never be paid twice" is guaranteed:
 *  1. Payment.orderId is UNIQUE: an order has exactly one payment record.
 *  2. The Stripe Checkout Session is created with idempotency key `checkout:<orderId>`.
 *     Retries, double clicks and concurrent requests all get the SAME session from Stripe.
 *  3. The session id is stored once (conditional update) and is UNIQUE in the table.
 *  4. The session expires together with the order, so it cannot be paid after expiry; the
 *     sweeper asks Stripe to expire it before releasing stock.
 *  5. Fulfilment flips UNPAID -> PAID with a conditional update, so duplicate webhooks and
 *     the redirect-page sync cannot apply a payment twice. Any payment that arrives for an
 *     order that is no longer awaiting payment is refunded automatically.
 *  6. Each Stripe event id is recorded and skipped when Stripe redelivers it.
 *  7. A timed-out order can be reopened (reopenOrder) only after its old session is closed;
 *     the new session gets a new idempotency key and replaces the stored session id, so a
 *     late payment on the old session no longer matches and is refunded.
 */
@Injectable()
export class OrderPaymentService {
  private readonly logger = new Logger(OrderPaymentService.name);
  private sweeping = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly stripe: StripeService,
    private readonly config: AppConfig,
    private readonly orderMail: OrderMailService,
  ) {}

  /** Returns the order's checkout URL, creating the (single) Stripe session if needed. */
  async ensureCheckoutSession(orderId: string): Promise<string> {
    const order = await this.prisma.order.findUniqueOrThrow({
      where: { id: orderId },
      select: {
        id: true,
        number: true,
        status: true,
        paymentStatus: true,
        currency: true,
        total: true,
        discount: true,
        deliveryFee: true,
        couponCode: true,
        paymentMethod: true,
        expiresAt: true,
        user: { select: { email: true } },
        items: { select: { productName: true, variantName: true, imageUrl: true, unitPrice: true, quantity: true } },
        payment: { select: { stripeCheckoutSessionId: true, stripeCheckoutUrl: true, checkoutAttempt: true } },
      },
    });
    if (order.paymentMethod !== 'STRIPE' || order.paymentStatus !== 'UNPAID' || order.status !== 'PENDING' || !order.expiresAt || order.expiresAt <= new Date()) {
      throw new ConflictException('This order can no longer be paid');
    }
    if (order.payment?.stripeCheckoutSessionId && order.payment.stripeCheckoutUrl) {
      return order.payment.stripeCheckoutUrl;
    }

    const attempt = order.payment?.checkoutAttempt ?? 1;
    const clientUrl = this.config.get('CLIENT_URL');
    const imageBase = clientUrl.startsWith('https://') ? clientUrl : null; // Stripe needs public https images
    const currency = stripeCurrency(order.currency);
    const idempotencyKey = attempt > 1 ? `checkout:${order.id}:${attempt}` : `checkout:${order.id}`;
    // Stripe charges exactly the order total: items, minus the coupon (a one-off Stripe coupon
    // for this order's discount), plus delivery (a fixed shipping rate).
    const discountMinor = toMinorUnits(order.discount, order.currency);
    const deliveryMinor = toMinorUnits(order.deliveryFee, order.currency);
    const stripeCoupon =
      discountMinor > 0
        ? await this.stripe.client.coupons.create(
            { amount_off: discountMinor, currency, duration: 'once', max_redemptions: 1, name: (order.couponCode ?? 'Discount').slice(0, 40) },
            { idempotencyKey: `${idempotencyKey}:discount` },
          )
        : null;
    const session = await this.stripe.client.checkout.sessions.create(
      {
        mode: 'payment',
        client_reference_id: order.id,
        customer_email: order.user.email,
        expires_at: Math.floor(order.expiresAt.getTime() / 1000),
        success_url: `${clientUrl}/verify-order?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${clientUrl}/verify-order?order_id=${order.id}&cancelled=1`,
        metadata: { orderId: order.id, orderNumber: formatOrderNumber(order.number) },
        ...(stripeCoupon && { discounts: [{ coupon: stripeCoupon.id }] }),
        shipping_options: [
          {
            shipping_rate_data: {
              type: 'fixed_amount',
              display_name: deliveryMinor > 0 ? 'Delivery' : 'Free delivery',
              fixed_amount: { amount: deliveryMinor, currency },
            },
          },
        ],
        payment_intent_data: {
          metadata: { orderId: order.id, orderNumber: formatOrderNumber(order.number) },
          description: `AutoSphere order ${formatOrderNumber(order.number)}`,
        },
        line_items: order.items.map((item) => {
          const image = item.imageUrl?.startsWith('https://') ? item.imageUrl : imageBase && item.imageUrl ? `${imageBase}${item.imageUrl}` : null;
          return {
            quantity: item.quantity,
            price_data: {
              currency,
              unit_amount: toMinorUnits(item.unitPrice, order.currency),
              product_data: { name: `${item.productName} (${item.variantName})`, ...(image && { images: [image] }) },
            },
          };
        }),
      },
      // One key per attempt: retries of the same attempt get the same session; a reopened order
      // (attempt 2, 3…) gets a fresh one. The first attempt keeps the original key format.
      { idempotencyKey },
    );

    // Store the session once. If another request stored one first, use that one.
    const { count } = await this.prisma.payment.updateMany({
      where: { orderId: order.id, stripeCheckoutSessionId: null },
      data: { stripeCheckoutSessionId: session.id, stripeCheckoutUrl: session.url },
    });
    if (count === 0) {
      const stored = await this.prisma.payment.findUniqueOrThrow({ where: { orderId: order.id }, select: { stripeCheckoutSessionId: true, stripeCheckoutUrl: true } });
      if (stored.stripeCheckoutSessionId !== session.id) await this.expireStripeSession(session.id);
      return stored.stripeCheckoutUrl!;
    }
    return session.url!;
  }

  /** Called by the webhook and by the success page: applies a paid Checkout Session exactly once. */
  async applyPaidSession(session: Stripe.Checkout.Session): Promise<void> {
    if (session.payment_status !== 'paid') return;
    const orderId = session.metadata?.orderId ?? session.client_reference_id;
    const paymentIntentId = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id;
    if (!orderId || !paymentIntentId) {
      this.logger.error(`Paid session ${session.id} has no order reference`);
      return;
    }

    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: { id: true, currency: true, total: true, payment: { select: { stripeCheckoutSessionId: true } }, items: { select: { productId: true, quantity: true } } },
    });
    if (!order) {
      this.logger.error(`Paid session ${session.id} references unknown order ${orderId}`);
      return;
    }

    const expected = toMinorUnits(order.total, order.currency);
    const matches =
      order.payment?.stripeCheckoutSessionId === session.id &&
      session.amount_total === expected &&
      session.currency === stripeCurrency(order.currency);

    const applied = matches
      ? await this.prisma.$transaction(async (tx) => {
          // Conditional transition: only an order still awaiting payment can become PAID.
          const { count } = await tx.order.updateMany({
            where: { id: order.id, paymentStatus: 'UNPAID', status: 'PENDING', stockReleased: false },
            data: { paymentStatus: 'PAID', status: 'PROCESSING', paidAt: new Date(), expiresAt: null },
          });
          if (count === 0) return false;
          await tx.payment.update({
            where: { orderId: order.id },
            data: { status: 'PAID', paidAt: new Date(), stripePaymentIntentId: paymentIntentId },
          });
          for (const item of order.items) {
            await tx.product.update({ where: { id: item.productId }, data: { soldCount: { increment: item.quantity } } });
          }
          return true;
        })
      : false;

    if (applied) {
      this.logger.log(`Order ${orderId} paid (session ${session.id})`);
      this.orderMail.notify(order.id, 'PAID');
      return;
    }

    // Either already applied (duplicate event: nothing to do) or money arrived for an order
    // that cannot take it (mismatch, cancelled or expired): give it back.
    const current = await this.prisma.payment.findUnique({ where: { orderId: order.id }, select: { stripePaymentIntentId: true, status: true } });
    if (current?.status === 'PAID' && current.stripePaymentIntentId === paymentIntentId) return;
    this.logger.warn(`Refunding unexpected payment ${paymentIntentId} for order ${orderId}`);
    await this.stripe.client.refunds.create(
      { payment_intent: paymentIntentId, reason: 'duplicate', metadata: { orderId: order.id } },
      { idempotencyKey: `auto-refund:${paymentIntentId}` },
    );
  }

  /**
   * Returns reserved stock and closes the order. Guarded by `stockReleased`, so stock can
   * never be returned twice whatever mix of webhook, sweeper and user actions runs.
   */
  async releaseOrder(orderId: string, reason: ReleaseReason): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const paymentStatus = reason === 'EXPIRED' ? 'EXPIRED' : reason === 'FAILED' ? 'FAILED' : undefined;
      const { count } = await tx.order.updateMany({
        where: { id: orderId, stockReleased: false, paymentStatus: { in: ['UNPAID', 'FAILED', 'EXPIRED'] } },
        data: { stockReleased: true, status: 'CANCELLED', cancelledAt: new Date(), expiresAt: null, ...(paymentStatus && { paymentStatus }) },
      });
      if (count === 0) return false;
      if (paymentStatus) await tx.payment.updateMany({ where: { orderId }, data: { status: paymentStatus } });
      await this.restock(tx, orderId);
      await this.releaseCoupon(tx, orderId);
      return true;
    });
  }

  /** Refund a paid order (admin). Stock goes back because the car was never handed over. */
  async refundOrder(orderId: string): Promise<void> {
    const order = await this.prisma.order.findUniqueOrThrow({
      where: { id: orderId },
      select: { status: true, paymentStatus: true, payment: { select: { stripePaymentIntentId: true } } },
    });
    if (order.paymentStatus !== 'PAID' || !order.payment?.stripePaymentIntentId) {
      throw new ConflictException('Only paid orders can be refunded');
    }
    if (order.status === 'DELIVERED') throw new ConflictException('Delivered orders are refunded through the returns process');

    await this.stripe.client.refunds.create(
      { payment_intent: order.payment.stripePaymentIntentId, metadata: { orderId } },
      { idempotencyKey: `refund:${orderId}` },
    );
    const refunded = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.order.updateMany({
        where: { id: orderId, paymentStatus: 'PAID', stockReleased: false },
        data: { paymentStatus: 'REFUNDED', status: 'CANCELLED', cancelledAt: new Date(), stockReleased: true },
      });
      if (count === 0) return false;
      await tx.payment.update({ where: { orderId }, data: { status: 'REFUNDED' } });
      await this.restock(tx, orderId);
      await this.releaseCoupon(tx, orderId);
      return true;
    });
    if (refunded) this.orderMail.notify(orderId, 'REFUNDED');
  }

  /**
   * Gives a customer who left checkout a second chance: an order that expired (or whose
   * payment failed) within REOPEN_WINDOW_DAYS goes back to "awaiting payment" with its stock
   * reserved again and a new checkout window. Refused when a car sold out, was unpublished or
   * now costs something different, so a customer never pays an outdated price.
   *
   * Safe against double payment: the old session is expired (or failed) on Stripe before the
   * order was released, the next session gets a new idempotency key, and a payment for any
   * session other than the stored one is refunded by applyPaidSession.
   */
  async reopenOrder(orderId: string): Promise<void> {
    const order = await this.prisma.order.findUniqueOrThrow({
      where: { id: orderId },
      select: {
        status: true,
        paymentStatus: true,
        stockReleased: true,
        currency: true,
        createdAt: true,
        userId: true,
        coupon: { select: { id: true, perUserLimit: true } },
        payment: { select: { stripeCheckoutSessionId: true } },
        items: { select: { variantId: true, productId: true, quantity: true, unitPrice: true, productName: true, variantName: true } },
      },
    });
    if (!isReopenable(order)) throw new ConflictException('This order can no longer be paid');

    // If the old session somehow completed (webhook missed), apply it instead of reopening.
    if (order.payment?.stripeCheckoutSessionId) {
      const previous = await this.stripe.client.checkout.sessions.retrieve(order.payment.stripeCheckoutSessionId);
      if (previous.status === 'complete' && previous.payment_status === 'paid') {
        await this.applyPaidSession(previous);
        throw new ConflictException('This order has already been paid. Please refresh the page.');
      }
      if (previous.status === 'open') await this.expireStripeSession(previous.id);
    }

    const variantIds = order.items.map((item) => item.variantId);
    const now = new Date();
    const [variants, deals] = await Promise.all([
      this.prisma.productVariant.findMany({
        where: { id: { in: variantIds }, active: true, product: { status: 'PUBLISHED' } },
        select: { id: true, product: { select: { id: true, priceUsd: true, priceBdt: true } } },
      }),
      this.prisma.deal.findMany({
        where: { productId: { in: order.items.map((item) => item.productId) }, active: true, startsAt: { lte: now }, endsAt: { gt: now } },
        orderBy: { endsAt: 'asc' },
        select: { productId: true, priceUsd: true, priceBdt: true },
      }),
    ]);
    const variantById = new Map(variants.map((variant) => [variant.id, variant]));
    const dealByProduct = new Map<string, (typeof deals)[number]>();
    for (const deal of deals) if (!dealByProduct.has(deal.productId)) dealByProduct.set(deal.productId, deal);

    for (const item of order.items) {
      const variant = variantById.get(item.variantId);
      if (!variant) throw new ConflictException(`${item.productName} (${item.variantName}) is no longer available. Please place a new order.`);
      const source = dealByProduct.get(variant.product.id) ?? variant.product;
      const current = order.currency === 'BDT' ? source.priceBdt : source.priceUsd;
      if (!new Prisma.Decimal(current).equals(item.unitPrice)) {
        throw new ConflictException(`The price of ${item.productName} has changed since you ordered. Please place a new order.`);
      }
    }

    const expiresAt = new Date(Date.now() + this.config.get('CHECKOUT_EXPIRES_MINUTES') * 60_000);
    await this.prisma.$transaction(async (tx) => {
      // Conditional claim: two clicks on "Pay now" reopen (and reserve stock for) the order once.
      const { count } = await tx.order.updateMany({
        where: { id: orderId, status: 'CANCELLED', stockReleased: true, paymentStatus: { in: ['EXPIRED', 'FAILED'] } },
        data: { status: 'PENDING', paymentStatus: 'UNPAID', stockReleased: false, cancelledAt: null, expiresAt },
      });
      if (count === 0) return;
      if (order.coupon) {
        // The coupon must still be valid to be used again; otherwise the order is priced on a deal that ended.
        try {
          await this.claimCoupon(tx, order.coupon.id, order.coupon.perUserLimit, order.userId);
        } catch {
          throw new ConflictException('The coupon on this order is no longer available. Please place a new order.');
        }
      }
      for (const item of order.items) {
        const reserved = await tx.productVariant.updateMany({
          where: { id: item.variantId, active: true, stock: { gte: item.quantity } },
          data: { stock: { decrement: item.quantity } },
        });
        if (reserved.count === 0) {
          throw new ConflictException(`${item.productName} (${item.variantName}) has sold out. Please choose another car.`);
        }
      }
      await syncProductStock(tx, order.items.map((item) => item.productId));
      await tx.payment.update({
        where: { orderId },
        data: { status: 'UNPAID', stripeCheckoutSessionId: null, stripeCheckoutUrl: null, failureReason: null, checkoutAttempt: { increment: 1 } },
      });
    });
  }

  /** Expires the Stripe session first; if it turns out to be paid, fulfil instead of cancelling. */
  async expireOrCapture(orderId: string, reason: ReleaseReason): Promise<'released' | 'paid' | 'unchanged'> {
    const payment = await this.prisma.payment.findUnique({ where: { orderId }, select: { stripeCheckoutSessionId: true } });
    if (payment?.stripeCheckoutSessionId) {
      const session = await this.stripe.client.checkout.sessions.retrieve(payment.stripeCheckoutSessionId);
      if (session.status === 'complete') {
        await this.applyPaidSession(session);
        return 'paid';
      }
      if (session.status === 'open') await this.expireStripeSession(session.id);
    }
    return (await this.releaseOrder(orderId, reason)) ? 'released' : 'unchanged';
  }

  /** Releases stock held by unpaid orders whose checkout window has closed. */
  @Cron(CronExpression.EVERY_5_MINUTES)
  async sweepExpiredOrders(): Promise<void> {
    if (this.sweeping) return; // never overlap runs
    this.sweeping = true;
    try {
      const due = await this.prisma.order.findMany({
        where: { paymentStatus: 'UNPAID', status: 'PENDING', stockReleased: false, expiresAt: { lt: new Date(Date.now() - 60_000) } },
        select: { id: true },
        orderBy: { expiresAt: 'asc' },
        take: 50, // bounded batch: the rest are picked up by the next run
      });
      for (const { id } of due) {
        try {
          await this.expireOrCapture(id, 'EXPIRED');
        } catch (error) {
          this.logger.error(`Could not expire order ${id}: ${(error as Error).message}`);
        }
      }
    } finally {
      this.sweeping = false;
    }
  }

  /** Webhook entry point. Returns false when the event was already processed. */
  async handleEvent(event: Stripe.Event): Promise<boolean> {
    const seen = await this.prisma.stripeEvent.findUnique({ where: { id: event.id }, select: { id: true } });
    if (seen) return false;

    switch (event.type) {
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded':
        await this.applyPaidSession(event.data.object);
        break;
      case 'checkout.session.async_payment_failed':
      case 'checkout.session.expired': {
        const session = event.data.object;
        const orderId = session.metadata?.orderId ?? session.client_reference_id;
        if (orderId) await this.releaseOrder(orderId, event.type === 'checkout.session.expired' ? 'EXPIRED' : 'FAILED');
        break;
      }
      case 'charge.refunded':
        await this.applyRefund(event.data.object);
        break;
      default:
        break;
    }

    try {
      await this.prisma.stripeEvent.create({ data: { id: event.id, type: event.type } });
    } catch (error) {
      // A concurrent delivery recorded it first; every handler above is idempotent anyway.
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) throw error;
    }
    return true;
  }

  private async applyRefund(charge: Stripe.Charge): Promise<void> {
    const paymentIntentId = typeof charge.payment_intent === 'string' ? charge.payment_intent : charge.payment_intent?.id;
    if (!paymentIntentId) return;
    const payment = await this.prisma.payment.findUnique({ where: { stripePaymentIntentId: paymentIntentId }, select: { orderId: true, currency: true } });
    if (!payment) return;
    const refunded = fromMinorUnits(charge.amount_refunded, payment.currency as Currency);
    const status = charge.refunded ? 'REFUNDED' : 'PARTIALLY_REFUNDED';
    await this.prisma.$transaction([
      this.prisma.payment.update({ where: { orderId: payment.orderId }, data: { amountRefunded: refunded, status } }),
      this.prisma.order.update({ where: { id: payment.orderId }, data: { paymentStatus: status } }),
    ]);
  }

  /**
   * Takes one use of a coupon inside an order transaction: re-checks its window and total limit
   * with a conditional update, and the customer's own limit under a per-customer lock, so two
   * parallel checkouts can't both take the last use.
   */
  async claimCoupon(tx: Prisma.TransactionClient, couponId: string, perUserLimit: number | null, userId: string): Promise<void> {
    if (perUserLimit !== null) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`coupon:${couponId}:${userId}`}, 0))`;
      const used = await tx.order.count({ where: { couponId, userId, status: { not: 'CANCELLED' } } });
      if (used >= perUserLimit) throw new BadRequestException('You have already used this coupon');
    }
    const now = new Date();
    const { count } = await tx.coupon.updateMany({
      where: {
        id: couponId,
        active: true,
        startsAt: { lte: now },
        endsAt: { gt: now },
        OR: [{ usageLimit: null }, { usedCount: { lt: this.prisma.coupon.fields.usageLimit } }],
      },
      data: { usedCount: { increment: 1 } },
    });
    if (count === 0) throw new BadRequestException('This coupon is no longer available');
  }

  /** A cancelled, expired or refunded order gives its coupon use back. */
  private async releaseCoupon(tx: Prisma.TransactionClient, orderId: string): Promise<void> {
    const order = await tx.order.findUnique({ where: { id: orderId }, select: { couponId: true } });
    if (!order?.couponId) return;
    await tx.coupon.updateMany({ where: { id: order.couponId, usedCount: { gt: 0 } }, data: { usedCount: { decrement: 1 } } });
  }

  private async restock(tx: Prisma.TransactionClient, orderId: string): Promise<void> {
    const items = await tx.orderItem.findMany({ where: { orderId }, select: { variantId: true, productId: true, quantity: true } });
    for (const item of items) {
      await tx.productVariant.update({ where: { id: item.variantId }, data: { stock: { increment: item.quantity } } });
    }
    await syncProductStock(tx, items.map((item) => item.productId));
  }

  private async expireStripeSession(sessionId: string): Promise<void> {
    try {
      await this.stripe.client.checkout.sessions.expire(sessionId);
    } catch (error) {
      // Already expired or completed; the caller re-checks the session status.
      this.logger.warn(`Could not expire session ${sessionId}: ${(error as Error).message}`);
    }
  }
}
