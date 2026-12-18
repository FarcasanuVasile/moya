// Returns: what a customer can still send back, creating return requests, and the admin's answer.
// Accepting a return refunds an online payment through Stripe at once; a pay-on-delivery return is refunded by
// bank transfer and then marked refunded by hand.
// Stock isn't changed by returns: whether a returned bottle can be sold again is the shop's call.
import type { PoolClient } from 'pg';
import { isOnlinePayment, type PaymentMethod, type PaymentStatus } from '@/lib/orders';
import type { ReturnReason, ReturnPick, ReturnStatus } from '@/lib/returns';
import { RETURNABLE_ORDER_STATUSES } from '@/lib/returns';
import { getPool } from './db';
import { getStripe, stripeConfigured } from './stripe';

/** An order line the customer can still return: `available` = ordered minus what's in open or finished returns. */
export type ReturnableItem = {
  orderId: number;
  orderDate: Date;
  orderItemId: number;
  name: string;
  quantity: number;
  available: number;
};

// Quantity of an order line already in a return that wasn't declined.
const RETURNED = `(select coalesce(sum(ri.quantity), 0)::int from return_items ri join returns r on r.id = ri.return_id
                    where ri.order_item_id = i.id and r.status <> 'declined')`;

/** The customer's shipped or delivered order lines that still have something to return, newest order first. */
export async function getReturnableItems(userId: string): Promise<ReturnableItem[]> {
  const { rows } = await getPool().query(
    `select o.id as "orderId", o.created_at as "orderDate", i.id as "orderItemId", i.name, i.quantity,
            i.quantity - ${RETURNED} as available
       from orders o join order_items i on i.order_id = o.id
      where o.user_id = $1 and o.status = any($2)
      order by o.created_at desc, i.id`,
    [userId, RETURNABLE_ORDER_STATUSES],
  );
  return rows
    .map((r) => ({ ...r, orderId: Number(r.orderId), orderItemId: Number(r.orderItemId) }))
    .filter((r) => r.available > 0);
}

export type CreateReturnsError = 'unavailable' | 'too-many';

/**
 * Creates the customer's returns: one per order the chosen lines belong to. The order lines are locked while the
 * quantities are checked, so two forms sent at once can't return the same bottle twice.
 */
export async function createReturns(input: {
  userId: string;
  picks: ReturnPick[];
  reason: ReturnReason;
  note: string;
}): Promise<{ ok: true; ids: number[] } | { ok: false; error: CreateReturnsError }> {
  const client = await getPool().connect();
  try {
    await client.query('begin');
    const ids = input.picks.map((p) => p.orderItemId);
    const { rows } = await client.query<{ id: string; order_id: string; quantity: number; status: string; user_id: string | null }>(
      `select i.id, i.order_id, i.quantity, o.status, o.user_id
         from order_items i join orders o on o.id = i.order_id
        where i.id = any($1::bigint[]) order by i.id for update of i`,
      [ids],
    );
    // Lines of another customer, or of an order that isn't shipped or delivered, look the same as missing ones.
    const lines = rows.filter(
      (r) => r.user_id === input.userId && (RETURNABLE_ORDER_STATUSES as readonly string[]).includes(r.status),
    );
    if (lines.length !== ids.length) {
      await client.query('rollback');
      return { ok: false, error: 'unavailable' };
    }
    const { rows: done } = await client.query<{ order_item_id: string; returned: number }>(
      `select ri.order_item_id, sum(ri.quantity)::int as returned
         from return_items ri join returns r on r.id = ri.return_id
        where ri.order_item_id = any($1::bigint[]) and r.status <> 'declined'
        group by ri.order_item_id`,
      [ids],
    );
    const returned = new Map(done.map((d) => [d.order_item_id, d.returned]));
    for (const line of lines) {
      const pick = input.picks.find((p) => p.orderItemId === Number(line.id))!;
      if (pick.quantity > line.quantity - (returned.get(line.id) ?? 0)) {
        await client.query('rollback');
        return { ok: false, error: 'too-many' };
      }
    }

    const byOrder = new Map<string, ReturnPick[]>();
    for (const line of lines) {
      const pick = input.picks.find((p) => p.orderItemId === Number(line.id))!;
      byOrder.set(line.order_id, [...(byOrder.get(line.order_id) ?? []), pick]);
    }
    const created: number[] = [];
    for (const [orderId, picks] of byOrder) {
      const { rows: r } = await client.query<{ id: string }>(
        `insert into returns (order_id, user_id, reason, note) values ($1, $2, $3, $4) returning id`,
        [orderId, input.userId, input.reason, input.note],
      );
      const returnId = r[0].id;
      for (const p of picks) {
        await client.query(`insert into return_items (return_id, order_item_id, quantity) values ($1, $2, $3)`, [
          returnId,
          p.orderItemId,
          p.quantity,
        ]);
      }
      created.push(Number(returnId));
    }
    await client.query('commit');
    return { ok: true, ids: created };
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export type ReturnSummary = {
  id: number;
  orderId: number;
  status: ReturnStatus;
  reason: ReturnReason;
  note: string;
  createdAt: Date;
  updatedAt: Date;
  email: string;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  /** Set when the return is accepted. */
  refundCents: number | null;
  refundIncludesDelivery: boolean;
  stripeRefundId: string | null;
  refundedAt: Date | null;
  items: { name: string; quantity: number; unitPriceCents: number }[];
};

const RETURN_COLUMNS = `r.id, r.order_id as "orderId", r.status, r.reason, r.note, r.created_at as "createdAt",
  r.updated_at as "updatedAt", o.email, o.payment_method as "paymentMethod", o.payment_status as "paymentStatus",
  r.refund_cents as "refundCents", r.refund_includes_delivery as "refundIncludesDelivery",
  r.stripe_refund_id as "stripeRefundId", r.refunded_at as "refundedAt",
  coalesce((select json_agg(json_build_object('name', i.name, 'quantity', ri.quantity, 'unitPriceCents', i.unit_price_cents)
                            order by i.id)
              from return_items ri join order_items i on i.id = ri.order_item_id
             where ri.return_id = r.id), '[]'::json) as items`;

const toReturn = (r: Record<string, unknown>) => ({ ...r, id: Number(r.id), orderId: Number(r.orderId) }) as ReturnSummary;

/** A customer's returns, newest first. */
export async function getUserReturns(userId: string): Promise<ReturnSummary[]> {
  const { rows } = await getPool().query(
    `select ${RETURN_COLUMNS} from returns r join orders o on o.id = r.order_id
      where r.user_id = $1 order by r.created_at desc`,
    [userId],
  );
  return rows.map(toReturn);
}

/** Every return, newest first (admin). */
export async function getAllReturns(limit = 200): Promise<ReturnSummary[]> {
  const { rows } = await getPool().query(
    `select ${RETURN_COLUMNS} from returns r join orders o on o.id = r.order_id order by r.created_at desc limit $1`,
    [limit],
  );
  return rows.map(toReturn);
}

/** One return (admin). */
export async function getReturn(id: string | number): Promise<ReturnSummary | null> {
  if (!/^\d{1,15}$/.test(String(id))) return null;
  const { rows } = await getPool().query(
    `select ${RETURN_COLUMNS} from returns r join orders o on o.id = r.order_id where r.id = $1`,
    [id],
  );
  return rows[0] ? toReturn(rows[0]) : null;
}

/** The returns of one order (admin order page). */
export async function getOrderReturns(orderId: number): Promise<ReturnSummary[]> {
  const { rows } = await getPool().query(
    `select ${RETURN_COLUMNS} from returns r join orders o on o.id = r.order_id
      where r.order_id = $1 order by r.created_at`,
    [orderId],
  );
  return rows.map(toReturn);
}

/** Returns waiting for the admin's answer, shown beside "Returns" in the admin menu. */
export async function countRequestedReturns(): Promise<number> {
  const { rows } = await getPool().query<{ n: number }>(`select count(*)::int as n from returns where status = 'requested'`);
  return rows[0].n;
}

/** Returns that count as accepted: their products and money are already promised back. */
const ACCEPTED = `('approved', 'refunded')`;

export type RefundPlan = {
  amountCents: number;
  includesDelivery: boolean;
  /** True: refunded through Stripe now. False: pay on delivery (or not paid online): a bank transfer by hand. */
  viaStripe: boolean;
  stripeSessionId: string | null;
};

/**
 * What accepting this return refunds: the returned products' price, plus the delivery cost once the accepted returns
 * cover the whole order (as the Terms promise when an order is cancelled), never more than is left of what was paid.
 */
async function planRefund(db: PoolClient | ReturnType<typeof getPool>, returnId: number): Promise<RefundPlan | null> {
  const { rows } = await db.query(
    `select o.id as order_id, o.payment_method, o.payment_status, o.stripe_session_id, o.delivery_cents, o.total_cents,
       (select coalesce(sum(ri.quantity * i.unit_price_cents), 0)::int
          from return_items ri join order_items i on i.id = ri.order_item_id where ri.return_id = r.id) as items_cents,
       (select coalesce(sum(quantity), 0)::int from order_items where order_id = o.id) as ordered,
       (select coalesce(sum(ri.quantity), 0)::int from return_items ri join returns r2 on r2.id = ri.return_id
          where r2.order_id = o.id and (r2.id = r.id or r2.status in ${ACCEPTED})) as returned,
       exists (select 1 from returns r2 where r2.order_id = o.id and r2.id <> r.id and r2.status in ${ACCEPTED}
                 and r2.refund_includes_delivery) as delivery_refunded,
       (select coalesce(sum(refund_cents), 0)::int from returns r2
          where r2.order_id = o.id and r2.id <> r.id and r2.status in ${ACCEPTED}) as refunded_before
     from returns r join orders o on o.id = r.order_id where r.id = $1`,
    [returnId],
  );
  const r = rows[0];
  if (!r) return null;
  const includesDelivery = r.delivery_cents > 0 && !r.delivery_refunded && r.returned >= r.ordered;
  const wanted = r.items_cents + (includesDelivery ? r.delivery_cents : 0);
  const viaStripe = isOnlinePayment(r.payment_method) && r.payment_status === 'paid' && Boolean(r.stripe_session_id);
  return {
    amountCents: Math.max(0, Math.min(wanted, r.total_cents - r.refunded_before)),
    includesDelivery,
    viaStripe,
    stripeSessionId: r.stripe_session_id,
  };
}

/** What "Accept return" would refund, for the admin page (worked out again, with the rows locked, when pressed). */
export const previewRefund = (returnId: number) => planRefund(getPool(), returnId);

/** Refunds part of a Stripe payment. The idempotency key makes a repeated press (or a retry) refund only once. */
export async function refundPayment(paymentIntentId: string, amountCents: number, returnId: number) {
  const refund = await getStripe().refunds.create(
    {
      payment_intent: paymentIntentId,
      amount: amountCents,
      reason: 'requested_by_customer',
      metadata: { return_id: String(returnId) },
    },
    { idempotencyKey: `moya-return-${returnId}-refund` },
  );
  if (refund.status === 'failed' || refund.status === 'canceled') {
    throw new Error(`Stripe refund ${refund.id} ${refund.status}`);
  }
  return refund.id;
}

async function paymentIntentOf(sessionId: string) {
  const session = await getStripe().checkout.sessions.retrieve(sessionId);
  const pi = session.payment_intent;
  if (!pi) throw new Error(`Checkout session ${sessionId} has no payment`);
  return typeof pi === 'string' ? pi : pi.id;
}

export type AcceptResult =
  | { ok: true; refunded: 'stripe' | 'transfer'; amountCents: number }
  | { ok: false; error: 'changed' | 'stripe-missing' | 'stripe-failed' };

/**
 * "Accept return": refunds an online payment through Stripe and marks the return refunded, or (pay on delivery)
 * marks it accepted, to be refunded by bank transfer. The return and its order are locked meanwhile, so two presses
 * or two returns of the same order can't refund the delivery twice. If Stripe refuses, nothing changes.
 */
export async function acceptReturn(returnId: number): Promise<AcceptResult> {
  const client = await getPool().connect();
  try {
    await client.query('begin');
    const { rows } = await client.query<{ order_id: string }>(
      `select order_id from returns where id = $1 and status = 'requested' for update`,
      [returnId],
    );
    if (!rows[0]) {
      await client.query('rollback');
      return { ok: false, error: 'changed' };
    }
    await client.query(`select id from orders where id = $1 for update`, [rows[0].order_id]);
    const plan = (await planRefund(client, returnId))!;

    let refundId: string | null = null;
    if (plan.viaStripe && plan.amountCents > 0) {
      if (!stripeConfigured()) {
        await client.query('rollback');
        return { ok: false, error: 'stripe-missing' };
      }
      try {
        refundId = await refundPayment(await paymentIntentOf(plan.stripeSessionId!), plan.amountCents, returnId);
      } catch (err) {
        console.error(`[returns] refund for return ${returnId} failed`, err);
        await client.query('rollback');
        return { ok: false, error: 'stripe-failed' };
      }
    }
    const done = plan.viaStripe || plan.amountCents === 0;
    await client.query(
      `update returns set status = $2, refund_cents = $3, refund_includes_delivery = $4, stripe_refund_id = $5,
         refunded_at = case when $2 = 'refunded' then now() end, updated_at = now()
       where id = $1`,
      [returnId, done ? 'refunded' : 'approved', plan.amountCents, plan.includesDelivery, refundId],
    );
    await client.query('commit');
    return { ok: true, refunded: plan.viaStripe ? 'stripe' : 'transfer', amountCents: plan.amountCents };
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** "Decline return": only while it's still a request. */
export async function declineReturn(returnId: number) {
  const { rowCount } = await getPool().query(
    `update returns set status = 'declined', updated_at = now() where id = $1 and status = 'requested'`,
    [returnId],
  );
  return Boolean(rowCount);
}

/** "Mark as refunded": after the bank transfer of an accepted pay-on-delivery return. */
export async function markReturnRefunded(returnId: number) {
  const { rowCount } = await getPool().query(
    `update returns set status = 'refunded', refunded_at = now(), updated_at = now() where id = $1 and status = 'approved'`,
    [returnId],
  );
  return Boolean(rowCount);
}
