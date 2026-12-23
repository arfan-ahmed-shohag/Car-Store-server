import { Module } from '@nestjs/common';
import { StripeService } from '../payments/stripe.service';
import { AdminOrdersController, OrdersController, StripeWebhookController } from './orders.controller';
import { OrderPaymentService } from './order-payment.service';
import { OrdersService } from './orders.service';
import { OrderMailService } from './order-mail.service';
import { UsersModule } from '../users/users.module';
import { AdminCheckoutSettingsController, CheckoutController } from './checkout-settings.controller';
import { CheckoutSettingsService } from './checkout-settings.service';
import { InvoiceController, InvoiceService } from './invoice.service';
import { OrderTrackingController, OrderTrackingService } from './order-tracking';

@Module({
  imports: [UsersModule],
  controllers: [OrderTrackingController, InvoiceController, OrdersController, AdminOrdersController, StripeWebhookController, CheckoutController, AdminCheckoutSettingsController],
  providers: [OrdersService, OrderTrackingService, InvoiceService, OrderPaymentService, OrderMailService, StripeService, CheckoutSettingsService],
  exports: [OrdersService],
})
export class OrdersModule {}
