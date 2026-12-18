import { Module } from '@nestjs/common';
import { StripeService } from '../payments/stripe.service';
import { AdminOrdersController, OrdersController, StripeWebhookController } from './orders.controller';
import { OrderPaymentService } from './order-payment.service';
import { OrdersService } from './orders.service';
import { UsersModule } from '../users/users.module';

@Module({
  imports: [UsersModule],
  controllers: [OrdersController, AdminOrdersController, StripeWebhookController],
  providers: [OrdersService, OrderPaymentService, StripeService],
  exports: [OrdersService],
})
export class OrdersModule {}
