import { hasInvoice, invoiceFileName, invoiceMoney, renderInvoice } from './invoice';

describe('invoices', () => {
  it('exists for paid orders and cash-on-delivery orders that are going ahead', () => {
    expect(hasInvoice({ paymentMethod: 'COD', status: 'PROCESSING', paidAt: null })).toBe(true);
    expect(hasInvoice({ paymentMethod: 'COD', status: 'CANCELLED', paidAt: null })).toBe(false);
    expect(hasInvoice({ paymentMethod: 'STRIPE', status: 'PROCESSING', paidAt: new Date() })).toBe(true);
    // Refunded orders keep their invoice (marked refunded).
    expect(hasInvoice({ paymentMethod: 'STRIPE', status: 'CANCELLED', paidAt: new Date() })).toBe(true);
    expect(hasInvoice({ paymentMethod: 'STRIPE', status: 'PENDING', paidAt: null })).toBe(false);
  });

  it('writes amounts the built-in PDF fonts can show', () => {
    expect(invoiceMoney(36500, 'USD')).toBe('$36,500.00');
    expect(invoiceMoney(4819000.5, 'BDT')).toBe('BDT 4,819,000.50');
    expect(invoiceFileName('AS-6')).toBe('AutoSphere-Invoice-AS-6.pdf');
  });

  it('renders a PDF', async () => {
    const pdf = await renderInvoice({
      orderNumber: 'AS-1',
      status: 'PROCESSING',
      paymentStatus: 'UNPAID',
      paymentMethod: 'COD',
      currency: 'BDT',
      subtotal: 100,
      discount: 0,
      deliveryFee: 10,
      total: 110,
      amountRefunded: 0,
      couponCode: null,
      createdAt: new Date('2026-12-23T00:00:00Z'),
      paidAt: null,
      paymentReference: null,
      customer: { name: 'Test Buyer', email: 'buyer@example.com', phone: null },
      shipping: { name: 'Test Buyer', phone: '01711000000', lines: ['House 1', 'Dhaka', 'Bangladesh'] },
      items: [{ name: 'Test car', variant: 'Red', sku: 'SKU-1', quantity: 1, unitPrice: 100, lineTotal: 100 }],
    });
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(1000);
  });
});
