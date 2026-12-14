import { defineMiddleware } from 'astro:middleware';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import { createSupabase } from './lib/server/supabase';
import { hasGuestCart, mergeGuestCart } from './lib/server/cart';
import { logPageView } from './lib/server/page-views';

const SESSION_COOKIE = /(^|;\s*)sb-[^=]*-auth-token/;

// Gives server-rendered routes `locals.supabase()` and `locals.getUser()`.
export const onRequest = defineMiddleware(async (context, next) => {
  if (context.isPrerendered) return next();

  let client: SupabaseClient | undefined;
  let user: Promise<User | null> | undefined;
  context.locals.supabase = () => (client ??= createSupabase(context));
  context.locals.getUser = () =>
    (user ??= (async () => {
      // Visitors without a Supabase session cookie are guests: no need to ask Supabase.
      if (!SESSION_COOKIE.test(context.request.headers.get('cookie') ?? '')) return null;
      try {
        // getUser() checks the session with Supabase, so a forged or expired cookie isn't trusted.
        const { data } = await context.locals.supabase().auth.getUser();
        return data.user ?? null;
      } catch (err) {
        console.error('[auth] getUser failed', err);
        return null;
      }
    })());

  // With a session cookie, check it now, before the page renders: if Supabase refreshes the session, the
  // new cookies must be set before the response starts streaming (the header and cart need the user anyway).
  if (SESSION_COOKIE.test(context.request.headers.get('cookie') ?? '')) {
    const current = await context.locals.getUser();
    // First request after logging in (by any route) with a guest cart: move it into the account.
    if (current && hasGuestCart(context.cookies)) {
      try {
        await mergeGuestCart(context.cookies, current.id);
      } catch (err) {
        console.error('[cart] merging the guest cart failed', err);
      }
    }
  }
  const response = await next();
  // TEMPORARY (testing only, remove before launch): see src/lib/server/page-views.ts.
  try {
    const userId = SESSION_COOKIE.test(context.request.headers.get('cookie') ?? '')
      ? ((await context.locals.getUser())?.id ?? null)
      : null;
    logPageView(context, response, userId);
  } catch (err) {
    console.error('[page-views] logging failed', err);
  }
  return response;
});
