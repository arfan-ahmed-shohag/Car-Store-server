import { Injectable, Logger } from '@nestjs/common';
import { AppConfig } from '../config/app-config.service';
import { MailService } from '../mail/mail.module';
import { PrismaService } from '../prisma/prisma.service';
import { InvoiceService } from './invoice.service';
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
    private readonly invoices: InvoiceService,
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
    const message = orderMailMessage(order, event, this.config.get('CLIENT_URL'));
    // The confirmation emails carry the invoice, so the customer keeps proof of the order.
    if (event === 'PAID' || event === 'CONFIRMED') {
      const invoice = await this.invoices.render(orderId).catch((error: unknown) => {
        this.logger.warn(`Could not attach the invoice for order ${orderId}: ${error instanceof Error ? error.message : String(error)}`);
        return null;
      });
      if (invoice) message.attachments = [{ filename: invoice.fileName, content: invoice.content, contentType: 'application/pdf' }];
    }
    await this.mail.send(message);
  }
}
