import type { AstroCookies } from 'astro';
import { getPool } from './db';
import { MAIN_IMAGE_SQL } from './products';

/**
 * Carts live in the database (see db/schema.sql). A guest's cart id is kept in an httpOnly cookie;
 * a logged-in customer's cart is found by their user id. Prices and stock are always read from `products`.
 */
const COOKIE = 'moya_cart';
const COOKIE_MAX_AGE = 60 * 60 * 24 * 60; // 60 days
/** Most of one product per order. */
export const MAX_QUANTITY = 20;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type CartContext = { cookies: AstroCookies; locals: App.Locals };

/** Max quantity a customer may have of a product with this much stock. */
export const maxQuantity = (stock: number) => Math.max(0, Math.min(stock, MAX_QUANTITY));

const guestCartId = (cookies: AstroCookies) => {
  const v = cookies.get(COOKIE)?.value;
  return v && UUID.test(v) ? v : null;
};

/** True if the request carries a guest cart cookie (used by the middleware to decide whether to merge). */
export const hasGuestCart = (cookies: AstroCookies) => guestCartId(cookies) !== null;

/**
 * Moves a guest cart into the user's cart, adding up quantities, then forgets the guest cookie.
 * Called by the middleware on the first request after logging in (any way: form, email link, signup).
 */
export async function mergeGuestCart(cookies: AstroCookies, userId: string) {
  const guest = guestCartId(cookies);
  if (!guest) return;
  const client = await getPool().connect();
  try {
    await client.query('begin');
    const { rows: items } = await client.query<{ n: number }>(
      `select count(*)::int as n from cart_items i join carts c on c.id = i.cart_id
        where c.id = $1 and c.user_id is null`,
      [guest],
    );
    if (items[0].n > 0) {
      const { rows } = await client.query<{ id: string }>(
        `insert into carts (user_id) values ($1)
         on conflict (user_id) do update set updated_at = now() returning id`,
        [userId],
      );
      await client.query(
        `insert into cart_items (cart_id, product_id, quantity)
         select $1, product_id, quantity from cart_items where cart_id = $2
         on conflict (cart_id, product_id) do update
           set quantity = least(cart_items.quantity + excluded.quantity, ${MAX_QUANTITY})`,
        [rows[0].id, guest],
      );
    }
    await client.query('delete from carts where id = $1 and user_id is null', [guest]);
    await client.query('commit');
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  cookies.delete(COOKIE, { path: '/' });
}

/** The current cart's id: the user's cart when logged in, otherwise the guest cart. Creates one if asked. */
async function getCartId(ctx: CartContext, create: boolean): Promise<string | null> {
  const user = await ctx.locals.getUser();
  const pool = getPool();
  if (user) {
    if (create) {
      const { rows } = await pool.query<{ id: string }>(
        `insert into carts (user_id) values ($1)
         on conflict (user_id) do update set updated_at = now() returning id`,
        [user.id],
      );
      return rows[0].id;
    }
    const { rows } = await pool.query<{ id: string }>('select id from carts where user_id = $1', [user.id]);
    return rows[0]?.id ?? null;
  }

  const guest = guestCartId(ctx.cookies);
  if (guest) {
    const { rowCount } = await pool.query('select 1 from carts where id = $1 and user_id is null', [guest]);
    if (rowCount) return guest;
  }
  if (!create) return null;

  // Forget guest carts nobody has touched for 90 days (cheap: indexed, and only when a new cart is made).
  await pool.query(`delete from carts where user_id is null and updated_at < now() - interval '90 days'`);
  const { rows } = await pool.query<{ id: string }>('insert into carts default values returning id');
  ctx.cookies.set(COOKIE, rows[0].id, {
    path: '/',
    httpOnly: true,
    secure: import.meta.env.PROD,
    sameSite: 'lax',
    maxAge: COOKIE_MAX_AGE,
  });
  return rows[0].id;
}

/** Number of items in the cart (for the header badge). Only products that can still be bought count. */
export async function getCartCount(ctx: CartContext) {
  const cartId = await getCartId(ctx, false);
  if (!cartId) return 0;
  const { rows } = await getPool().query<{ n: number }>(
    `select coalesce(sum(least(i.quantity, p.stock)), 0)::int as n
       from cart_items i join products p on p.id = i.product_id
      where i.cart_id = $1 and p.is_visible and p.stock > 0`,
    [cartId],
  );
  return rows[0].n;
}

export type AddResult = 'added' | 'limited' | 'out-of-stock' | 'unavailable';

/** Adds a product. Never goes over the stock (or MAX_QUANTITY): returns 'limited' when it had to stop there. */
export async function addToCart(ctx: CartContext, productId: string, quantity: number): Promise<AddResult> {
  if (!/^\d+$/.test(productId) || !Number.isInteger(quantity) || quantity < 1) return 'unavailable';
  const { rows: products } = await getPool().query<{ stock: number }>(
    'select stock from products where id = $1 and is_visible',
    [productId],
  );
  if (!products[0]) return 'unavailable';
  const max = maxQuantity(products[0].stock);
  if (max === 0) return 'out-of-stock';

  const cartId = (await getCartId(ctx, true))!;
  const { rows: current } = await getPool().query<{ quantity: number }>(
    'select quantity from cart_items where cart_id = $1 and product_id = $2',
    [cartId, productId],
  );
  const wanted = (current[0]?.quantity ?? 0) + quantity;
  const final = Math.min(wanted, max);
  await getPool().query(
    `insert into cart_items (cart_id, product_id, quantity) values ($1, $2, $3)
     on conflict (cart_id, product_id) do update set quantity = excluded.quantity`,
    [cartId, productId, final],
  );
  await getPool().query('update carts set updated_at = now() where id = $1', [cartId]);
  return final < wanted ? 'limited' : 'added';
}

/** Changes a product's quantity (0 removes it). Capped by stock. */
export async function setCartQuantity(ctx: CartContext, productId: string, quantity: number) {
  const cartId = await getCartId(ctx, false);
  if (!cartId || !/^\d+$/.test(productId) || !Number.isInteger(quantity)) return;
  if (quantity <= 0) {
    await getPool().query('delete from cart_items where cart_id = $1 and product_id = $2', [cartId, productId]);
  } else {
    await getPool().query(
      `update cart_items i set quantity = greatest(1, least($3::int, p.stock, ${MAX_QUANTITY}))
         from products p where p.id = i.product_id and i.cart_id = $1 and i.product_id = $2`,
      [cartId, productId, quantity],
    );
  }
  await getPool().query('update carts set updated_at = now() where id = $1', [cartId]);
}

export type CartLine = {
  productId: string;
  slug: string;
  name: string;
  imagePath: string | null;
  priceCents: number;
  quantity: number;
  /** Most this line can be set to now. */
  max: number;
  /** False when the product was hidden or sold out: not counted in the total. */
  available: boolean;
  lineCents: number;
};

/**
 * The cart's contents with current prices. Quantities above the stock left are lowered (and saved), and
 * `adjusted` lists the products this happened to, so the page can say so.
 */
export async function getCart(ctx: CartContext) {
  const cartId = await getCartId(ctx, false);
  if (!cartId) return { lines: [] as CartLine[], subtotalCents: 0, count: 0, adjusted: [] as string[] };

  const { rows } = await getPool().query<{
    product_id: string;
    slug: string;
    name: string;
    image_path: string | null;
    price_cents: number;
    stock: number;
    is_visible: boolean;
    quantity: number;
  }>(
    `select i.product_id, p.slug, p.name, ${MAIN_IMAGE_SQL} as image_path, p.price_cents, p.stock, p.is_visible, i.quantity
       from cart_items i join products p on p.id = i.product_id
      where i.cart_id = $1
      order by i.added_at, p.name`,
    [cartId],
  );

  const adjusted: string[] = [];
  const lines = rows.map((r): CartLine => {
    const max = r.is_visible ? maxQuantity(r.stock) : 0;
    const available = max > 0;
    let quantity = r.quantity;
    if (available && quantity > max) {
      quantity = max;
      adjusted.push(r.name);
    }
    return {
      productId: r.product_id,
      slug: r.slug,
      name: r.name,
      imagePath: r.image_path,
      priceCents: r.price_cents,
      quantity,
      max,
      available,
      lineCents: available ? r.price_cents * quantity : 0,
    };
  });

  for (const l of lines) {
    const saved = rows.find((r) => r.product_id === l.productId)!.quantity;
    if (l.available && l.quantity !== saved) {
      await getPool().query('update cart_items set quantity = $3 where cart_id = $1 and product_id = $2', [
        cartId,
        l.productId,
        l.quantity,
      ]);
    }
  }

  const available = lines.filter((l) => l.available);
  return {
    lines,
    subtotalCents: available.reduce((sum, l) => sum + l.lineCents, 0),
    count: available.reduce((sum, l) => sum + l.quantity, 0),
    adjusted,
  };
}
