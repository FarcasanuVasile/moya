// Order emails: the confirmation to the customer and the new-order alert to the shop.
// Sent when an order is final: at once for pay on delivery, after the Stripe webhook for online payments.
// Each email is sent once per order (recorded on the order, plus Resend's idempotency key for retries).
import { getSecret } from 'astro:env/server';
import { site } from '@/config/site';
import { countryName } from '@/lib/addresses';
import { orderNumber, PAYMENT_METHODS } from '@/lib/orders';
import { formatPrice } from '@/lib/products';
import { getPool } from './db';
import { sendEmail } from './email';
import { getOrder, type OrderDetail } from './orders';

const BRAND = 'Moya Aroma Therapy';
const C = { cream: '#F3EBE0', ink: '#403E3E', sage: '#6F7D5C', sageDark: '#5E6B4D', sand: '#C1B2A4' };

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/**
 * Sends whichever order emails haven't gone out yet. `origin` is this site's address, for the links.
 * Never throws: an email problem must not undo or block an order.
 */
export async function sendOrderEmails(orderId: number, origin: string) {
  try {
    const order = await getOrder(orderId);
    if (!order || order.status === 'awaiting_payment' || order.status === 'cancelled') return;
    const { rows } = await getPool().query<{ confirmation_sent_at: Date | null; shop_notified_at: Date | null }>(
      'select confirmation_sent_at, shop_notified_at from orders where id = $1',
      [orderId],
    );
    const sent = rows[0];

    if (!sent.confirmation_sent_at) {
      const ok = await sendEmail({
        to: order.email,
        subject: `Your ${site.name} order ${orderNumber(order.id)}`,
        ...customerEmail(order, origin),
        idempotencyKey: `order-${order.id}-confirmation`,
      });
      if (ok) await getPool().query('update orders set confirmation_sent_at = now() where id = $1', [orderId]);
    }

    if (!sent.shop_notified_at) {
      const ok = await sendEmail({
        to: getSecret('ORDER_NOTIFY_EMAIL') || site.email,
        subject: `New order ${orderNumber(order.id)}: ${formatPrice(order.totalCents)} (${PAYMENT_METHODS[order.paymentMethod].label})`,
        ...shopEmail(order, origin),
        replyTo: order.email,
        idempotencyKey: `order-${order.id}-shop`,
      });
      if (ok) await getPool().query('update orders set shop_notified_at = now() where id = $1', [orderId]);
    }
  } catch (err) {
    console.error('[order-emails] failed for order', orderId, err);
  }
}

function paymentLine(order: OrderDetail) {
  const total = formatPrice(order.totalCents);
  if (order.paymentMethod === 'cod') return `Please pay the courier ${total} when your parcel arrives.`;
  return `We’ve received your payment of ${total} (${PAYMENT_METHODS[order.paymentMethod].label}).`;
}

function addressLines(order: OrderDetail) {
  const a = order.address;
  return [a.name, a.line1, a.line2, `${a.postalCode} ${a.city}`, a.region, countryName(a.country), a.phone].filter(Boolean);
}

function customerEmail(order: OrderDetail, origin: string) {
  const link = `${origin}/account/orders/${order.id}`;
  const intro = `Thank you for your order ${orderNumber(order.id)}. ${paymentLine(order)} We’re preparing it now.`;
  return {
    html: layout({
      preheader: intro,
      heading: 'Thank you for your order',
      body: `
        <p style="margin:0 0 16px">${esc(intro)}</p>
        ${itemsTable(order)}
        ${section('Delivery address', addressLines(order).map(esc).join('<br>'))}
        ${button(link, 'View your order')}
        <p style="margin:24px 0 0;font-size:14px">Questions? Just reply to this email or write to
          <a href="mailto:${esc(site.email)}" style="color:${C.sageDark}">${esc(site.email)}</a>.</p>`,
    }),
    text: [
      `Thank you for your order ${orderNumber(order.id)}`,
      '',
      paymentLine(order) + ' We’re preparing it now.',
      '',
      ...itemsText(order),
      '',
      'Delivery address:',
      ...addressLines(order),
      '',
      `View your order: ${link}`,
      '',
      `Questions? Reply to this email or write to ${site.email}.`,
      BRAND,
    ].join('\n'),
  };
}

function shopEmail(order: OrderDetail, origin: string) {
  const link = `${origin}/admin/orders/${order.id}`;
  const payment =
    order.paymentStatus === 'paid'
      ? `Paid online (${PAYMENT_METHODS[order.paymentMethod].label}).`
      : `Pay on delivery: the courier collects ${formatPrice(order.totalCents)}.`;
  return {
    html: layout({
      preheader: `${orderNumber(order.id)} from ${order.email}`,
      heading: `New order ${orderNumber(order.id)}`,
      body: `
        <p style="margin:0 0 16px">${esc(payment)}</p>
        ${itemsTable(order)}
        ${section('Send to', addressLines(order).map(esc).join('<br>'))}
        ${section('Customer email', `<a href="mailto:${esc(order.email)}" style="color:${C.sageDark}">${esc(order.email)}</a>`)}
        ${button(link, 'Open in admin')}`,
    }),
    text: [
      `New order ${orderNumber(order.id)}`,
      payment,
      '',
      ...itemsText(order),
      '',
      'Send to:',
      ...addressLines(order),
      '',
      `Customer: ${order.email}`,
      `Admin: ${link}`,
    ].join('\n'),
  };
}

function itemsText(order: OrderDetail) {
  return [
    ...order.items.map((i) => `${i.quantity} × ${i.name}: ${formatPrice(i.unitPriceCents * i.quantity)}`),
    `Subtotal: ${formatPrice(order.subtotalCents)}`,
    `Delivery: ${order.deliveryCents === 0 ? 'Free' : formatPrice(order.deliveryCents)}`,
    `Total: ${formatPrice(order.totalCents)}`,
  ];
}

function itemsTable(order: OrderDetail) {
  const row = (left: string, right: string, style = '') =>
    `<tr><td style="padding:8px 0;${style}">${left}</td><td align="right" style="padding:8px 0;white-space:nowrap;${style}">${right}</td></tr>`;
  return `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:8px 0 24px">
      ${order.items.map((i) => row(`${esc(i.name)} × ${i.quantity}`, formatPrice(i.unitPriceCents * i.quantity), `border-bottom:1px solid ${C.sand}`)).join('')}
      ${row('Subtotal', formatPrice(order.subtotalCents))}
      ${row('Delivery', order.deliveryCents === 0 ? 'Free' : formatPrice(order.deliveryCents), 'padding-top:0')}
      ${row('<strong>Total</strong>', `<strong>${formatPrice(order.totalCents)}</strong>`, `border-top:1px solid ${C.sand};font-size:18px`)}
    </table>`;
}

const section = (title: string, html: string) =>
  `<p style="margin:0 0 4px;font-weight:bold">${esc(title)}</p><p style="margin:0 0 20px;line-height:1.6">${html}</p>`;

const button = (href: string, label: string) => `
  <table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 0"><tr>
    <td style="background:${C.sageDark};border-radius:999px">
      <a href="${esc(href)}" style="display:inline-block;padding:12px 24px;color:#ffffff;font-weight:bold;text-decoration:none">${esc(label)}</a>
    </td>
  </tr></table>`;

/** The shared frame: cream background, white card, brand name on top. Inline styles only (email clients). */
function layout({ preheader, heading, body }: { preheader: string; heading: string; body: string }) {
  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(heading)}</title></head>
<body style="margin:0;padding:0;background:${C.cream}">
  <span style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(preheader)}</span>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.cream}">
    <tr><td align="center" style="padding:32px 16px">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px">
        <tr><td align="center" style="padding:0 0 24px;font-family:Georgia,'Times New Roman',serif;font-size:28px;letter-spacing:6px;color:${C.ink}">MOYA</td></tr>
        <tr><td style="background:#ffffff;border:1px solid ${C.sand};border-radius:16px;padding:32px;font-family:Lato,Arial,Helvetica,sans-serif;font-size:16px;line-height:1.5;color:${C.ink}">
          <h1 style="margin:0 0 16px;font-family:Georgia,'Times New Roman',serif;font-weight:normal;font-size:26px;color:${C.sage}">${esc(heading)}</h1>
          ${body}
        </td></tr>
        <tr><td align="center" style="padding:24px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:12px;color:${C.ink}">${esc(BRAND)}</td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}
