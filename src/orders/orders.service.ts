import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma, type OrderStatus } from '../generated/prisma/client';
import type { AuthUser } from '../common/decorators';
import { AppConfig } from '../config/app-config.service';
import { STRIPE_MAX_MINOR_AMOUNT, toDecimal, toMinorUnits } from '../common/money';
import { paginated, skipTake } from '../common/pagination';
import { PrismaService } from '../prisma/prisma.service';
import { StripeService } from '../payments/stripe.service';
import { syncProductStock } from '../products/stock';
import { AdminOrderQueryDto, CreateOrderDto, MyOrdersQueryDto } from './dto/order.dto';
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
  ) {}

  /**
   * Creates an order and its Stripe checkout.
   * - Prices come from the database (and any running deal), never from the client.
   * - Stock is reserved with an atomic conditional decrement, so two buyers can never
   *   both get the last car.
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

    const quantities = new Map<string, number>();
    for (const item of dto.items) quantities.set(item.variantId, (quantities.get(item.variantId) ?? 0) + item.quantity);

    const variants = await this.prisma.productVariant.findMany({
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
    });
    if (variants.length !== quantities.size) throw new BadRequestException('One or more cars in your cart are no longer available');

    const now = new Date();
    const deals = await this.prisma.deal.findMany({
      where: { productId: { in: variants.map((variant) => variant.productId) }, active: true, startsAt: { lte: now }, endsAt: { gt: now } },
      orderBy: { endsAt: 'asc' },
      select: { productId: true, priceUsd: true, priceBdt: true },
    });
    const dealByProduct = new Map(deals.map((deal) => [deal.productId, deal]));

    const lines = variants.map((variant) => {
      const quantity = quantities.get(variant.id)!;
      if (variant.stock < quantity) throw new ConflictException(`${variant.product.name} (${variant.name}) has only ${variant.stock} left`);
      const deal = dealByProduct.get(variant.productId);
      const source = deal ?? variant.product;
      const unitPrice = dto.currency === 'BDT' ? source.priceBdt : source.priceUsd;
      return { variant, quantity, unitPrice, lineTotal: toDecimal(unitPrice).mul(quantity) };
    });
    const total = lines.reduce((sum, line) => sum.add(line.lineTotal), toDecimal(0));
    if (toMinorUnits(total, dto.currency) > STRIPE_MAX_MINOR_AMOUNT) {
      throw new BadRequestException(
        `Online payment is limited to ${dto.currency === 'BDT' ? '৳' : '$'}999,999.99 per order. Please contact us to complete this purchase.`,
      );
    }

    const expiresAt = new Date(Date.now() + this.config.get('CHECKOUT_EXPIRES_MINUTES') * 60_000);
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
            subtotal: total,
            total,
            itemCount: lines.reduce((sum, line) => sum + line.quantity, 0),
            shippingName: dto.shipping.name,
            shippingPhone: dto.shipping.phone,
            shippingAddress: dto.shipping.address,
            shippingCity: dto.shipping.city,
            shippingPostal: dto.shipping.postalCode,
            shippingCountry: dto.shipping.country ?? 'BD',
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
            payment: { create: { currency: dto.currency, amount: total } },
          },
          select: { id: true },
        });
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

    return this.withCheckout(orderId);
  }

  /** Re-opens checkout for an unpaid order: always the same Stripe session. */
  async pay(user: AuthUser, orderId: string) {
    const order = await this.assertOwner(user, orderId);
    if (order.status === 'CANCELLED') await this.payments.reopenOrder(orderId);
    const checkoutUrl = await this.payments.ensureCheckoutSession(orderId);
    return { checkoutUrl };
  }

  async cancel(user: AuthUser, orderId: string) {
    const order = await this.assertOwner(user, orderId);
    if (order.paymentStatus !== 'UNPAID' || order.status !== 'PENDING') {
      throw new ConflictException('Only orders awaiting payment can be cancelled. Contact us about paid orders.');
    }
    const result = await this.payments.expireOrCapture(orderId, 'CANCELLED_BY_CUSTOMER');
    if (result === 'paid') throw new ConflictException('This order has just been paid, so it can no longer be cancelled');
    return this.findForUser(user, orderId);
  }

  async listMine(user: AuthUser, query: MyOrdersQueryDto) {
    const where: Prisma.OrderWhereInput = { userId: user.id, status: query.status };
    const [rows, total] = await this.prisma.$transaction([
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
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.order.findMany({ where, orderBy: { createdAt: 'desc' }, ...skipTake(query), select: adminOrderSelect }),
      this.prisma.order.count({ where }),
    ]);
    return paginated(rows.map(toAdminOrderResponse), total, query);
  }

  async adminSummary() {
    const [byStatus, byPayment] = await this.prisma.$transaction([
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
    const order = await this.prisma.order.findUnique({ where: { id: orderId }, select: { status: true, paymentStatus: true } });
    if (!order) throw new NotFoundException('Order not found');
    if (order.paymentStatus !== 'PAID') throw new ConflictException('Only paid orders can move through fulfilment');
    if (!NEXT_STATUS[order.status]?.includes(status)) {
      throw new ConflictException(`An order that is ${order.status.toLowerCase()} cannot become ${status.toLowerCase()}`);
    }
    const { count } = await this.prisma.order.updateMany({
      where: { id: orderId, status: order.status }, // optimistic check against concurrent edits
      data: { status, ...(status === 'DELIVERED' && { deliveredAt: new Date() }) },
    });
    if (count === 0) throw new ConflictException('This order was updated by someone else. Refresh and try again.');
    return this.adminGet(orderId);
  }

  async adminCancel(orderId: string) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId }, select: { paymentStatus: true, status: true } });
    if (!order) throw new NotFoundException('Order not found');
    if (order.paymentStatus === 'PAID') await this.payments.refundOrder(orderId);
    else if (order.status === 'PENDING') await this.payments.expireOrCapture(orderId, 'CANCELLED_BY_ADMIN');
    else throw new ConflictException('This order cannot be cancelled');
    return this.adminGet(orderId);
  }

  private async withCheckout(orderId: string) {
    let checkoutUrl: string | null = null;
    try {
      checkoutUrl = await this.payments.ensureCheckoutSession(orderId);
    } catch (error) {
      // The order (and its reservation) stands; the customer can retry payment from My Orders.
      this.logger.error(`Checkout session for order ${orderId} failed: ${(error as Error).message}`);
    }
    const order = await this.prisma.order.findUniqueOrThrow({ where: { id: orderId }, select: orderSelect });
    return { order: toOrderResponse(order), checkoutUrl };
  }

  private async assertOwner(user: AuthUser, orderId: string) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId }, select: { userId: true, status: true, paymentStatus: true } });
    if (!order || order.userId !== user.id) throw new NotFoundException('Order not found');
    return order;
  }

  async adminGet(orderId: string) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId }, select: adminOrderSelect });
    if (!order) throw new NotFoundException('Order not found');
    return toAdminOrderResponse(order);
  }
}
