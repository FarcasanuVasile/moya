// Orders: labels, delivery price and payment methods. No server-only code here.
import type { ShopSettings } from './server/settings';

export type PaymentMethod = 'ideal' | 'card' | 'cod';
export type OrderStatus = 'awaiting_payment' | 'processing' | 'shipped' | 'completed' | 'cancelled';
export type PaymentStatus = 'unpaid' | 'paid';

export const PAYMENT_METHODS: Record<PaymentMethod, { label: string; hint: string }> = {
  ideal: { label: 'iDEAL', hint: 'Pay now in your banking app.' },
  card: { label: 'Credit or debit card', hint: 'Visa, Mastercard and more. Apple Pay and Google Pay where available.' },
  cod: { label: 'Pay on delivery', hint: 'Pay the courier when your parcel arrives.' },
};
export const isPaymentMethod = (v: unknown): v is PaymentMethod => v === 'ideal' || v === 'card' || v === 'cod';
/** Paid online through Stripe Checkout (the order waits for the webhook). */
/** The payment methods switched on in Admin → Settings, in checkout order. */
export const enabledPaymentMethods = (s: { idealEnabled: boolean; cardEnabled: boolean; codEnabled: boolean }) =>
  (['ideal', 'card', 'cod'] as const).filter((m) => ({ ideal: s.idealEnabled, card: s.cardEnabled, cod: s.codEnabled })[m]);

export const isOnlinePayment = (m: PaymentMethod) => m !== 'cod';

/** What customers see. */
export const STATUS_LABELS: Record<OrderStatus, string> = {
  awaiting_payment: 'Awaiting payment',
  processing: 'Being prepared',
  shipped: 'Shipped',
  completed: 'Delivered',
  cancelled: 'Cancelled',
};

/** Whether an order's money was given back through returns: all of it, part of it, or none. */
export function refundState(o: { refundedCents: number; totalCents: number }): 'refunded' | 'partly-refunded' | null {
  if (o.refundedCents <= 0) return null;
  return o.refundedCents >= o.totalCents ? 'refunded' : 'partly-refunded';
}

/** Order number as shown to people. */
export const orderNumber = (id: number | string) => `#${id}`;

/** Delivery price for this subtotal: free from the threshold (if one is set), otherwise the flat price. */
export function deliveryFor(subtotalCents: number, s: Pick<ShopSettings, 'freeDeliveryFromCents' | 'deliveryPriceCents'>) {
  if (s.freeDeliveryFromCents !== null && subtotalCents >= s.freeDeliveryFromCents) return 0;
  return s.deliveryPriceCents;
}
