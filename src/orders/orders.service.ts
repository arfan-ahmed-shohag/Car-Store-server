import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma, type OrderStatus } from '../generated/prisma/client';
import type { AuthUser } from '../common/decorators';
import { AppConfig } from '../config/app-config.service';
import { STRIPE_MAX_MINOR_AMOUNT, toDecimal, toMinorUnits, toNumber } from '../common/money';
import { paginated, skipTake } from '../common/pagination';
import { PrismaService } from '../prisma/prisma.service';
import { StripeService } from '../payments/stripe.service';
import { syncProductStock } from '../products/stock';
import { AdminOrderQueryDto, CreateOrderDto, MyOrdersQueryDto, QuoteOrderDto, type ShippingAddressDto } from './dto/order.dto';
import { CheckoutSettingsService } from './checkout-settings.service';
import { couponDiscount, CouponRejected, deliveryFee } from './pricing';
import { LocationsService } from '../locations/locations.service';
import { AddressesService } from '../users/addresses.service';
import { OrderMailService } from './order-mail.service';
import { OrderPaymentService } from './order-payment.service';
import { adminOrderSelect, orderSelect, toAdminOrderResponse, toOrderResponse } from './order.mapper';

/** Allowed admin fulfilment steps. Payment states are only changed by Stripe events. */
const NEXT_STATUS: Partial<Record<OrderStatus, OrderStatus[]>> = {
  PROCESSING: ['SHIPPED', 'DELIVERED'],
  SHIPPED: ['DELIVERED'],
};

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: OrderPaymentService,
    private readonly stripe: StripeService,
    private readonly config: AppConfig,
    private readonly locations: LocationsService,
    private readonly addresses: AddressesService,
    private readonly orderMail: OrderMailService,
    private readonly checkoutSettings: CheckoutSettingsService,
  ) {}

  /** The delivery address for an order: a saved address of the buyer's, or a new one checked against /locations. */
  private async shippingFor(userId: string, shipping: ShippingAddressDto) {
    if (shipping.addressId) {
      const saved = await this.addresses.findOwn(userId, shipping.addressId);
      if (!saved) throw new BadRequestException('That address is no longer in your address book');
      return {
        shippingName: saved.recipientName,
        shippingPhone: saved.phone,
        shippingAddress: [saved.line1, saved.line2].filter(Boolean).join(', '),
        shippingCity: saved.cityName,
        shippingPostal: saved.postalCode,
        shippingCountry: saved.countryCode,
        shippingRegion: saved.regionName,
        shippingArea: saved.areaName,
        shippingRegionCode: saved.regionCode,
        shippingCityCode: saved.cityCode,
        shippingAreaCode: saved.areaCode,
      };
    }
    const location = this.locations.resolve({ ...shipping, countryCode: shipping.countryCode! });
    return {
      shippingName: shipping.name!,
      shippingPhone: shipping.phone!,
      shippingAddress: [shipping.line1, shipping.line2].filter(Boolean).join(', '),
      shippingCity: location.cityName,
      shippingPostal: location.postalCode,
      shippingCountry: location.countryCode,
      shippingRegion: location.regionName,
      shippingArea: location.areaName,
      shippingRegionCode: location.regionCode,
      shippingCityCode: location.cityCode,
      shippingAreaCode: location.areaCode,
    };
  }

  /**
   * Prices an order on the server, the only place totals are worked out: database prices (and
   * any running deal), the coupon, and the delivery fee. The client sends ids, quantities, a
   * coupon code and a payment method, never an amount.
   */
  private async price(userId: string, dto: QuoteOrderDto) {
    const quantities = new Map<string, number>();
    for (const item of dto.items) quantities.set(item.variantId, (quantities.get(item.variantId) ?? 0) + item.quantity);

    const now = new Date();
    const [variants, settings, coupon] = await Promise.all([
      this.prisma.productVariant.findMany({
        where: { id: { in: [...quantities.keys()] }, active: true, product: { status: 'PUBLISHED' } },
        select: {
          id: true,
          name: true,
          sku: true,
          stock: true,
          productId: true,
          color: { select: { colorHex: true } },
          images: { orderBy: { sortOrder: 'asc' }, take: 1, select: { url: true } },
          product: { select: { name: true, priceUsd: true, priceBdt: true } },
        },
      }),
      this.checkoutSettings.get(),
      dto.couponCode
        ? this.prisma.coupon.findUnique({ where: { code: dto.couponCode }, include: { product: { select: { name: true } } } })
        : null,
    ]);
    if (variants.length !== quantities.size) throw new BadRequestException('One or more cars in your cart are no longer available');

    const deals = await this.prisma.deal.findMany({
      where: { productId: { in: variants.map((variant) => variant.productId) }, active: true, startsAt: { lte: now }, endsAt: { gt: now } },
      orderBy: { endsAt: 'asc' },
      select: { productId: true, priceUsd: true, priceBdt: true },
    });
    const dealByProduct = new Map<string, (typeof deals)[number]>();
    for (const deal of deals) if (!dealByProduct.has(deal.productId)) dealByProduct.set(deal.productId, deal);

    const lines = variants.map((variant) => {
      const quantity = quantities.get(variant.id)!;
      if (variant.stock < quantity) throw new ConflictException(`${variant.product.name} (${variant.name}) has only ${variant.stock} left`);
      const source = dealByProduct.get(variant.productId) ?? variant.product;
      const unitPrice = dto.currency === 'BDT' ? source.priceBdt : source.priceUsd;
      return { variant, quantity, unitPrice, lineTotal: toDecimal(unitPrice).mul(quantity) };
    });
    const subtotal = lines.reduce((sum, line) => sum.add(line.lineTotal), toDecimal(0));

    let discount = toDecimal(0);
    if (dto.couponCode) {
      if (!coupon) throw new BadRequestException('This coupon code is not valid');
      const usedByCustomer =
        coupon.perUserLimit === null ? 0 : await this.prisma.order.count({ where: { couponId: coupon.id, userId, status: { not: 'CANCELLED' } } });
      const priced = lines.map((line) => ({ productId: line.variant.productId, productName: line.variant.product.name, lineTotal: line.lineTotal }));
      try {
        discount = couponDiscount(coupon, dto.currency, priced, usedByCustomer, now);
      } catch (error) {
        if (error instanceof CouponRejected) throw new BadRequestException(error.message);
        throw error;
      }
    }

    const fee = deliveryFee(settings, dto.currency, subtotal.sub(discount));
    const total = subtotal.sub(discount).add(fee);
    return {
      lines,
      subtotal,
      discount,
      deliveryFee: fee,
      total,
      coupon: dto.couponCode ? coupon : null,
      settings,
      method: dto.paymentMethod ?? 'STRIPE',
      onlineAvailable: toMinorUnits(total, dto.currency) <= STRIPE_MAX_MINOR_AMOUNT,
    };
  }

  /** The checkout summary, priced exactly as placing the order would price it. */
  async quote(user: AuthUser, dto: QuoteOrderDto) {
    const priced = await this.price(user.id, dto);
    const freeOver = dto.currency === 'BDT' ? priced.settings.freeDeliveryOverBdt : priced.settings.freeDeliveryOverUsd;
    return {
      currency: dto.currency,
      itemCount: priced.lines.reduce((sum, line) => sum + line.quantity, 0),
      subtotal: toNumber(priced.subtotal)!,
      discount: toNumber(priced.discount)!,
      deliveryFee: toNumber(priced.deliveryFee)!,
      total: toNumber(priced.total)!,
      coupon: priced.coupon && {
        code: priced.coupon.code,
        description: priced.coupon.description,
        productName: priced.coupon.product?.name ?? null,
      },
      freeDeliveryOver: freeOver,
      paymentMethods: { STRIPE: priced.onlineAvailable, COD: priced.settings.codEnabled },
    };
  }

  /**
   * Places an order: Stripe orders wait for payment, cash-on-delivery orders go straight to
   * processing.
   * - Totals come from price() (database prices, coupon and delivery), never from the client.
   * - Stock is reserved with an atomic conditional decrement, so two buyers can never
   *   both get the last car. A coupon use is claimed the same way, within its limits.
   * - The Idempotency-Key header makes a double-submitted checkout return the same order.
   */
  async create(user: AuthUser, dto: CreateOrderDto, idempotencyKey?: string) {
    if (idempotencyKey) {
      const existing = await this.prisma.order.findUnique({
        where: { userId_idempotencyKey: { userId: user.id, idempotencyKey } },
        select: { id: true },
      });
      if (existing) return this.withCheckout(existing.id);
    }

    const [shipping, priced] = await Promise.all([this.shippingFor(user.id, dto.shipping), this.price(user.id, dto)]);
    const { lines, coupon, method } = priced;
    const symbol = dto.currency === 'BDT' ? '৳' : '$';
    if (method === 'COD' && !priced.settings.codEnabled) {
      throw new BadRequestException('Cash on delivery is not available right now. Please pay online.');
    }
    if (method === 'STRIPE' && !priced.onlineAvailable) {
      throw new BadRequestException(
        `Online payment is limited to ${symbol}999,999.99 per order. ${priced.settings.codEnabled ? 'Choose cash on delivery instead, or contact us.' : 'Please contact us to complete this purchase.'}`,
      );
    }

    const cod = method === 'COD';
    const expiresAt = cod ? null : new Date(Date.now() + this.config.get('CHECKOUT_EXPIRES_MINUTES') * 60_000);
    let createdNow = false;
    let orderId: string;
    try {
      orderId = await this.prisma.$transaction(async (tx) => {
        if (idempotencyKey) {
          // Serialise requests carrying the same key (released automatically at commit), then
          // re-check: a parallel duplicate must get the first order, not a "sold out" error.
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${user.id}:${idempotencyKey}`}, 0))`;
          const existing = await tx.order.findUnique({
            where: { userId_idempotencyKey: { userId: user.id, idempotencyKey } },
            select: { id: true },
          });
          if (existing) return existing.id;
        }
        if (coupon) await this.payments.claimCoupon(tx, coupon.id, coupon.perUserLimit, user.id);
        for (const line of lines) {
          const { count } = await tx.productVariant.updateMany({
            where: { id: line.variant.id, active: true, stock: { gte: line.quantity } },
            data: { stock: { decrement: line.quantity } },
          });
          if (count === 0) throw new ConflictException(`${line.variant.product.name} (${line.variant.name}) just sold out`);
        }
        await syncProductStock(tx, lines.map((line) => line.variant.productId));

        const order = await tx.order.create({
          data: {
            userId: user.id,
            idempotencyKey,
            currency: dto.currency,
            paymentMethod: method,
            // Cash orders need no payment step: they are confirmed and go to fulfilment.
            status: cod ? 'PROCESSING' : 'PENDING',
            subtotal: priced.subtotal,
            discount: priced.discount,
            deliveryFee: priced.deliveryFee,
            total: priced.total,
            couponId: coupon?.id,
            couponCode: coupon?.code,
            itemCount: lines.reduce((sum, line) => sum + line.quantity, 0),
            ...shipping,
            notes: dto.notes,
            expiresAt,
            items: {
              create: lines.map((line) => ({
                productId: line.variant.productId,
                variantId: line.variant.id,
                productName: line.variant.product.name,
                variantName: line.variant.name,
                colorHex: line.variant.color.colorHex,
                imageUrl: line.variant.images[0]?.url,
                sku: line.variant.sku,
                unitPrice: line.unitPrice,
                quantity: line.quantity,
                lineTotal: line.lineTotal,
              })),
            },
            payment: { create: { provider: cod ? 'COD' : 'STRIPE', currency: dto.currency, amount: priced.total } },
          },
          select: { id: true },
        });
        createdNow = true;
        return order.id;
      });
    } catch (error) {
      // Two identical requests raced: return the order the other one created.
      if (idempotencyKey && error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const existing = await this.prisma.order.findUniqueOrThrow({
          where: { userId_idempotencyKey: { userId: user.id, idempotencyKey } },
          select: { id: true },
        });
        return this.withCheckout(existing.id);
      }
      throw error;
    }

    if (createdNow && dto.shipping.saveAddress && !dto.shipping.addressId) {
      // A convenience: a full address book (or any other problem) must not fail the order.
      await this.addresses
        .create(user.id, { ...dto.shipping, recipientName: dto.shipping.name!, phone: dto.shipping.phone!, countryCode: dto.shipping.countryCode!, line1: dto.shipping.line1!, isDefault: false })
        .catch((error: unknown) => this.logger.warn(`Address not saved after order ${orderId}: ${(error as Error).message}`));
    }
    if (createdNow && cod) this.orderMail.notify(orderId, 'CONFIRMED');

    return this.withCheckout(orderId);
  }

  /** Re-opens checkout for an unpaid order: always the same Stripe session. */
  async pay(user: AuthUser, orderId: string) {
    const order = await this.assertOwner(user, orderId);
    if (order.paymentMethod === 'COD') throw new ConflictException('This order is paid in cash on delivery');
    if (order.status === 'CANCELLED') await this.payments.reopenOrder(orderId);
    const checkoutUrl = await this.payments.ensureCheckoutSession(orderId);
    return { checkoutUrl };
  }

  async cancel(user: AuthUser, orderId: string) {
    const order = await this.assertOwner(user, orderId);
    // A cash order can be cancelled until it ships; nothing has been paid yet.
    if (order.paymentMethod === 'COD') {
      if (order.paymentStatus !== 'UNPAID' || order.status !== 'PROCESSING') {
        throw new ConflictException('This order has already shipped, so it can no longer be cancelled. Please contact us.');
      }
      await this.payments.releaseOrder(orderId, 'CANCELLED_BY_CUSTOMER');
      return this.findForUser(user, orderId);
    }
    if (order.paymentStatus !== 'UNPAID' || order.status !== 'PENDING') {
      throw new ConflictException('Only orders awaiting payment can be cancelled. Contact us about paid orders.');
    }
    const result = await this.payments.expireOrCapture(orderId, 'CANCELLED_BY_CUSTOMER');
    if (result === 'paid') throw new ConflictException('This order has just been paid, so it can no longer be cancelled');
    return this.findForUser(user, orderId);
  }

  async listMine(user: AuthUser, query: MyOrdersQueryDto) {
    const where: Prisma.OrderWhereInput = { userId: user.id, status: query.status };
    const [rows, total] = await Promise.all([
      this.prisma.order.findMany({ where, orderBy: { createdAt: 'desc' }, ...skipTake(query), select: orderSelect }),
      this.prisma.order.count({ where }),
    ]);
    return paginated(rows.map(toOrderResponse), total, query);
  }

  /** Owners see their own orders; admins see any. Anyone else gets 404 (no id probing). */
  async findForUser(user: AuthUser, orderId: string) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, ...(user.role !== 'ADMIN' && { userId: user.id }) },
      select: adminOrderSelect,
    });
    if (!order) throw new NotFoundException('Order not found');
    return user.role === 'ADMIN' ? toAdminOrderResponse(order) : toOrderResponse(order);
  }

  /**
   * Used by the page Stripe redirects to. If the webhook has not arrived yet, ask Stripe
   * directly and apply the payment (the same idempotent path the webhook uses).
   */
  async checkoutResult(user: AuthUser, sessionId: string) {
    const payment = await this.prisma.payment.findUnique({
      where: { stripeCheckoutSessionId: sessionId },
      select: { orderId: true, status: true, order: { select: { userId: true } } },
    });
    if (!payment || (payment.order.userId !== user.id && user.role !== 'ADMIN')) throw new NotFoundException('Order not found');
    if (payment.status === 'UNPAID') {
      try {
        const session = await this.stripe.client.checkout.sessions.retrieve(sessionId);
        await this.payments.applyPaidSession(session);
      } catch (error) {
        this.logger.warn(`Could not sync session ${sessionId}: ${(error as Error).message}`);
      }
    }
    return this.findForUser(user, payment.orderId);
  }

  // ───────────── Admin ─────────────

  async adminList(query: AdminOrderQueryDto) {
    const search = query.search?.trim();
    const number = search ? Number(search.replace(/^AS-/i, '')) : NaN;
    const where: Prisma.OrderWhereInput = {
      status: query.status,
      paymentStatus: query.paymentStatus,
      paymentMethod: query.paymentMethod,
      shippingCountry: query.country,
      shippingRegionCode: query.region,
      ...(search && {
        OR: [
          ...(Number.isInteger(number) && number > 0 && number < 2_147_483_647 ? [{ number }] : []),
          { user: { email: { contains: search, mode: 'insensitive' } } },
          { user: { firstName: { contains: search, mode: 'insensitive' } } },
          { user: { lastName: { contains: search, mode: 'insensitive' } } },
          { shippingName: { contains: search, mode: 'insensitive' } },
          { items: { some: { productName: { contains: search, mode: 'insensitive' } } } },
        ],
      }),
    };
    const [rows, total] = await Promise.all([
      this.prisma.order.findMany({ where, orderBy: { createdAt: 'desc' }, ...skipTake(query), select: adminOrderSelect }),
      this.prisma.order.count({ where }),
    ]);
    return paginated(rows.map(toAdminOrderResponse), total, query);
  }

  async adminSummary() {
    const [byStatus, byPayment] = await Promise.all([
      this.prisma.order.groupBy({ by: ['status'], orderBy: { status: 'asc' }, _count: { status: true } }),
      this.prisma.order.groupBy({ by: ['paymentStatus'], orderBy: { paymentStatus: 'asc' }, _count: { paymentStatus: true } }),
    ]);
    const status = Object.fromEntries(byStatus.map((row) => [row.status, row._count.status]));
    const payment = Object.fromEntries(byPayment.map((row) => [row.paymentStatus, row._count.paymentStatus]));
    return {
      total: byStatus.reduce((sum, row) => sum + row._count.status, 0),
      status: { PENDING: 0, PROCESSING: 0, SHIPPED: 0, DELIVERED: 0, CANCELLED: 0, ...status },
      payment: { UNPAID: 0, PAID: 0, FAILED: 0, EXPIRED: 0, REFUNDED: 0, PARTIALLY_REFUNDED: 0, ...payment },
    };
  }

  async updateStatus(orderId: string, status: 'PROCESSING' | 'SHIPPED' | 'DELIVERED') {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: { status: true, paymentStatus: true, paymentMethod: true, items: { select: { productId: true, quantity: true } } },
    });
    if (!order) throw new NotFoundException('Order not found');
    // Cash orders are fulfilled before they are paid: the cash is collected on delivery.
    const cashDue = order.paymentMethod === 'COD' && order.paymentStatus === 'UNPAID';
    if (order.paymentStatus !== 'PAID' && !cashDue) throw new ConflictException('Only paid orders can move through fulfilment');
    if (!NEXT_STATUS[order.status]?.includes(status)) {
      throw new ConflictException(`An order that is ${order.status.toLowerCase()} cannot become ${status.toLowerCase()}`);
    }
    const now = new Date();
    const collected = cashDue && status === 'DELIVERED';
    const count = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.order.updateMany({
        where: { id: orderId, status: order.status, paymentStatus: order.paymentStatus }, // optimistic check against concurrent edits
        data: {
          status,
          ...(status === 'DELIVERED' && { deliveredAt: now }),
          // Delivering a cash order means the cash was collected.
          ...(collected && { paymentStatus: 'PAID', paidAt: now }),
        },
      });
      if (updated.count === 0 || !collected) return updated.count;
      await tx.payment.update({ where: { orderId }, data: { status: 'PAID', paidAt: now } });
      for (const item of order.items) {
        await tx.product.update({ where: { id: item.productId }, data: { soldCount: { increment: item.quantity } } });
      }
      return updated.count;
    });
    if (count === 0) throw new ConflictException('This order was updated by someone else. Refresh and try again.');
    if (status === 'SHIPPED' || status === 'DELIVERED') this.orderMail.notify(orderId, status);
    return this.adminGet(orderId);
  }

  async adminCancel(orderId: string) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId }, select: { paymentStatus: true, status: true, paymentMethod: true } });
    if (!order) throw new NotFoundException('Order not found');
    if (order.paymentMethod === 'COD' && order.paymentStatus === 'UNPAID') {
      // Not delivered yet (or refused at the door): nothing was paid, so just release the car.
      if (order.status === 'DELIVERED' || order.status === 'CANCELLED') throw new ConflictException('This order cannot be cancelled');
      if (await this.payments.releaseOrder(orderId, 'CANCELLED_BY_ADMIN')) this.orderMail.notify(orderId, 'CANCELLED');
      return this.adminGet(orderId);
    }
    if (order.paymentMethod === 'COD' && order.paymentStatus === 'PAID') {
      throw new ConflictException('This order was paid in cash. Refund the customer directly and handle it as a return.');
    }
    if (order.paymentStatus === 'PAID') await this.payments.refundOrder(orderId);
    else if (order.status === 'PENDING') {
      const result = await this.payments.expireOrCapture(orderId, 'CANCELLED_BY_ADMIN');
      if (result === 'released') this.orderMail.notify(orderId, 'CANCELLED');
    }
    else throw new ConflictException('This order cannot be cancelled');
    return this.adminGet(orderId);
  }

  private async withCheckout(orderId: string) {
    const order = await this.prisma.order.findUniqueOrThrow({ where: { id: orderId }, select: orderSelect });
    // Cash orders have no online payment step.
    if (order.paymentMethod === 'COD') return { order: toOrderResponse(order), checkoutUrl: null };
    let checkoutUrl: string | null = null;
    try {
      checkoutUrl = await this.payments.ensureCheckoutSession(orderId);
    } catch (error) {
      // The order (and its reservation) stands; the customer can retry payment from My Orders.
      this.logger.error(`Checkout session for order ${orderId} failed: ${(error as Error).message}`);
    }
    return { order: toOrderResponse(order), checkoutUrl };
  }

  private async assertOwner(user: AuthUser, orderId: string) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId }, select: { userId: true, status: true, paymentStatus: true, paymentMethod: true } });
    if (!order || order.userId !== user.id) throw new NotFoundException('Order not found');
    return order;
  }

  async adminGet(orderId: string) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId }, select: adminOrderSelect });
    if (!order) throw new NotFoundException('Order not found');
    return toAdminOrderResponse(order);
  }
}
