import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import { CurrentUser, Public, ResponseMessage, Roles, type AuthUser } from '../common/decorators';
import { StripeService } from '../payments/stripe.service';
import { AdminOrderQueryDto, CheckoutResultQueryDto, CreateOrderDto, MyOrdersQueryDto, QuoteOrderDto, UpdateOrderStatusDto } from './dto/order.dto';
import { OrderPaymentService } from './order-payment.service';
import { OrdersService } from './orders.service';

const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9_-]{8,100}$/;

@Controller('orders')
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  /** Send a fresh `Idempotency-Key` (e.g. a UUID) per checkout attempt; repeats return the same order. */
  @Post()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ResponseMessage('Order placed')
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateOrderDto, @Headers('idempotency-key') idempotencyKey?: string) {
    if (idempotencyKey !== undefined && !IDEMPOTENCY_KEY_RE.test(idempotencyKey)) {
      throw new BadRequestException('Invalid Idempotency-Key header');
    }
    return this.orders.create(user, dto, idempotencyKey);
  }

  /** The checkout summary (subtotal, coupon discount, delivery, total), priced by the server. */
  @Post('quote')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  quote(@CurrentUser() user: AuthUser, @Body() dto: QuoteOrderDto) {
    return this.orders.quote(user, dto);
  }

  @Get('my')
  mine(@CurrentUser() user: AuthUser, @Query() query: MyOrdersQueryDto) {
    return this.orders.listMine(user, query);
  }

  @Get('checkout-result')
  checkoutResult(@CurrentUser() user: AuthUser, @Query() query: CheckoutResultQueryDto) {
    return this.orders.checkoutResult(user, query.session_id);
  }

  @Get(':id')
  findOne(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.orders.findForUser(user, id);
  }

  @Post(':id/pay')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  pay(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.orders.pay(user, id);
  }

  @Post(':id/cancel')
  @ResponseMessage('Your order has been cancelled')
  cancel(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.orders.cancel(user, id);
  }
}

@Controller('admin/orders')
@Roles('ADMIN')
export class AdminOrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Get()
  list(@Query() query: AdminOrderQueryDto) {
    return this.orders.adminList(query);
  }

  @Get('summary')
  summary() {
    return this.orders.adminSummary();
  }

  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.orders.adminGet(id);
  }

  @Patch(':id/status')
  @ResponseMessage('Order status updated')
  updateStatus(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateOrderStatusDto) {
    return this.orders.updateStatus(id, dto.status);
  }

  /** Unpaid: closes checkout and releases stock. Paid: refunds through Stripe, then releases stock. */
  @Post(':id/cancel')
  @ResponseMessage('Order cancelled')
  cancel(@Param('id', ParseUUIDPipe) id: string) {
    return this.orders.adminCancel(id);
  }
}

@Controller('payments/stripe')
export class StripeWebhookController {
  constructor(
    private readonly stripe: StripeService,
    private readonly payments: OrderPaymentService,
  ) {}

  /** Stripe calls this. The signature is checked against the raw body before anything else. */
  @Public()
  @SkipThrottle()
  @Post('webhook')
  @HttpCode(HttpStatus.OK)
  async webhook(@Req() req: RawBodyRequest<Request>, @Headers('stripe-signature') signature?: string) {
    const event = this.stripe.constructWebhookEvent(req.rawBody, signature);
    const processed = await this.payments.handleEvent(event);
    return { received: true, duplicate: !processed };
  }
}
