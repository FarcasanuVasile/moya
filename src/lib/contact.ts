// Contact form: field checks and bot filtering. No database or server-only code here.

export const LIMITS = { name: 100, email: 254, messageMin: 10, messageMax: 5000, links: 2 } as const;
/** Real people take a few seconds to fill the form in; bots post it instantly. */
export const MIN_FILL_MS = 3000;
/** Name of the hidden field people never see. Something a bot wants to fill. */
export const HONEYPOT = 'website';

export type ContactInput = { name: string; email: string; message: string };
export type ContactErrors = Partial<Record<keyof ContactInput, string>>;

export type ContactCheck =
  /** Looks fine: save it. */
  | { kind: 'ok'; input: ContactInput }
  /** A person probably made a mistake: show these errors next to the fields. */
  | { kind: 'invalid'; input: ContactInput; errors: ContactErrors }
  /** Almost certainly a bot: pretend it worked and drop it, so the bot learns nothing. */
  | { kind: 'bot'; reason: string };

export const text = (v: FormDataEntryValue | null, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
export const isValidEmail = (email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
const countLinks = (s: string) => s.match(/https?:\/\/|www\.|\[url|<a\s/gi)?.length ?? 0;

/** Reads and checks a submitted contact form. `now` is the server time in ms. */
export function checkContactForm(form: FormData, now: number): ContactCheck {
  // 1. Honeypot: hidden from people (and screen readers), so anything in it came from a bot.
  if (text(form.get(HONEYPOT), 500) !== '') return { kind: 'bot', reason: 'honeypot' };

  // 2. Timing: the page puts the time it was shown in a hidden field.
  const shownAt = Number(form.get('t'));
  if (!Number.isFinite(shownAt) || shownAt <= 0) return { kind: 'bot', reason: 'no timestamp' };
  if (now - shownAt < MIN_FILL_MS) return { kind: 'bot', reason: 'too fast' };

  const input: ContactInput = {
    name: text(form.get('name'), LIMITS.name),
    email: text(form.get('email'), LIMITS.email).toLowerCase(),
    // Keep line breaks, but no more than two in a row.
    message: text(form.get('message'), LIMITS.messageMax).replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n'),
  };

  // 3. Content typical of spam that no customer writes.
  if (/\[url=|<a\s+href/i.test(input.message)) return { kind: 'bot', reason: 'markup links' };
  if (countLinks(input.name) > 0) return { kind: 'bot', reason: 'link in name' };

  // 4. Ordinary mistakes a person can fix.
  const errors: ContactErrors = {};
  if (!input.name) errors.name = 'Please tell us your name.';
  if (!input.email) errors.email = 'Please enter your email, so we can reply.';
  else if (!isValidEmail(input.email)) errors.email = 'This email address doesn’t look right. Please check it.';
  if (input.message.length < LIMITS.messageMin) errors.message = 'Please write a little more, at least 10 characters.';
  else if (countLinks(input.message) > LIMITS.links) errors.message = `Please include at most ${LIMITS.links} links.`;

  return Object.keys(errors).length ? { kind: 'invalid', input, errors } : { kind: 'ok', input };
}
