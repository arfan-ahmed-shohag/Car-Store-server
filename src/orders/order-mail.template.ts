import type { Currency } from '../generated/prisma/client';
import { escapeHtml } from '../common/html';
import { toNumber, type DecimalLike } from '../common/money';
import type { MailMessage } from '../mail/mail.module';
import { formatOrderNumber } from './order.mapper';

export type OrderMailEvent =
  'CONFIRMED' | 'PAID' | 'SHIPPED' | 'DELIVERED' | 'CANCELLED' | 'REFUNDED';

const COPY: Record<
  OrderMailEvent,
  { subject: string; heading: string; intro: string; showItems: boolean }
> = {
  CONFIRMED: {
    subject: 'Order {n} confirmed: pay on delivery',
    heading: 'Thanks for your order!',
    intro:
      "Your order is confirmed and is now being prepared. You'll pay in cash when the car is delivered. Our team will contact you to arrange delivery. Your invoice is attached to this email.",
    showItems: true,
  },
  PAID: {
    subject: 'Order {n} confirmed: thank you for your payment',
    heading: 'Thanks for your order!',
    intro:
      "We've received your payment and your order is now being prepared. Our team will contact you to arrange delivery. Your invoice is attached to this email.",
    showItems: true,
  },
  SHIPPED: {
    subject: 'Order {n} is on its way',
    heading: 'Your car is on its way',
    intro:
      'Good news: your order has left our facility. Our delivery team will contact you before arrival.',
    showItems: true,
  },
  DELIVERED: {
    subject: 'Order {n} has been delivered',
    heading: 'Enjoy your new car!',
    intro:
      "Your order has been delivered. We'd love to hear what you think: you can leave a review from your account.",
    showItems: false,
  },
  CANCELLED: {
    subject: 'Order {n} has been cancelled',
    heading: 'Your order was cancelled',
    intro:
      'This order has been cancelled and no payment was taken. If this is unexpected, reply to this email or contact us.',
    showItems: true,
  },
  REFUNDED: {
    subject: 'Order {n} cancelled and refunded',
    heading: 'Your refund is on its way',
    intro:
      'This order has been cancelled and the full amount has been refunded to your card. Banks usually take 5 to 10 business days to show it.',
    showItems: true,
  },
};

const SYMBOL: Record<Currency, string> = { USD: '$', BDT: '\u09F3' };

const money = (value: DecimalLike, currency: Currency) =>
  `${SYMBOL[currency]}${(toNumber(value) ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function orderMailMessage(
  order: OrderForMail,
  event: OrderMailEvent,
  clientUrl: string,
): MailMessage {
  const copy = COPY[event];
  const number = formatOrderNumber(order.number);
  const name = order.user.firstName || 'there';
  const link = `${clientUrl}/user/order`;
  const address = [
    order.shippingAddress,
    order.shippingArea,
    order.shippingCity,
    order.shippingRegion,
    order.shippingPostal,
    order.shippingCountry,
  ]
    .filter(Boolean)
    .join(', ');
  const items = order.items.map((item) => ({
    label: `${item.productName} (${item.variantName}) x ${item.quantity}`,
    total: money(item.lineTotal, order.currency),
  }));
  const total = money(order.total, order.currency);
  // Subtotal, coupon and delivery lines, shown only when the order has a discount or a fee.
  const discount = toNumber(order.discount ?? 0) ?? 0;
  const fee = toNumber(order.deliveryFee ?? 0) ?? 0;
  const extras = [
    ...(discount || fee ? [{ label: 'Subtotal', value: money(order.subtotal ?? order.total, order.currency) }] : []),
    ...(discount ? [{ label: `Discount${order.couponCode ? ` (${order.couponCode})` : ''}`, value: `-${money(discount, order.currency)}` }] : []),
    ...(discount || fee ? [{ label: 'Delivery', value: fee ? money(fee, order.currency) : 'Free' }] : []),
  ];
  const cash = order.paymentMethod === 'COD';
  const showAddress = event === 'CONFIRMED' || event === 'PAID' || event === 'SHIPPED';

  const text = [
    `Hi ${name},`,
    '',
    copy.intro,
    '',
    `Order: ${number}`,
    ...(copy.showItems
      ? [
          '',
          ...items.map((item) => `- ${item.label}: ${item.total}`),
          '',
          ...extras.map((extra) => `${extra.label}: ${extra.value}`),
          `Total: ${total}${cash && event !== 'DELIVERED' ? ' (pay in cash on delivery)' : ''}`,
        ]
      : []),
    ...(showAddress
      ? [
          '',
          `Delivering to: ${order.shippingName}, ${order.shippingPhone}`,
          address,
        ]
      : []),
    '',
    `View your order: ${link}`,
    '',
    'AutoSphere',
  ].join('\n');

  const rows = items
    .map(
      (item) => `<tr>
        <td style="padding:10px 0;border-bottom:1px solid #eee5dc;color:#211c18">${escapeHtml(item.label)}</td>
        <td style="padding:10px 0;border-bottom:1px solid #eee5dc;color:#211c18;text-align:right;white-space:nowrap">${escapeHtml(item.total)}</td>
      </tr>`,
    )
    .join('');

  const html = `<!DOCTYPE html>
<html><body style="margin:0;padding:0;background:#f6f2ee">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f2ee;padding:32px 12px">
<tr><td align="center">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:10px;overflow:hidden;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;color:#211c18">
    <tr><td style="background:#1d1916;padding:20px 28px;color:#ffffff;font-size:20px;font-weight:bold;letter-spacing:0.5px">Auto<span style="color:#f57c1f">Sphere</span></td></tr>
    <tr><td style="padding:28px">
      <p style="margin:0 0 6px;color:#f57c1f;font-size:12px;font-weight:bold;letter-spacing:1px;text-transform:uppercase">Order ${escapeHtml(number)}</p>
      <h1 style="margin:0 0 14px;font-size:22px;line-height:1.3">${escapeHtml(copy.heading)}</h1>
      <p style="margin:0 0 6px">Hi ${escapeHtml(name)},</p>
      <p style="margin:0 0 20px;color:#4d4640">${escapeHtml(copy.intro)}</p>
      ${
        copy.showItems
          ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px">${rows}
        ${extras.map((extra) => `<tr><td style="padding:8px 0 0;color:#756e67">${escapeHtml(extra.label)}</td><td style="padding:8px 0 0;color:#756e67;text-align:right">${escapeHtml(extra.value)}</td></tr>`).join('')}
        <tr><td style="padding:12px 0 0;font-weight:bold">Total${cash ? ' <span style="font-weight:normal;color:#756e67">(cash on delivery)</span>' : ''}</td><td style="padding:12px 0 0;font-weight:bold;text-align:right">${escapeHtml(total)}</td></tr>
      </table>`
          : ''
      }
      ${
        showAddress
          ? `<p style="margin:22px 0 0;font-size:13px;color:#756e67"><strong style="color:#211c18">Delivering to</strong><br>${escapeHtml(order.shippingName)}, ${escapeHtml(order.shippingPhone)}<br>${escapeHtml(address)}</p>`
          : ''
      }
      <p style="margin:26px 0 0"><a href="${escapeHtml(link)}" style="display:inline-block;background:#f57c1f;color:#ffffff;padding:12px 22px;border-radius:4px;text-decoration:none;font-weight:bold">View your order</a></p>
    </td></tr>
    <tr><td style="padding:16px 28px;background:#faf8f5;color:#9a918a;font-size:12px">You're receiving this email because you placed an order with AutoSphere.</td></tr>
  </table>
</td></tr>
</table>
</body></html>`;

  return {
    to: order.user.email,
    subject: copy.subject.replace('{n}', number),
    text,
    html,
  };
}

export interface OrderForMail {
  number: number;
  currency: Currency;
  total: DecimalLike;
  subtotal?: DecimalLike;
  discount?: DecimalLike;
  deliveryFee?: DecimalLike;
  couponCode?: string | null;
  paymentMethod?: 'STRIPE' | 'COD';
  shippingName: string;
  shippingPhone: string;
  shippingAddress: string;
  shippingArea: string | null;
  shippingCity: string;
  shippingRegion: string | null;
  shippingPostal: string | null;
  shippingCountry: string;
  user: { email: string; firstName: string };
  items: {
    productName: string;
    variantName: string;
    quantity: number;
    lineTotal: DecimalLike;
  }[];
}
