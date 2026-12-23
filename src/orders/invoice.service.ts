import { ConflictException, Controller, Get, Injectable, NotFoundException, Param, ParseUUIDPipe, StreamableFile } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';
import { CurrentUser, Roles, type AuthUser } from '../common/decorators';
import { toNumber } from '../common/money';
import { PrismaService } from '../prisma/prisma.service';
import { hasInvoice, invoiceFileName, renderInvoice, type InvoiceData } from './invoice';
import { formatOrderNumber } from './order.mapper';

const invoiceSelect = {
  userId: true,
  number: true,
  status: true,
  paymentStatus: true,
  paymentMethod: true,
  currency: true,
  subtotal: true,
  discount: true,
  deliveryFee: true,
  total: true,
  couponCode: true,
  createdAt: true,
  paidAt: true,
  shippingName: true,
  shippingPhone: true,
  shippingAddress: true,
  shippingArea: true,
  shippingCity: true,
  shippingRegion: true,
  shippingPostal: true,
  shippingCountry: true,
  items: {
    orderBy: { id: 'asc' },
    select: { productName: true, variantName: true, sku: true, unitPrice: true, quantity: true, lineTotal: true },
  },
  payment: { select: { amountRefunded: true, stripePaymentIntentId: true } },
  user: { select: { firstName: true, lastName: true, email: true, phoneNumber: true } },
} as const satisfies Prisma.OrderSelect;

type InvoiceRow = Prisma.OrderGetPayload<{ select: typeof invoiceSelect }>;

const countryName = (code: string) => {
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
};

function toInvoiceData(order: InvoiceRow): InvoiceData {
  const place = [order.shippingArea, order.shippingCity, order.shippingRegion].filter(Boolean).join(', ');
  return {
    orderNumber: formatOrderNumber(order.number),
    status: order.status,
    paymentStatus: order.paymentStatus,
    paymentMethod: order.paymentMethod,
    currency: order.currency,
    subtotal: toNumber(order.subtotal)!,
    discount: toNumber(order.discount)!,
    deliveryFee: toNumber(order.deliveryFee)!,
    total: toNumber(order.total)!,
    amountRefunded: toNumber(order.payment?.amountRefunded) ?? 0,
    couponCode: order.couponCode,
    createdAt: order.createdAt,
    paidAt: order.paidAt,
    paymentReference: order.payment?.stripePaymentIntentId ?? null,
    customer: {
      name: `${order.user.firstName} ${order.user.lastName}`.trim(),
      email: order.user.email,
      phone: order.user.phoneNumber,
    },
    shipping: {
      name: order.shippingName,
      phone: order.shippingPhone,
      lines: [order.shippingAddress, [place, order.shippingPostal].filter(Boolean).join(' '), countryName(order.shippingCountry)].filter(Boolean),
    },
    items: order.items.map((item) => ({
      name: item.productName,
      variant: item.variantName,
      sku: item.sku,
      quantity: item.quantity,
      unitPrice: toNumber(item.unitPrice)!,
      lineTotal: toNumber(item.lineTotal)!,
    })),
  };
}

export interface InvoiceFile {
  fileName: string;
  content: Buffer;
}

@Injectable()
export class InvoiceService {
  constructor(private readonly prisma: PrismaService) {}

  /** The invoice PDF, or null while there is none (an online order that was never paid). */
  async render(orderId: string): Promise<InvoiceFile | null> {
    const order = await this.prisma.order.findUnique({ where: { id: orderId }, select: invoiceSelect });
    if (!order || !hasInvoice(order)) return null;
    return { fileName: invoiceFileName(formatOrderNumber(order.number)), content: await renderInvoice(toInvoiceData(order)) };
  }

  /** Customers get only their own orders' invoices; admins get any. */
  async download(orderId: string, user?: AuthUser): Promise<StreamableFile> {
    const owner = await this.prisma.order.findUnique({ where: { id: orderId }, select: { userId: true } });
    if (!owner || (user && owner.userId !== user.id)) throw new NotFoundException('Order not found');
    const file = await this.render(orderId);
    if (!file) throw new ConflictException('There is no invoice for this order: it was not paid, or it was cancelled before payment.');
    return new StreamableFile(file.content, {
      type: 'application/pdf',
      disposition: `attachment; filename="${file.fileName}"`,
      length: file.content.length,
    });
  }
}

@Controller()
export class InvoiceController {
  constructor(private readonly invoices: InvoiceService) {}

  @Get('orders/:id/invoice')
  mine(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.invoices.download(id, user);
  }

  @Get('admin/orders/:id/invoice')
  @Roles('ADMIN')
  admin(@Param('id', ParseUUIDPipe) id: string) {
    return this.invoices.download(id);
  }
}
