import { orderMailMessage, type OrderForMail } from './order-mail.template';

const order: OrderForMail = {
  number: 1042,
  currency: 'BDT',
  total: '4819000.00',
  shippingName: 'Nadia <Rahman>',
  shippingPhone: '01711000222',
  shippingAddress: 'House 12, Road 45',
  shippingArea: 'Gulshan',
  shippingCity: 'Dhaka',
  shippingRegion: null,
  shippingPostal: '1212',
  shippingCountry: 'BD',
  user: { email: 'buyer@example.com', firstName: 'Nadia' },
  items: [
    {
      productName: 'Hyundai Sonata',
      variantName: 'Black',
      quantity: 1,
      lineTotal: '4819000.00',
    },
  ],
};

describe('orderMailMessage', () => {
  it('builds a receipt with items, total, delivery address and order link when paid', () => {
    const message = orderMailMessage(order, 'PAID', 'https://shop.example');
    expect(message.to).toBe('buyer@example.com');
    expect(message.subject).toBe(
      'Order AS-1042 confirmed: thank you for your payment',
    );
    expect(message.text).toContain(
      'Hyundai Sonata (Black) x 1: \u09F34,819,000.00',
    );
    expect(message.text).toContain(
      'House 12, Road 45, Gulshan, Dhaka, 1212, BD',
    );
    expect(message.text).toContain('https://shop.example/user/order');
  });

  it('escapes customer-entered text in the HTML', () => {
    const { html } = orderMailMessage(order, 'SHIPPED', 'https://shop.example');
    expect(html).toContain('Nadia &lt;Rahman&gt;');
    expect(html).not.toContain('<Rahman>');
  });

  it('formats US dollars and leaves items out of the delivered email', () => {
    const delivered = orderMailMessage(
      { ...order, currency: 'USD', total: '39500' },
      'DELIVERED',
      'https://shop.example',
    );
    expect(delivered.subject).toBe('Order AS-1042 has been delivered');
    expect(delivered.text).not.toContain('Total:');
    expect(delivered.text).not.toContain('Delivering to');

    const refunded = orderMailMessage(
      { ...order, currency: 'USD', total: '39500' },
      'REFUNDED',
      'https://shop.example',
    );
    expect(refunded.text).toContain('Total: $39,500.00');
  });

  it('uses the branded layout: inline logo, progress steps and a review button once delivered', () => {
    const confirmed = orderMailMessage(order, 'PAID', 'https://shop.example');
    expect(confirmed.html).toContain('src="cid:autosphere-logo"');
    expect(confirmed.html).toContain('Confirmed');
    // Customer text is escaped.
    expect(confirmed.html).toContain('Nadia &lt;Rahman&gt;');
    const delivered = orderMailMessage(order, 'DELIVERED', 'https://shop.example');
    expect(delivered.html).toContain('https://shop.example/user/review');
  });
});
