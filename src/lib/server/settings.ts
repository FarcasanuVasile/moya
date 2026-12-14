import { getSecret } from 'astro:env/server';
import { getPool } from './db';

export type ShopSettings = {
  shopEnabled: boolean;
  /** Orders with a subtotal of at least this (euro cents) get free delivery. Null: no free delivery offer. */
  freeDeliveryFromCents: number | null;
  /** Delivery price (euro cents) when free delivery isn't reached. 0: delivery is always free. */
  deliveryPriceCents: number;
  /** Card payments (with Apple Pay / Google Pay) offered at checkout. */
  cardEnabled: boolean;
  /** iDEAL payments offered at checkout. */
  idealEnabled: boolean;
  /** Pay on delivery offered at checkout. */
  codEnabled: boolean;
};

type Row = { shop_enabled: boolean; free_delivery_from_cents: number | null; delivery_price_cents: number; card_enabled: boolean; ideal_enabled: boolean; cod_enabled: boolean };
const fromRow = (r: Row): ShopSettings => ({
  shopEnabled: r.shop_enabled,
  freeDeliveryFromCents: r.free_delivery_from_cents,
  deliveryPriceCents: r.delivery_price_cents,
  cardEnabled: r.card_enabled,
  idealEnabled: r.ideal_enabled,
  codEnabled: r.cod_enabled,
});
const SELECT = 'select shop_enabled, free_delivery_from_cents, delivery_price_cents, card_enabled, ideal_enabled, cod_enabled from shop_settings where id = 1';

/** Used in development when there is no database. Matches the column defaults in db/schema.sql. */
const DEFAULT_SETTINGS: ShopSettings = { shopEnabled: true, freeDeliveryFromCents: null, deliveryPriceCents: 0, cardEnabled: true, idealEnabled: true, codEnabled: true };
/** Used when the database can't be read: show the catalog only, never prices or checkout. */
const FAIL_CLOSED: ShopSettings = { shopEnabled: false, freeDeliveryFromCents: null, deliveryPriceCents: 0, cardEnabled: false, idealEnabled: false, codEnabled: false };

// Every page reads the settings (header and footer), so keep them briefly per server instance
// instead of querying on each request. A change in admin shows up within this time.
const CACHE_MS = 30_000;
let cached: { value: ShopSettings; at: number } | undefined;

/**
 * The shop settings saved by the admin.
 * Pages may use the cached value; endpoints that take orders (add to cart, checkout) must pass
 * `{ fresh: true }` so a shop that was just closed refuses straight away.
 */
export async function getShopSettings({ fresh = false } = {}): Promise<ShopSettings> {
  if (!fresh && cached && Date.now() - cached.at < CACHE_MS) return cached.value;

  if (!getSecret('DATABASE_URL')) {
    if (import.meta.env.DEV) return DEFAULT_SETTINGS;
    console.error('[settings] DATABASE_URL is not set; treating the shop as closed.');
    return FAIL_CLOSED;
  }

  try {
    const { rows } = await getPool().query<Row>(SELECT);
    const value: ShopSettings = rows[0] ? fromRow(rows[0]) : DEFAULT_SETTINGS;
    cached = { value, at: Date.now() };
    return value;
  } catch (err) {
    console.error('[settings] Could not read shop_settings; treating the shop as closed.', err);
    return FAIL_CLOSED;
  }
}

/** Saves some of the shop settings (admin only: check access before calling). Others are left as they are. */
export async function saveShopSettings(changes: Partial<ShopSettings>) {
  // Read straight from the database (not getShopSettings, which falls back to "closed" on errors): a failed
  // read must stop the save, never quietly close the shop.
  const { rows } = await getPool().query<Row>(SELECT);
  const current: ShopSettings = rows[0] ? fromRow(rows[0]) : DEFAULT_SETTINGS;
  const next = { ...current, ...changes };
  await getPool().query(
    `insert into shop_settings (id, shop_enabled, free_delivery_from_cents, delivery_price_cents, card_enabled, ideal_enabled, cod_enabled, updated_at)
     values (1, $1, $2, $3, $4, $5, $6, now())
     on conflict (id) do update set shop_enabled = excluded.shop_enabled,
       free_delivery_from_cents = excluded.free_delivery_from_cents,
       delivery_price_cents = excluded.delivery_price_cents, card_enabled = excluded.card_enabled,
       ideal_enabled = excluded.ideal_enabled, cod_enabled = excluded.cod_enabled, updated_at = now()`,
    [next.shopEnabled, next.freeDeliveryFromCents, next.deliveryPriceCents, next.cardEnabled, next.idealEnabled, next.codEnabled],
  );
  cached = { value: next, at: Date.now() };
}
