// Returns: labels, reasons and the form check. No server-only code here.

export type ReturnStatus = 'requested' | 'approved' | 'refunded' | 'declined';
export type ReturnReason = 'changed-mind' | 'damaged' | 'wrong-item' | 'other';

/**
 * What customers and the admin see. `approved` is an accepted pay-on-delivery return whose refund is sent by bank
 * transfer; accepting an online payment's return refunds it at once (straight to `refunded`).
 */
export const RETURN_STATUS_LABELS: Record<ReturnStatus, string> = {
  requested: 'Requested',
  approved: 'Accepted',
  refunded: 'Refunded',
  declined: 'Declined',
};

/** What the customer sees under each status, on Account → Returns. */
export function returnStatusHint(status: ReturnStatus, refund: string | null, byTransfer: boolean) {
  switch (status) {
    case 'requested':
      return 'We’ll check your request and let you know how to send the products back.';
    case 'approved':
      return `Accepted. We’re sending your refund${refund ? ` of ${refund}` : ''} by bank transfer.`;
    case 'refunded':
      return byTransfer
        ? `Refunded${refund ? ` ${refund}` : ''} by bank transfer.`
        : `Refunded${refund ? ` ${refund}` : ''} to your original payment method. It can take up to 10 days to show on your account.`;
    case 'declined':
      return 'We couldn’t accept this return. Contact us if you have questions.';
  }
}

/** Reasons offered on the form, in order. */
export const RETURN_REASONS: Record<ReturnReason, string> = {
  'changed-mind': 'I changed my mind',
  damaged: 'The product arrived damaged or faulty',
  'wrong-item': 'I received the wrong product',
  other: 'Another reason',
};
export const isReturnReason = (v: unknown): v is ReturnReason => typeof v === 'string' && v in RETURN_REASONS;

export const NOTE_MAX = 1000;

/** Return number as shown to people (separate from order numbers). */
export const returnNumber = (id: number | string) => `R${id}`;

/** Orders in these states can have products returned. */
export const RETURNABLE_ORDER_STATUSES = ['shipped', 'completed'] as const;

export type ReturnPick = { orderItemId: number; quantity: number };
export type ReturnFormValues = { picks: ReturnPick[]; reason: string; note: string };
export type ReturnFormErrors = Partial<Record<'items' | 'reason' | 'note', string>>;

/**
 * Reads the new-return form: a checkbox `item` per order line (value = order item id) and, for lines ordered more
 * than once, a quantity `qty-<id>` (missing = 1). Quantities are checked against what's left on the server.
 */
export function readReturnForm(form: FormData): ReturnFormValues {
  const picks: ReturnPick[] = [];
  for (const raw of form.getAll('item')) {
    const id = String(raw);
    if (!/^\d{1,15}$/.test(id) || picks.some((p) => p.orderItemId === Number(id))) continue;
    const q = form.get(`qty-${id}`);
    const quantity = q === null ? 1 : Number(q);
    picks.push({ orderItemId: Number(id), quantity: Number.isInteger(quantity) ? quantity : 0 });
  }
  return { picks, reason: String(form.get('reason') ?? ''), note: String(form.get('note') ?? '').trim() };
}

export function checkReturnForm(v: ReturnFormValues): ReturnFormErrors {
  const errors: ReturnFormErrors = {};
  if (v.picks.length === 0) errors.items = 'Choose at least one product to return.';
  else if (v.picks.some((p) => p.quantity < 1 || p.quantity > 99)) errors.items = 'Choose how many of each product to return.';
  if (!isReturnReason(v.reason)) errors.reason = 'Choose a reason for the return.';
  if (v.note.length > NOTE_MAX) errors.note = `Please keep this under ${NOTE_MAX} characters.`;
  else if (v.reason === 'other' && !v.note) errors.note = 'Tell us briefly why you’re returning the products.';
  return errors;
}
