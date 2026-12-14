// Stripe's "back" link from the payment page: close that payment, cancel the waiting order (its stock comes
// back) and return to checkout. The cart was never emptied, so nothing else changes.
import type { APIRoute } from 'astro';
import { closePayment, getOpenPayment } from '../../lib/server/orders';

export const GET: APIRoute = async ({ locals, url, redirect }) => {
  const user = await locals.getUser();
  if (!user) return redirect('/account/login?next=/checkout');
  try {
    const order = await getOpenPayment(user.id, url.searchParams.get('order') ?? '');
    if (order) await closePayment(order.id, order.sessionId);
  } catch (err) {
    console.error('[checkout] cancelling the payment failed', err);
  }
  return redirect('/checkout?error=cancelled', 303);
};
