import type { APIRoute } from 'astro';

/** POST /account/logout: ends the session. A POST, so a link on another site can't log people out. */
export const POST: APIRoute = async ({ locals, redirect }) => {
  try {
    await locals.supabase().auth.signOut();
  } catch (err) {
    console.error('[auth] signOut failed', err);
  }
  return redirect('/', 303);
};
