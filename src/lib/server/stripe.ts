import Stripe from 'stripe';
import { getSecret } from 'astro:env/server';

let client: Stripe | undefined;

/** Online payments (iDEAL, card) need both keys: the secret key to start payments, the webhook secret to learn they were paid. */
export const stripeConfigured = () => Boolean(getSecret('STRIPE_SECRET_KEY') && getSecret('STRIPE_WEBHOOK_SECRET'));

/** The Stripe client, made on first use (so the build doesn't need the key). */
export function getStripe() {
  if (!client) {
    const key = getSecret('STRIPE_SECRET_KEY');
    if (!key) throw new Error('STRIPE_SECRET_KEY is not set');
    client = new Stripe(key);
  }
  return client;
}
