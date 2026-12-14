// Account forms: field checks. No server-only code here.
import { HONEYPOT, MIN_FILL_MS, isValidEmail, text } from './contact';

export { isValidEmail, text };
export const MIN_PASSWORD_LENGTH = 8;
export const LIMITS = { name: 100, email: 254, password: 72 } as const;

/** Same bot traps as the contact form: the hidden honeypot field and the time the page was shown. */
export function looksLikeBot(form: FormData, now: number) {
  if (text(form.get(HONEYPOT), 500) !== '') return true;
  const shownAt = Number(form.get('t'));
  return !Number.isFinite(shownAt) || shownAt <= 0 || now - shownAt < MIN_FILL_MS;
}

/** Checks a new password and its confirmation. Returns the errors to show next to each field. */
export function checkNewPassword(password: string, password2: string) {
  const errors: { password?: string; password2?: string } = {};
  if (password.length < MIN_PASSWORD_LENGTH) errors.password = `Please use at least ${MIN_PASSWORD_LENGTH} characters.`;
  else if (password.length > LIMITS.password) errors.password = `Please use at most ${LIMITS.password} characters.`;
  else if (password !== password2) errors.password2 = 'The two passwords don’t match.';
  return errors;
}

/** The name saved at registration (Supabase user metadata). */
export const displayName = (user: { user_metadata?: Record<string, unknown> }) =>
  typeof user.user_metadata?.full_name === 'string' ? user.user_metadata.full_name : '';
