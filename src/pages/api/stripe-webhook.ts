// Stripe webhook: the only place an online (iDEAL or card) order is marked paid (never the return page, which anyone could
// open). Works whether the shop is open or closed, so payments already started still complete.
// Events to send (Stripe → Developers → Webhooks): checkout.session.completed,
// checkout.session.async_payment_succeeded, checkout.session.async_payment_failed, checkout.session.expired.
import type { APIRoute } from 'astro';
import { getSecret } from 'astro:env/server';
import type Stripe from 'stripe';
import { sendOrderEmails } from '../../lib/server/order-emails';
import { cancelSession, markSessionPaid } from '../../lib/server/orders';
import { getStripe } from '../../lib/server/stripe';

export const POST: APIRoute = async ({ request, url }) => {
  const origin = url.origin;
  const secret = getSecret('STRIPE_WEBHOOK_SECRET');
  const signature = request.headers.get('stripe-signature');
  if (!secret || !signature) return new Response('Not configured', { status: 400 });

  // The signature covers the exact bytes Stripe sent: read the raw body, don't parse it first.
  const payload = await request.text();
  let event: Stripe.Event;
  try {
    event = await getStripe().webhooks.constructEventAsync(payload, signature, secret);
  } catch {
    return new Response('Bad signature', { status: 400 });
  }

  try {
    switch (event.type) {
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded': {
        // iDEAL and cards are normally paid at once; otherwise async_payment_succeeded follows.
        if (event.type === 'checkout.session.completed' && event.data.object.payment_status !== 'paid') break;
        const orderId = await markSessionPaid(event.data.object.id);
        // Null when this event was already handled: the emails went out then (or are retried below).
        if (orderId) await sendOrderEmails(orderId, origin);
        break;
      }
      case 'checkout.session.async_payment_failed':
      case 'checkout.session.expired':
        await cancelSession(event.data.object.id);
        break;
    }
  } catch (err) {
    // A 500 makes Stripe try again later. The handlers are safe to repeat.
    console.error('[stripe] webhook handling failed', event.type, event.id, err);
    return new Response('Error', { status: 500 });
  }
  return Response.json({ received: true });
};
