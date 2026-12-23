import type { Currency } from '../generated/prisma/client';
import { escapeHtml } from '../common/html';
import { toNumber, type DecimalLike } from '../common/money';
import { BRAND } from '../common/brand';
import { emailPanel, emailParagraph, emailProgress, renderEmail } from '../mail/mail-layout';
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

  const C = BRAND.colors;
  const cell = 'padding:10px 0;border-bottom:1px solid ' + C.border;
  const itemRows = order.items
    .map(
      (item) => `<tr>
        <td style="${cell};font-size:14px;color:${C.text}"><strong style="font-weight:600">${escapeHtml(item.productName)}</strong><br><span style="font-size:12px;color:${C.muted}">${escapeHtml(item.variantName)} &middot; Qty ${item.quantity}</span></td>
        <td style="${cell};font-size:14px;color:${C.text};text-align:right;white-space:nowrap;vertical-align:top">${escapeHtml(money(item.lineTotal, order.currency))}</td>
      </tr>`,
    )
    .join('');
  const extraRows = extras
    .map(
      (extra) => `<tr><td style="padding:10px 0 0;font-size:14px;color:${C.muted}">${escapeHtml(extra.label)}</td><td style="padding:10px 0 0;font-size:14px;text-align:right;color:${extra.value.startsWith('-') ? '#15803d' : C.text}">${escapeHtml(extra.value)}</td></tr>`,
    )
    .join('');
  const totalLabel = cash && (event === 'CONFIRMED' || event === 'SHIPPED') ? 'To pay on delivery' : 'Total';
  const summary = emailPanel(
    'Order summary',
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${itemRows}${extraRows}
      <tr><td style="padding:14px 0 2px;font-size:16px;font-weight:600;color:${C.text}">${totalLabel}</td><td style="padding:14px 0 2px;font-size:18px;font-weight:600;text-align:right;color:${C.accent}">${escapeHtml(total)}</td></tr>
    </table>`,
  );
  const delivery = emailPanel(
    'Delivering to',
    `<p style="margin:0;font-size:14px;line-height:1.7;color:${C.text}"><strong style="font-weight:600">${escapeHtml(order.shippingName)}</strong> &middot; ${escapeHtml(order.shippingPhone)}<br><span style="color:${C.muted}">${escapeHtml(address)}</span></p>`,
  );
  const reached: Partial<Record<OrderMailEvent, number>> = { CONFIRMED: 1, PAID: 1, SHIPPED: 2, DELIVERED: 3 };
  const step = reached[event];

  const html = renderEmail({
    clientUrl,
    preheader: copy.intro,
    eyebrow: `Order ${number}`,
    heading: copy.heading,
    body: [
      step === undefined ? '' : emailProgress(step),
      emailParagraph(`Hi ${name},`),
      emailParagraph(copy.intro),
      copy.showItems ? summary : '',
      showAddress ? delivery : '',
    ].join(''),
    cta: event === 'DELIVERED' ? { label: 'Write a review', href: `${clientUrl}/user/review` } : { label: 'View your order', href: link },
    reason: "You're receiving this email because you placed an order with AutoSphere.",
  });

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
