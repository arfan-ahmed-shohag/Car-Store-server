import { Controller, Injectable, NotFoundException, BadRequestException, Post, Body, HttpCode, HttpStatus } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Transform } from 'class-transformer';
import { IsEmail, IsString, MaxLength, MinLength } from 'class-validator';
import type { Prisma } from '../generated/prisma/client';
import { normaliseEmail, PHONE_RULE, trim } from '../auth/dto/auth.dto';
import { Public } from '../common/decorators';
import { toNumber } from '../common/money';
import { PrismaService } from '../prisma/prisma.service';
import { normalisePhone } from '../users/phone';
import { formatOrderNumber } from './order.mapper';

export class TrackOrderDto {
  /** An order number ("AS-1024" or "1024") or the phone number on the order or account. */
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(40)
  query: string;

  /** The account email: order numbers are sequential, so a number alone must not reveal an order. */
  @Transform(normaliseEmail) @IsEmail() @MaxLength(254)
  email: string;
}

const ORDER_NUMBER_RE = /^(?:AS[-\s]?)?(\d{1,9})$/i;
/** A phone search lists at most this many orders, newest first. */
const MAX_TRACKED = 10;
const NOT_FOUND = "We couldn't find an order with these details. Check the order number or phone number and the email.";

/** What tracking shows: progress and items, not the full address or payment details. */
const trackingSelect = {
  number: true,
  status: true,
  paymentStatus: true,
  paymentMethod: true,
  currency: true,
  total: true,
  itemCount: true,
  shippingCity: true,
  shippingArea: true,
  shippingRegion: true,
  expiresAt: true,
  createdAt: true,
  paidAt: true,
  updatedAt: true,
  deliveredAt: true,
  cancelledAt: true,
  items: {
    orderBy: { id: 'asc' },
    select: { productName: true, variantName: true, colorHex: true, imageUrl: true, quantity: true, product: { select: { slug: true } } },
  },
} as const satisfies Prisma.OrderSelect;

type TrackingRow = Prisma.OrderGetPayload<{ select: typeof trackingSelect }>;

const toTracking = (order: TrackingRow) => ({
  number: formatOrderNumber(order.number),
  status: order.status,
  paymentStatus: order.paymentStatus,
  paymentMethod: order.paymentMethod,
  currency: order.currency,
  total: toNumber(order.total)!,
  itemCount: order.itemCount,
  destination: [order.shippingArea, order.shippingCity, order.shippingRegion].filter(Boolean).join(', '),
  expiresAt: order.expiresAt,
  createdAt: order.createdAt,
  paidAt: order.paidAt,
  // The shipping time isn't stored yet: while an order is SHIPPED, its last update is when it shipped.
  shippedAt: order.status === 'SHIPPED' ? order.updatedAt : null,
  deliveredAt: order.deliveredAt,
  cancelledAt: order.cancelledAt,
  items: order.items.map((item) => ({
    name: item.productName,
    variantName: item.variantName,
    color: item.colorHex,
    image: item.imageUrl,
    quantity: item.quantity,
    productSlug: item.product.slug,
  })),
});

@Injectable()
export class OrderTrackingService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Finds orders by number, or by the phone number on the order or the account. The email must
   * belong to the customer who placed them; every miss gives the same answer, so the endpoint
   * can't be used to learn which emails, numbers or phones exist.
   */
  async track(dto: TrackOrderDto) {
    const number = ORDER_NUMBER_RE.exec(dto.query);
    const phone = number ? null : normalisePhone({ value: dto.query });
    if (!number && (typeof phone !== 'string' || !PHONE_RULE.test(phone))) {
      throw new BadRequestException('Enter an order number (like AS-1024) or the phone number used for the order');
    }
    const user = await this.prisma.user.findUnique({ where: { email: dto.email }, select: { id: true, phoneNumber: true } });
    if (!user) throw new NotFoundException(NOT_FOUND);

    let where: Prisma.OrderWhereInput;
    if (number) where = { userId: user.id, number: Number(number[1]) };
    // The account's own phone finds all of its orders; any other number only orders shipped to it.
    else if (phone === user.phoneNumber) where = { userId: user.id };
    else where = { userId: user.id, shippingPhone: phone as string };

    const orders = await this.prisma.order.findMany({ where, orderBy: { createdAt: 'desc' }, take: MAX_TRACKED, select: trackingSelect });
    if (orders.length === 0) throw new NotFoundException(NOT_FOUND);
    return orders.map(toTracking);
  }
}

@Controller('orders')
export class OrderTrackingController {
  constructor(private readonly tracking: OrderTrackingService) {}

  @Public()
  @Post('track')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  track(@Body() dto: TrackOrderDto) {
    return this.tracking.track(dto);
  }
}
