import type { APIRoute } from 'astro';
import type { EmailOtpType } from '@supabase/supabase-js';
import { safeNext } from '../../lib/server/supabase';

/**
 * Where the links in Supabase's signup and password-reset emails lead.
 * - `?code=…` (Supabase's default email templates): works only in the browser used to register.
 * - `?token_hash=…&type=…`: works in any browser or device. To use it, set in Supabase → Authentication → Emails:
 *   "Confirm signup" link: {{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email&next=/account
 *   "Reset password" link: {{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery&next=/account/new-password
 */
export const GET: APIRoute = async ({ url, locals, redirect }) => {
  const next = safeNext(url.searchParams.get('next'));
  const tokenHash = url.searchParams.get('token_hash');
  const type = url.searchParams.get('type') as EmailOtpType | null;
  const code = url.searchParams.get('code');
  try {
    const auth = locals.supabase().auth;
    if (tokenHash && type) {
      const { error } = await auth.verifyOtp({ type, token_hash: tokenHash });
      if (!error) return redirect(next, 303);
    } else if (code) {
      const { error } = await auth.exchangeCodeForSession(code);
      if (!error) return redirect(next, 303);
    }
  } catch (err) {
    console.error('[auth] email confirmation failed', err);
  }
  // An expired reset link sends the customer to ask for a new one; anything else goes to log in.
  const isReset = type === 'recovery' || next.startsWith('/account/new-password');
  return redirect(isReset ? '/account/forgot-password?error=link' : '/account/login?error=confirm', 303);
};
