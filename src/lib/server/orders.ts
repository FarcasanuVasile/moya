// Orders: placing them at checkout, the Stripe payment status, and the lists for customers and the admin.
// Stock is taken when an order is created (also while an online payment is open, so two people can't pay for
// the last bottle) and given back when the order is cancelled or its payment expires.
import { isShippingCountry } from '@/lib/addresses';
import { deliveryFor, enabledPaymentMethods, isOnlinePayment, type OrderStatus, type PaymentMethod, type PaymentStatus } from '@/lib/orders';
import { MAX_QUANTITY } from './cart';
import { getPool } from './db';
import { getShopSettings } from './settings';
import { getStripe, stripeConfigured } from './stripe';

/** How long a Stripe payment page stays open (Stripe's minimum is 30 minutes). */
const PAYMENT_WINDOW_S = 31 * 60;

export type PlaceOrderError = 'empty' | 'changed' | 'address' | 'payment-unavailable' | 'method-off' | 'payment-error';

/**
 * Creates an order from the customer's cart. All prices and stock are read again here, with the product rows
 * locked: if anything differs from what the customer saw (`expectedTotalCents`), nothing is ordered and
 * 'changed' is returned so the page can show the new figures.
 * Pay on delivery: the order is final and the cart is emptied. iDEAL or card: the order waits for payment and the
 * customer is sent to Stripe; the cart is emptied when the webhook says it's paid.
 */
export async function placeOrder(input: {
  userId: string;
  email: string;
  addressId: string;
  method: PaymentMethod;
  expectedTotalCents: number;
  /** This site's address, for Stripe's return links. */
  origin: string;
}): Promise<{ ok: true; redirect: string; orderId: number } | { ok: false; error: PlaceOrderError }> {
  const { userId, method } = input;
  if (isOnlinePayment(method) && !stripeConfigured()) return { ok: false, error: 'payment-unavailable' };
  if (!/^\d{1,15}$/.test(input.addressId)) return { ok: false, error: 'address' };

  const settings = await getShopSettings({ fresh: true });
  // Each payment method can be switched off in Admin → Settings.
  if (!(enabledPaymentMethods(settings) as readonly string[]).includes(method)) return { ok: false, error: 'method-off' };

  // An earlier online payment left open (e.g. the customer came back and changed their cart): close it first,
  // so its stock comes back and it can't be paid as well.
  if (isOnlinePayment(method)) await releaseOpenPayments(userId);

  const client = await getPool().connect();
  let order: {
    id: number;
    cartId: string;
    productIds: string[];
    lines: { name: string; priceCents: number; quantity: number }[];
    deliveryCents: number;
  };
  try {
    await client.query('begin');

    const { rows: addresses } = await client.query(
      `select full_name, line1, line2, city, postal_code, region, country, phone
         from addresses where id = $1 and user_id = $2`,
      [input.addressId, userId],
    );
    const address = addresses[0];
    if (!address || !isShippingCountry(address.country)) {
      await client.query('rollback');
      return { ok: false, error: 'address' };
    }

    // Lock the products in a fixed order (by id) so two checkouts can't deadlock.
    const { rows } = await client.query<{
      cart_id: string;
      product_id: string;
      quantity: number;
      name: string;
      price_cents: number;
      stock: number;
      is_visible: boolean;
    }>(
      `select c.id as cart_id, i.product_id, i.quantity, p.name, p.price_cents, p.stock, p.is_visible
         from carts c join cart_items i on i.cart_id = c.id join products p on p.id = i.product_id
        where c.user_id = $1
        order by p.id
        for update of p`,
      [userId],
    );
    const lines = rows.filter((r) => r.is_visible && r.stock > 0);
    if (lines.length === 0) {
      await client.query('rollback');
      return { ok: false, error: 'empty' };
    }
    const subtotal = lines.reduce((sum, l) => sum + l.price_cents * l.quantity, 0);
    const delivery = deliveryFor(subtotal, settings);
    const total = subtotal + delivery;
    if (lines.some((l) => l.quantity > Math.min(l.stock, MAX_QUANTITY)) || total !== input.expectedTotalCents) {
      await client.query('rollback');
      return { ok: false, error: 'changed' };
    }

    const { rows: created } = await client.query<{ id: string }>(
      `insert into orders (user_id, email, status, payment_method, ship_name, ship_line1, ship_line2, ship_city,
         ship_postal_code, ship_region, ship_country, ship_phone, subtotal_cents, delivery_cents, total_cents)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) returning id`,
      [
        userId,
        input.email,
        isOnlinePayment(method) ? 'awaiting_payment' : 'processing',
        method,
        address.full_name,
        address.line1,
        address.line2,
        address.city,
        address.postal_code,
        address.region,
        address.country,
        address.phone,
        subtotal,
        delivery,
        total,
      ],
    );
    const orderId = Number(created[0].id);
    await client.query(
      `insert into order_items (order_id, product_id, name, unit_price_cents, quantity)
       select $1, * from unnest($2::bigint[], $3::text[], $4::int[], $5::int[])`,
      [
        orderId,
        lines.map((l) => l.product_id),
        lines.map((l) => l.name),
        lines.map((l) => l.price_cents),
        lines.map((l) => l.quantity),
      ],
    );
    await client.query(
      `update products p set stock = p.stock - i.quantity, updated_at = now()
         from unnest($1::bigint[], $2::int[]) as i(product_id, quantity) where p.id = i.product_id`,
      [lines.map((l) => l.product_id), lines.map((l) => l.quantity)],
    );
    if (method === 'cod') {
      await client.query('delete from cart_items where cart_id = $1 and product_id = any($2::bigint[])', [
        lines[0].cart_id,
        lines.map((l) => l.product_id),
      ]);
    }
    await client.query('commit');
    order = {
      id: orderId,
      cartId: lines[0].cart_id,
      productIds: lines.map((l) => l.product_id),
      lines: lines.map((l) => ({ name: l.name, priceCents: l.price_cents, quantity: l.quantity })),
      deliveryCents: delivery,
    };
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  if (method === 'cod') return { ok: true, redirect: `/checkout/done?order=${order.id}`, orderId: order.id };

  try {
    const session = await getStripe().checkout.sessions.create(
      {
        mode: 'payment',
        // Only the method chosen at checkout. Card includes Apple Pay and Google Pay when they're switched on.
        allowed_payment_method_types: [method === 'card' ? 'card' : 'ideal'],
        customer_email: input.email,
        client_reference_id: String(order.id),
        metadata: { order_id: String(order.id) },
        payment_intent_data: { metadata: { order_id: String(order.id) } },
        locale: 'en',
        line_items: [
          ...order.lines.map((l) => ({
            quantity: l.quantity,
            price_data: { currency: 'eur', unit_amount: l.priceCents, product_data: { name: l.name } },
          })),
          ...(order.deliveryCents > 0
            ? [{ quantity: 1, price_data: { currency: 'eur', unit_amount: order.deliveryCents, product_data: { name: 'Delivery' } } }]
            : []),
        ],
        expires_at: Math.floor(Date.now() / 1000) + PAYMENT_WINDOW_S,
        success_url: `${input.origin}/checkout/done?order=${order.id}`,
        cancel_url: `${input.origin}/checkout/cancel?order=${order.id}`,
      },
      { idempotencyKey: `moya-order-${order.id}` },
    );
    await getPool().query('update orders set stripe_session_id = $2, updated_at = now() where id = $1', [order.id, session.id]);
    if (!session.url) throw new Error('Stripe returned no checkout URL');
    // The order is made: its products leave the cart now, whether or not the payment then succeeds. (If Stripe
    // failed above, the order is cancelled instead and the cart stays as it was.)
    await getPool().query('delete from cart_items where cart_id = $1 and product_id = any($2::bigint[])', [
      order.cartId,
      order.productIds,
    ]);
    return { ok: true, redirect: session.url, orderId: order.id };
  } catch (err) {
    console.error('[orders] Stripe checkout failed for order', order.id, err);
    await cancelOrder(order.id, ['awaiting_payment']);
    return { ok: false, error: 'payment-error' };
  }
}

/** Cancels an order if it is in one of these states, and puts its products back in stock. */
export async function cancelOrder(orderId: number, from: OrderStatus[]) {
  const client = await getPool().connect();
  try {
    await client.query('begin');
    const { rowCount } = await client.query(
      `update orders set status = 'cancelled', updated_at = now() where id = $1 and status = any($2::text[])`,
      [orderId, from],
    );
    if (rowCount) {
      await client.query(
        `update products p set stock = p.stock + i.quantity, updated_at = now()
           from order_items i where i.order_id = $1 and p.id = i.product_id`,
        [orderId],
      );
    }
    await client.query('commit');
    return Boolean(rowCount);
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Closes the Stripe payment page of an order still awaiting payment, then cancels the order. A payment that
 * already went through is left alone (the webhook marks it paid). Returns true if the order was cancelled.
 */
export async function closePayment(orderId: number, sessionId: string | null) {
  if (sessionId) {
    try {
      const stripe = getStripe();
      const session = await stripe.checkout.sessions.retrieve(sessionId);
      if (session.status === 'complete') return false;
      if (session.status === 'open') await stripe.checkout.sessions.expire(sessionId);
    } catch (err) {
      console.error('[orders] could not close the Stripe session of order', orderId, err);
      return false;
    }
  }
  return cancelOrder(orderId, ['awaiting_payment']);
}

/** Closes every open online payment of this customer. */
async function releaseOpenPayments(userId: string) {
  const { rows } = await getPool().query<{ id: string; stripe_session_id: string | null }>(
    `select id, stripe_session_id from orders where user_id = $1 and status = 'awaiting_payment'`,
    [userId],
  );
  for (const r of rows) await closePayment(Number(r.id), r.stripe_session_id);
}

/** The customer's own order awaiting payment (for the Stripe cancel link). */
export async function getOpenPayment(userId: string, orderId: string) {
  if (!/^\d{1,15}$/.test(orderId)) return null;
  const { rows } = await getPool().query<{ id: string; stripe_session_id: string | null }>(
    `select id, stripe_session_id from orders where id = $1 and user_id = $2 and status = 'awaiting_payment'`,
    [orderId, userId],
  );
  return rows[0] ? { id: Number(rows[0].id), sessionId: rows[0].stripe_session_id } : null;
}

/**
 * Stripe webhook: the payment of this Checkout Session succeeded. Marks the order paid (once) and takes the
 * ordered products out of the customer's cart. Returns the order id, or null if none matched.
 */
export async function markSessionPaid(sessionId: string) {
  const client = await getPool().connect();
  try {
    await client.query('begin');
    const { rows } = await client.query<{ id: string; status: OrderStatus }>(
      `update orders set payment_status = 'paid', paid_at = now(), updated_at = now(),
         status = case when status = 'awaiting_payment' then 'processing' else status end
       where stripe_session_id = $1 and payment_status = 'unpaid'
       returning id, status`,
      [sessionId],
    );
    const order = rows[0];
    // The cart was already emptied when the order was made, so it isn't touched here (anything in it now was
    // added since).
    if (order?.status === 'cancelled') {
      // Shouldn't happen (a cancelled order's payment page is closed first), but money arrived: flag it.
      console.error(`[orders] order ${order.id} was paid after being cancelled: refund it in Stripe or restore it.`);
    }
    await client.query('commit');
    return order ? Number(order.id) : null;
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** Stripe webhook: the payment page expired or the payment failed. Cancels the order if it's still waiting. */
export async function cancelSession(sessionId: string) {
  const { rows } = await getPool().query<{ id: string }>(
    `select id from orders where stripe_session_id = $1 and status = 'awaiting_payment'`,
    [sessionId],
  );
  return rows[0] ? cancelOrder(Number(rows[0].id), ['awaiting_payment']) : false;
}

export type OrderSummary = {
  id: number;
  createdAt: Date;
  email: string;
  status: OrderStatus;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  totalCents: number;
  itemCount: number;
  /** Money given back through accepted, refunded returns. */
  refundedCents: number;
};

export type OrderDetail = OrderSummary & {
  subtotalCents: number;
  deliveryCents: number;
  paidAt: Date | null;
  stripeSessionId: string | null;
  /** When the confirmation (customer) and the new-order alert (shop) were emailed. */
  confirmationSentAt: Date | null;
  shopNotifiedAt: Date | null;
  address: { name: string; line1: string; line2: string; city: string; postalCode: string; region: string; country: string; phone: string };
  items: { productId: string | null; name: string; unitPriceCents: number; quantity: number }[];
};

const SUMMARY = `o.id, o.created_at as "createdAt", o.email, o.status, o.payment_method as "paymentMethod",
  o.payment_status as "paymentStatus", o.total_cents as "totalCents",
  (select coalesce(sum(quantity), 0)::int from order_items i where i.order_id = o.id) as "itemCount",
  (select coalesce(sum(refund_cents), 0)::int from returns r where r.order_id = o.id and r.status = 'refunded') as "refundedCents"`;

const toSummary = <T extends { id: string | number }>(r: T) => ({ ...r, id: Number(r.id) });

/** A customer's orders, newest first. */
export async function getUserOrders(userId: string): Promise<OrderSummary[]> {
  const { rows } = await getPool().query(`select ${SUMMARY} from orders o where o.user_id = $1 order by o.created_at desc`, [userId]);
  return rows.map(toSummary);
}

/** Every order, newest first (admin). */
export async function getAllOrders(limit = 200): Promise<OrderSummary[]> {
  const { rows } = await getPool().query(`select ${SUMMARY} from orders o order by o.created_at desc limit $1`, [limit]);
  return rows.map(toSummary);
}

/** One order with its items. Pass the user id for a customer page: another customer's order gives null. */
export async function getOrder(id: string | number, userId?: string): Promise<OrderDetail | null> {
  if (!/^\d{1,15}$/.test(String(id))) return null;
  const { rows } = await getPool().query(
    `select ${SUMMARY}, o.subtotal_cents as "subtotalCents", o.delivery_cents as "deliveryCents", o.paid_at as "paidAt",
       o.stripe_session_id as "stripeSessionId", o.confirmation_sent_at as "confirmationSentAt",
       o.shop_notified_at as "shopNotifiedAt", o.ship_name, o.ship_line1, o.ship_line2, o.ship_city,
       o.ship_postal_code, o.ship_region, o.ship_country, o.ship_phone
     from orders o where o.id = $1 and ($2::uuid is null or o.user_id = $2)`,
    [id, userId ?? null],
  );
  const r = rows[0];
  if (!r) return null;
  const { rows: items } = await getPool().query(
    `select product_id as "productId", name, unit_price_cents as "unitPriceCents", quantity
       from order_items where order_id = $1 order by id`,
    [id],
  );
  return {
    ...toSummary(r),
    subtotalCents: r.subtotalCents,
    deliveryCents: r.deliveryCents,
    paidAt: r.paidAt,
    stripeSessionId: r.stripeSessionId,
    confirmationSentAt: r.confirmationSentAt,
    shopNotifiedAt: r.shopNotifiedAt,
    address: {
      name: r.ship_name,
      line1: r.ship_line1,
      line2: r.ship_line2,
      city: r.ship_city,
      postalCode: r.ship_postal_code,
      region: r.ship_region,
      country: r.ship_country,
      phone: r.ship_phone,
    },
    items,
  } as OrderDetail;
}

export type AdminOrderAction = 'ship' | 'deliver' | 'cancel';

/**
 * Admin: moves an order along. ship: being prepared → shipped. deliver: shipped → delivered (a pay-on-delivery
 * order is then paid). cancel: waiting or being prepared → cancelled, stock back (an open Stripe payment page is closed).
 * Returns false when the order isn't in a state that allows it.
 */
export async function updateOrderStatus(id: number, action: AdminOrderAction) {
  if (action === 'ship') {
    const { rowCount } = await getPool().query(
      `update orders set status = 'shipped', updated_at = now() where id = $1 and status = 'processing'`,
      [id],
    );
    return Boolean(rowCount);
  }
  if (action === 'deliver') {
    const { rowCount } = await getPool().query(
      `update orders set status = 'completed', updated_at = now(),
         payment_status = case when payment_method = 'cod' then 'paid' else payment_status end,
         paid_at = case when payment_method = 'cod' and paid_at is null then now() else paid_at end
       where id = $1 and status = 'shipped'`,
      [id],
    );
    return Boolean(rowCount);
  }
  const order = await getOrder(id);
  if (!order) return false;
  if (order.status === 'awaiting_payment') return closePayment(id, order.stripeSessionId);
  return cancelOrder(id, ['processing']);
}
