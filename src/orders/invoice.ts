import PDFDocument from 'pdfkit';

/** The seller block on every invoice (the same details as the storefront footer). */
export const SELLER = {
  name: 'AutoSphere',
  tagline: 'Drive better. Live safer.',
  address: '12/B, Dhanmondi, Dhaka 1209, Bangladesh',
  phone: '01762915294',
  email: 'arfan.exprovia@gmail.com',
} as const;

export interface InvoiceData {
  orderNumber: string;
  status: string;
  paymentStatus: string;
  paymentMethod: 'STRIPE' | 'COD';
  currency: 'USD' | 'BDT';
  subtotal: number;
  discount: number;
  deliveryFee: number;
  total: number;
  amountRefunded: number;
  couponCode: string | null;
  createdAt: Date;
  paidAt: Date | null;
  paymentReference: string | null;
  customer: { name: string; email: string; phone: string | null };
  shipping: { name: string; phone: string; lines: string[] };
  items: { name: string; variant: string; sku: string; quantity: number; unitPrice: number; lineTotal: number }[];
}

/**
 * An invoice exists once money changed hands or is owed: the order was paid (online or in
 * cash), or it is a cash-on-delivery order that is still going ahead.
 */
export const hasInvoice = (order: { paymentMethod: string; status: string; paidAt: Date | null }) =>
  order.paidAt !== null || (order.paymentMethod === 'COD' && order.status !== 'CANCELLED');

export const invoiceNumber = (orderNumber: string) => `INV-${orderNumber}`;
export const invoiceFileName = (orderNumber: string) => `AutoSphere-Invoice-${orderNumber}.pdf`;

const COLORS = {
  text: '#211c18',
  muted: '#756e67',
  border: '#e9e3dc',
  soft: '#faf6f2',
  brand: '#f57c1f',
  success: '#15803d',
  danger: '#dc2626',
  neutral: '#57534e',
};

/** The built-in PDF fonts have no "৳", so taka amounts are written "BDT". */
export function invoiceMoney(amount: number, currency: 'USD' | 'BDT') {
  const value = amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return currency === 'USD' ? `$${value}` : `BDT ${value}`;
}

const formatDate = (date: Date) =>
  date.toLocaleDateString('en-US', { timeZone: 'Asia/Dhaka', year: 'numeric', month: 'short', day: 'numeric' });

function stamp(data: InvoiceData): { label: string; color: string } {
  if (data.paymentStatus === 'REFUNDED') return { label: 'REFUNDED', color: COLORS.danger };
  if (data.paymentStatus === 'PARTIALLY_REFUNDED') return { label: 'PARTLY REFUNDED', color: COLORS.danger };
  if (data.status === 'CANCELLED') return { label: 'CANCELLED', color: COLORS.neutral };
  if (data.paymentStatus === 'PAID') return { label: 'PAID', color: COLORS.success };
  return { label: 'PAY ON DELIVERY', color: COLORS.brand };
}

/** Renders an A4 invoice. Long orders continue on further pages with the table header repeated. */
export function renderInvoice(data: InvoiceData): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    margin: 48,
    bufferPages: true,
    info: { Title: `Invoice ${invoiceNumber(data.orderNumber)}`, Author: SELLER.name, Subject: `Order ${data.orderNumber}` },
  });
  const chunks: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const left = 48;
  const right = doc.page.width - 48;
  const width = right - left;
  const bottom = doc.page.height - 72;
  const money = (amount: number) => invoiceMoney(amount, data.currency);

  // ── Header ──
  doc.rect(0, 0, doc.page.width, 6).fill(COLORS.brand);
  doc.font('Helvetica-Bold').fontSize(24).fillColor(COLORS.brand).text('AUTO', left, 44, { continued: true }).fillColor(COLORS.text).text('SPHERE');
  doc.font('Helvetica').fontSize(8).fillColor(COLORS.muted).text(SELLER.tagline.toUpperCase(), left, 72, { characterSpacing: 1.5 });

  doc.font('Helvetica-Bold').fontSize(22).fillColor(COLORS.text).text('INVOICE', left, 42, { width, align: 'right' });
  doc.font('Helvetica').fontSize(10).fillColor(COLORS.muted).text(invoiceNumber(data.orderNumber), left, 68, { width, align: 'right' });

  const badge = stamp(data);
  doc.font('Helvetica-Bold').fontSize(8);
  const badgeWidth = doc.widthOfString(badge.label, { characterSpacing: 1 }) + 18;
  doc.roundedRect(right - badgeWidth, 84, badgeWidth, 18, 9).fillOpacity(0.12).fill(badge.color).fillOpacity(1);
  doc.fillColor(badge.color).text(badge.label, right - badgeWidth, 89, { width: badgeWidth, align: 'center', characterSpacing: 1 });

  // ── Key facts ──
  let y = 124;
  doc.moveTo(left, y).lineTo(right, y).lineWidth(1).strokeColor(COLORS.border).stroke();
  y += 14;
  const facts: [string, string][] = [
    ['Invoice date', formatDate(data.paidAt ?? data.createdAt)],
    ['Order number', data.orderNumber],
    ['Order date', formatDate(data.createdAt)],
    ['Payment', data.paymentMethod === 'COD' ? 'Cash on delivery' : 'Card (Stripe)'],
  ];
  const factWidth = width / facts.length;
  facts.forEach(([label, value], index) => {
    const x = left + index * factWidth;
    doc.font('Helvetica').fontSize(8).fillColor(COLORS.muted).text(label.toUpperCase(), x, y, { width: factWidth - 10, characterSpacing: 0.8 });
    doc.font('Helvetica-Bold').fontSize(10).fillColor(COLORS.text).text(value, x, y + 13, { width: factWidth - 10 });
  });
  y += 44;
  doc.moveTo(left, y).lineTo(right, y).strokeColor(COLORS.border).stroke();

  // ── From / Bill to / Ship to ──
  y += 18;
  const blocks: [string, string[]][] = [
    ['From', [SELLER.name, SELLER.address, SELLER.phone, SELLER.email]],
    ['Bill to', [data.customer.name, data.customer.email, ...(data.customer.phone ? [data.customer.phone] : [])]],
    ['Ship to', [data.shipping.name, ...data.shipping.lines, data.shipping.phone]],
  ];
  const blockWidth = width / 3;
  let blocksEnd = y;
  blocks.forEach(([title, lines], index) => {
    const x = left + index * blockWidth;
    doc.font('Helvetica').fontSize(8).fillColor(COLORS.muted).text(title.toUpperCase(), x, y, { width: blockWidth - 14, characterSpacing: 0.8 });
    doc.font('Helvetica-Bold').fontSize(10).fillColor(COLORS.text).text(lines[0], x, y + 14, { width: blockWidth - 14 });
    doc.font('Helvetica').fontSize(9).fillColor(COLORS.neutral);
    for (const line of lines.slice(1)) doc.text(line, { width: blockWidth - 14, lineGap: 2 });
    blocksEnd = Math.max(blocksEnd, doc.y);
  });

  // ── Items ──
  const columns = { item: left + 10, qty: left + width * 0.55, unit: left + width * 0.63, amount: left + width * 0.81 };
  const qtyWidth = width * 0.08;
  const priceWidth = width * 0.17;
  const tableHeader = (top: number) => {
    doc.rect(left, top, width, 24).fill(COLORS.soft);
    doc.font('Helvetica-Bold').fontSize(8).fillColor(COLORS.muted);
    doc.text('ITEM', columns.item, top + 8, { characterSpacing: 0.8 });
    doc.text('QTY', columns.qty, top + 8, { width: qtyWidth, align: 'right', characterSpacing: 0.8 });
    doc.text('UNIT PRICE', columns.unit, top + 8, { width: priceWidth, align: 'right', characterSpacing: 0.8 });
    doc.text('AMOUNT', columns.amount, top + 8, { width: priceWidth - 10, align: 'right', characterSpacing: 0.8 });
    return top + 24;
  };
  y = tableHeader(blocksEnd + 22);
  for (const item of data.items) {
    if (y + 40 > bottom) {
      doc.addPage();
      y = tableHeader(48);
    }
    const nameWidth = columns.qty - columns.item - 12;
    doc.font('Helvetica-Bold').fontSize(10).fillColor(COLORS.text).text(item.name, columns.item, y + 9, { width: nameWidth });
    doc.font('Helvetica').fontSize(8).fillColor(COLORS.muted).text([item.variant, `SKU ${item.sku}`].filter(Boolean).join('  ·  '), columns.item, doc.y + 2, { width: nameWidth });
    const rowEnd = Math.max(doc.y + 9, y + 40);
    doc.font('Helvetica').fontSize(10).fillColor(COLORS.text);
    doc.text(String(item.quantity), columns.qty, y + 9, { width: qtyWidth, align: 'right' });
    doc.text(money(item.unitPrice), columns.unit, y + 9, { width: priceWidth, align: 'right' });
    doc.font('Helvetica-Bold').text(money(item.lineTotal), columns.amount, y + 9, { width: priceWidth - 10, align: 'right' });
    y = rowEnd;
    doc.moveTo(left, y).lineTo(right, y).strokeColor(COLORS.border).stroke();
  }

  // ── Totals ──
  const totals: [string, string, string?][] = [
    ['Subtotal', money(data.subtotal)],
    ...(data.discount > 0 ? [[data.couponCode ? `Discount (${data.couponCode})` : 'Discount', `-${money(data.discount)}`, COLORS.success] as [string, string, string]] : []),
    ['Delivery', data.deliveryFee > 0 ? money(data.deliveryFee) : 'Free'],
  ];
  const cashDue = data.paymentMethod === 'COD' && data.paymentStatus === 'UNPAID' && data.status !== 'CANCELLED';
  const settled: [string, string, string?][] = [];
  if (cashDue) settled.push(['Amount due on delivery', money(data.total), COLORS.brand]);
  else if (data.paidAt) settled.push(['Amount paid', money(data.total)]);
  if (data.amountRefunded > 0) settled.push(['Refunded', `-${money(data.amountRefunded)}`, COLORS.danger]);

  const needed = 20 + totals.length * 18 + 34 + settled.length * 18 + 110;
  if (y + needed > bottom) {
    doc.addPage();
    y = 48;
  }
  const labelX = left + width * 0.5;
  const labelWidth = width * 0.3;
  const valueX = labelX + labelWidth;
  const valueWidth = right - valueX - 10;
  y += 16;
  for (const [label, value, color] of totals) {
    doc.font('Helvetica').fontSize(10).fillColor(COLORS.muted).text(label, labelX, y, { width: labelWidth });
    doc.fillColor(color ?? COLORS.text).text(value, valueX, y, { width: valueWidth, align: 'right' });
    y += 18;
  }
  y += 4;
  doc.rect(labelX - 10, y, right - labelX + 10, 30).fill(COLORS.soft);
  doc.font('Helvetica-Bold').fontSize(12).fillColor(COLORS.text).text('Total', labelX, y + 9, { width: labelWidth });
  doc.fillColor(COLORS.brand).text(money(data.total), valueX, y + 9, { width: valueWidth, align: 'right' });
  y += 40;
  for (const [label, value, color] of settled) {
    doc.font('Helvetica').fontSize(10).fillColor(COLORS.muted).text(label, labelX, y, { width: labelWidth });
    doc.font('Helvetica-Bold').fillColor(color ?? COLORS.text).text(value, valueX, y, { width: valueWidth, align: 'right' });
    y += 18;
  }

  // ── Payment note ──
  y += 14;
  const note = cashDue
    ? `Please pay ${money(data.total)} in cash when your car is delivered. Check the car and its papers before you pay.`
    : data.paidAt
      ? `Paid by ${data.paymentMethod === 'COD' ? 'cash on delivery' : 'card through Stripe'} on ${formatDate(data.paidAt)}.${data.paymentReference ? ` Payment reference: ${data.paymentReference}.` : ''}`
      : 'This order was cancelled before payment. Nothing is due.';
  doc.font('Helvetica-Bold').fontSize(9).fillColor(COLORS.text).text('Payment', left, y);
  doc.font('Helvetica').fontSize(9).fillColor(COLORS.neutral).text(note, left, doc.y + 3, { width: width * 0.62, lineGap: 2 });
  doc.font('Helvetica-Bold').fontSize(9).fillColor(COLORS.text).text('Thank you for choosing AutoSphere!', left, doc.y + 12);
  doc.font('Helvetica').fontSize(9).fillColor(COLORS.neutral).text(`Questions about this invoice? Call ${SELLER.phone} or email ${SELLER.email} with your order number.`, left, doc.y + 3, { width: width * 0.62, lineGap: 2 });

  // ── Footer on every page ──
  const pages = doc.bufferedPageRange();
  for (let index = pages.start; index < pages.start + pages.count; index += 1) {
    doc.switchToPage(index);
    // The footer sits in the bottom margin; without this PDFKit would start a new page for it.
    doc.page.margins.bottom = 0;
    const footerY = doc.page.height - 48;
    doc.moveTo(left, footerY - 10).lineTo(right, footerY - 10).strokeColor(COLORS.border).stroke();
    doc.font('Helvetica').fontSize(7.5).fillColor(COLORS.muted);
    doc.text(`${SELLER.name}  ·  ${SELLER.address}  ·  ${SELLER.phone}`, left, footerY, { width: width * 0.75, lineBreak: false });
    doc.text(`Page ${index - pages.start + 1} of ${pages.count}`, left, footerY, { width, align: 'right', lineBreak: false });
  }

  doc.end();
  return done;
}
