import type { APIRoute } from 'astro';

/** Old or guessed /shop addresses: the shop lives at /products (whether the shop module is on or off). */
export const GET: APIRoute = ({ params, redirect }) => redirect(params.path ? `/products/${params.path}` : '/products', 301);
