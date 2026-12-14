// Messages after a cart action. Shown by Notice.astro (after a redirect, ?notice=…) and by the cart script (toast).
export type NoticeKey = 'added' | 'limited' | 'out-of-stock' | 'unavailable' | 'cart-error' | 'payment-cancelled' | 'updated';

export const NOTICES: Record<NoticeKey, { text: string; ok: boolean; cartLink?: boolean }> = {
  added: { text: 'Added to your cart.', ok: true, cartLink: true },
  limited: { text: 'We’ve added as many as we have in stock.', ok: true, cartLink: true },
  'out-of-stock': { text: 'Sorry, this product is out of stock.', ok: false },
  unavailable: { text: 'Sorry, this product is no longer available.', ok: false },
  'payment-cancelled': { text: 'The payment was cancelled, so your order was cancelled too. Nothing was charged.', ok: false },
  'cart-error': { text: 'Sorry, something went wrong with your cart. Please try again.', ok: false },
  updated: { text: 'Your cart has been updated.', ok: true },
};

export const isNoticeKey = (v: unknown): v is NoticeKey => typeof v === 'string' && Object.hasOwn(NOTICES, v);

/**
 * The message, naming the product when it's known: "Added Lavender Oil to your cart."
 * "unavailable" never names it: the product may be hidden (not released yet).
 */
export function noticeText(key: NoticeKey, productName?: string | null) {
  if (!productName) return NOTICES[key].text;
  switch (key) {
    case 'added':
      return `Added ${productName} to your cart.`;
    case 'limited':
      return `We’ve added as many ${productName} as we have in stock.`;
    case 'out-of-stock':
      return `Sorry, ${productName} is out of stock.`;
    default:
      return NOTICES[key].text;
  }
}
