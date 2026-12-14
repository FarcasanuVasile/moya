import { showToast, type Toast } from './toast';

/**
 * Cart forms without page reloads. Every cart form also works without JavaScript (normal POST and redirect);
 * this script only takes over when it runs, and falls back to the normal submit if a request fails.
 *
 * - <form data-ajax-cart="add">: POSTs with Accept: application/json; /cart/add answers with the message
 *   and the new item count. Shows a toast and updates the header badge.
 * - <form data-ajax-cart="update"> (cart page): POSTs normally; fetch follows the redirect to /cart, and the
 *   fresh [data-cart-root] (lines, progress bar, summary) replaces the current one. All prices and totals
 *   still come from the server.
 */

/** Updates the header cart icon (badge and screen reader label). */
function setCartCount(count: number) {
  const link = document.querySelector<HTMLElement>('[data-cart-link]');
  const badge = document.querySelector<HTMLElement>('[data-cart-badge]');
  if (link) link.setAttribute('aria-label', count ? `Cart, ${count} ${count === 1 ? 'item' : 'items'}` : 'Cart, empty');
  if (badge) {
    badge.textContent = count > 99 ? '99+' : String(count);
    badge.hidden = count === 0;
  }
}

/** Hides the cart page's Update buttons: with JavaScript, a quantity saves as soon as it changes. */
function enhanceCart(root: ParentNode = document) {
  root.querySelectorAll<HTMLElement>('[data-update-button]').forEach((b) => b.classList.add('sr-only'));
}

/** The form's address. Not form.action: a field named "action" would shadow it. */
const actionUrl = (form: HTMLFormElement) => new URL(form.getAttribute('action') ?? '', location.href).href;

async function addToCart(form: HTMLFormElement, body: FormData) {
  const res = await fetch(actionUrl(form), { method: 'POST', body, headers: { Accept: 'application/json' } });
  const data = (await res.json()) as Toast & { count: number | null; reload?: boolean };
  // The shop was switched off meanwhile: show the page again (without prices or buttons), no message.
  if (data.reload) {
    location.reload();
    return;
  }
  if (typeof data.count === 'number') setCartCount(data.count);
  // Back to 1, so pressing Add to cart again doesn't repeat a larger quantity by accident.
  if (data.ok) {
    const qty = form.querySelector<HTMLInputElement>('input[name=quantity]');
    if (qty) qty.value = '1';
  }
  showToast(data);
}

async function updateCart(form: HTMLFormElement, body: FormData) {
  const res = await fetch(actionUrl(form), { method: 'POST', body });
  if (!res.ok) throw new Error(`cart update: ${res.status}`);
  const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
  const fresh = doc.querySelector('[data-cart-root]');
  const current = document.querySelector('[data-cart-root]');
  // Redirected elsewhere (e.g. the shop was just closed): go there.
  if (!fresh || !current) {
    location.href = res.url;
    return;
  }
  // Put focus back where it was (same id), or on the heading if that element is gone (a removed line).
  const focusedId = document.activeElement?.id;
  current.replaceWith(fresh);
  enhanceCart(fresh);
  const badge = doc.querySelector('[data-cart-badge]');
  setCartCount(badge && !(badge as HTMLElement).hidden ? Number(badge.textContent?.replace('+', '')) : 0);
  const refocus = (focusedId && document.getElementById(focusedId)) || document.getElementById('cart-heading');
  refocus?.focus({ preventScroll: true });
  showToast({ text: 'Your cart has been updated.', ok: true });
}

document.addEventListener('submit', async (event) => {
  const form = event.target as HTMLFormElement;
  const kind = form.dataset.ajaxCart;
  if (!kind) return;
  event.preventDefault();
  if (form.dataset.busy) return;
  form.dataset.busy = '1';
  const submitter = (event as SubmitEvent).submitter as HTMLButtonElement | null;
  const body = new FormData(form, submitter);
  const buttons = form.querySelectorAll<HTMLButtonElement>('button');
  buttons.forEach((b) => (b.disabled = true));
  let failed = false;
  try {
    if (kind === 'add') await addToCart(form, body);
    else await updateCart(form, body);
  } catch (err) {
    console.error(err);
    failed = true;
  }
  delete form.dataset.busy;
  buttons.forEach((b) => (b.disabled = false));
  if (failed) {
    // Do it the normal way (full page load), which shows the server's message. form.submit() leaves out the
    // pressed button (e.g. action=remove), so copy it into a hidden field first.
    if (submitter?.name) {
      const hidden = Object.assign(document.createElement('input'), { type: 'hidden', name: submitter.name, value: submitter.value });
      form.append(hidden);
    }
    form.submit();
  }
});

// Quantities on the cart page save shortly after they change (arrows can fire several changes in a row).
const timers = new WeakMap<HTMLInputElement, ReturnType<typeof setTimeout>>();
document.addEventListener('change', (event) => {
  const input = event.target as HTMLInputElement;
  if (!input.matches?.('input[data-autosubmit]')) return;
  clearTimeout(timers.get(input));
  timers.set(
    input,
    setTimeout(() => {
      if (input.checkValidity()) input.form?.requestSubmit();
      else input.reportValidity();
    }, 400),
  );
});

enhanceCart();
