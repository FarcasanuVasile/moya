import type { User } from '@supabase/supabase-js';
import { getSecret } from 'astro:env/server';
import { getPool } from './db';

/** True if the user's email is confirmed and listed in the admins table. */
export async function isAdmin(user: User | null) {
  // An unconfirmed email could belong to anyone, so it never grants admin access.
  if (!user?.email || !user.email_confirmed_at || !getSecret('DATABASE_URL')) return false;
  const { rowCount } = await getPool().query('select 1 from admins where email = $1', [user.email.toLowerCase()]);
  return rowCount === 1;
}

/**
 * The access check every admin page starts with. Returns the admin user, or the response to send instead:
 * guests go to log in (and come back), everyone else gets the normal "page not found".
 *   const admin = await requireAdmin(Astro);
 *   if (admin instanceof Response) return admin;
 */
export async function requireAdmin(Astro: {
  locals: App.Locals;
  url: URL;
  redirect: (path: string) => Response;
  rewrite: (path: string) => Promise<Response>;
  response: { headers: Headers };
}): Promise<User | Response> {
  const user = await Astro.locals.getUser();
  if (!user) return Astro.redirect(`/account/login?next=${encodeURIComponent(Astro.url.pathname)}`);
  if (!(await isAdmin(user))) return Astro.rewrite('/404');
  Astro.response.headers.set('cache-control', 'private, no-store');
  return user;
}
