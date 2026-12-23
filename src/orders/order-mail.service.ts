import { Injectable, Logger } from '@nestjs/common';
import { AppConfig } from '../config/app-config.service';
import { MailService } from '../mail/mail.module';
import { PrismaService } from '../prisma/prisma.service';
import { orderMailMessage, type OrderMailEvent } from './order-mail.template';

export type { OrderMailEvent };

/**
 * Emails customers when their order changes: receipt on payment, then shipped, delivered,
 * cancelled or refunded. Sending never blocks or fails the action that triggered it.
 */
@Injectable()
export class OrderMailService {
  private readonly logger = new Logger(OrderMailService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly config: AppConfig,
  ) {}

  /** Fire and forget: errors are logged, never thrown to the caller. */
  notify(orderId: string, event: OrderMailEvent): void {
    void this.send(orderId, event).catch((error: unknown) => {
      this.logger.error(
        `Could not send the ${event} email for order ${orderId}: ${error instanceof Error ? error.message : String(error)}`,
      );
    });
  }

  private async send(orderId: string, event: OrderMailEvent) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: {
        number: true,
        currency: true,
        subtotal: true,
        discount: true,
        deliveryFee: true,
        couponCode: true,
        paymentMethod: true,
        total: true,
        shippingName: true,
        shippingPhone: true,
        shippingAddress: true,
        shippingArea: true,
        shippingCity: true,
        shippingRegion: true,
        shippingPostal: true,
        shippingCountry: true,
        user: { select: { email: true, firstName: true } },
        items: {
          select: {
            productName: true,
            variantName: true,
            quantity: true,
            lineTotal: true,
          },
        },
      },
    });
    if (!order) return;
    await this.mail.send(
      orderMailMessage(order, event, this.config.get('CLIENT_URL')),
    );
  }
}
