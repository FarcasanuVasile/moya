import { createServerClient, parseCookieHeader } from '@supabase/ssr';
import type { AstroCookies } from 'astro';
import { getSecret } from 'astro:env/server';

/** Whether Supabase Auth is configured. Without it the account pages show a "not available" message. */
export const authConfigured = () => Boolean(getSecret('SUPABASE_URL') && getSecret('SUPABASE_ANON_KEY'));

/** A Supabase client for one request. The session lives in cookies; all auth calls happen on the server. */
export function createSupabase({ request, cookies }: { request: Request; cookies: AstroCookies }) {
  const url = getSecret('SUPABASE_URL');
  const key = getSecret('SUPABASE_ANON_KEY');
  if (!url || !key) throw new Error('SUPABASE_URL and SUPABASE_ANON_KEY must be set');

  // Keep only the project origin: a URL copied with /rest/v1/ breaks every auth request.
  return createServerClient(new URL(url).origin, key, {
    auth: { flowType: 'pkce' },
    cookies: {
      getAll: () => parseCookieHeader(request.headers.get('cookie') ?? ''),
      setAll: (list) => list.forEach(({ name, value, options }) => cookies.set(name, value, options)),
    },
  });
}

/** Only allows redirects to paths on this site, never to another domain. */
export const safeNext = (next: unknown, fallback = '/account') =>
  typeof next === 'string' && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/\\') ? next : fallback;

export const GENERIC_ERROR = 'Something went wrong. Please try again.';

/** Supabase auth errors in plain English. */
export function authErrorMessage(error: { code?: string; message: string; status?: number }) {
  switch (error.code) {
    case 'invalid_credentials':
      return 'The email or password is not correct.';
    case 'email_not_confirmed':
      return 'Your account isn’t confirmed yet. Please click the link in the email we sent you.';
    case 'user_already_exists':
    case 'email_exists':
      return 'There’s already an account with this email. Please log in instead.';
    case 'same_password':
      return 'Your new password must be different from the old one.';
    case 'weak_password':
      return 'That password is too easy to guess. Please choose a longer one, with letters and numbers.';
    case 'over_email_send_rate_limit':
    case 'over_request_rate_limit':
      return 'Too many attempts. Please wait a few minutes and try again.';
    case 'email_address_invalid':
      return 'This email address doesn’t look right. Please check it.';
    case 'signup_disabled':
      return 'New accounts can’t be created at the moment.';
    default:
      console.error('[auth] error', error);
      return GENERIC_ERROR;
  }
}
