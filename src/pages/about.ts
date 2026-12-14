import type { APIRoute } from 'astro';

/** The brand page is /our-brand; /about is a common guess, so send it there. */
export const GET: APIRoute = ({ redirect }) => redirect('/our-brand', 301);
