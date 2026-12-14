import type { APIRoute } from 'astro';
import { NOTICES, noticeText, type NoticeKey } from '../../lib/notices';
import { addToCart, getCartCount } from '../../lib/server/cart';
import { getShopSettings } from '../../lib/server/settings';
import { getProductName } from '../../lib/server/products';
import { safeNext } from '../../lib/server/supabase';

/**
 * POST /cart/add (product_id, quantity, back). Refused when the shop module is off, without a message (nothing may
 * hint at selling then): the page is simply shown again, now without prices or buttons.
 * - From the cart script (Accept: application/json): answers { notice, text, ok, cartLink, count }.
 * - From a plain form (no JavaScript): returns to the page it came from with ?notice=… to show the message.
 */
export const POST: APIRoute = async ({ request, cookies, locals, redirect }) => {
  const wantsJson = (request.headers.get('accept') ?? '').includes('application/json');
  const fd = await request.formData();
  const ctx = { cookies, locals };

  const respond = async (notice: NoticeKey, product?: string) => {
    if (wantsJson) {
      let count: number | null = null;
      let name: string | null = null;
      try {
        [count, name] = await Promise.all([getCartCount(ctx), getProductName(product)]);
      } catch (err) {
        console.error('[cart] count failed', err);
      }
      return Response.json(
        { notice, ...NOTICES[notice], text: noticeText(notice, name), count },
        { status: notice === 'cart-error' ? 500 : 200, headers: { 'cache-control': 'no-store' } },
      );
    }
    const url = new URL(safeNext(fd.get('back'), '/products'), 'http://x');
    url.searchParams.set('notice', notice);
    if (product) url.searchParams.set('product', product);
    return redirect(url.pathname + url.search, 303);
  };

  // Read fresh: a shop that was just closed must refuse straight away. The script reloads the page; a plain form
  // goes back to it. Either way the page now renders without prices or buttons, and no message is shown.
  if (!(await getShopSettings({ fresh: true })).shopEnabled) {
    if (wantsJson) return Response.json({ reload: true }, { headers: { 'cache-control': 'no-store' } });
    return redirect(safeNext(fd.get('back'), '/products'), 303);
  }

  const productId = String(fd.get('product_id') ?? '');
  const quantity = Number(fd.get('quantity') ?? 1);
  try {
    const result = await addToCart(ctx, productId, Number.isInteger(quantity) && quantity > 0 ? quantity : 1);
    return respond(result, productId);
  } catch (err) {
    console.error('[cart] add failed', err);
    return respond('cart-error');
  }
};
