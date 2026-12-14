/** Pop-up message at the bottom right (markup in Toast.astro, which every page includes). */
export type Toast = { text: string; ok: boolean; cartLink?: boolean };

const TOAST_MS = 5000;
/** Most messages shown at once; the oldest goes first. */
const MAX_TOASTS = 3;

export function showToast({ text, ok, cartLink }: Toast) {
  const region = document.getElementById('toast-region');
  const template = document.getElementById('toast-template') as HTMLTemplateElement | null;
  if (!region || !template) return;
  // Several messages are listed one under another (newest at the bottom), never on top of each other.
  while (region.children.length >= MAX_TOASTS) region.firstElementChild?.remove();
  const toast = (template.content.firstElementChild as HTMLElement).cloneNode(true) as HTMLElement;
  toast.classList.add(ok ? 'border-sage-dark' : 'border-red-800');
  const textEl = toast.querySelector<HTMLElement>('[data-toast-text]')!;
  textEl.textContent = text;
  if (!ok) textEl.classList.add('text-red-800');
  if (cartLink) toast.querySelector<HTMLElement>('[data-toast-link]')!.hidden = false;
  const close = () => {
    toast.style.opacity = '0';
    setTimeout(() => toast.remove(), 300);
  };
  toast.querySelector('[data-toast-close]')!.addEventListener('click', close);
  region.append(toast);
  // Stay while the pointer or keyboard focus is on it.
  let timer = setTimeout(close, TOAST_MS);
  const pause = () => clearTimeout(timer);
  const resume = () => (timer = setTimeout(close, TOAST_MS));
  toast.addEventListener('mouseenter', pause);
  toast.addEventListener('mouseleave', resume);
  toast.addEventListener('focusin', pause);
  toast.addEventListener('focusout', resume);
}


/** Removes the current message, e.g. when an error replaces an earlier "saved". */
export function hideToast() {
  document.getElementById('toast-region')?.replaceChildren();
}
