import type { SupabaseClient } from '@supabase/supabase-js';
import { getSecret } from 'astro:env/server';
import type { PoolClient } from 'pg';
import { benefitItems, INFO_KEYS, PRODUCT_LIMITS, usageItems, type ProductInfo, type ProductInput, type UsageItem } from '@/lib/products';
import { getPool } from './db';

/** Public Supabase Storage bucket for product photos (see db/schema.sql). Only admins can write to it. */
export const BUCKET = 'product-images';

export type Product = {
  id: string;
  slug: string;
  name: string;
  description: string;
  price_cents: number;
  stock: number;
  is_visible: boolean;
  /** The main photo (the first one), or null. */
  image_path: string | null;
  updated_at: Date;
  /** "How to use" list (JSON column; read through usageItems). */
  usage: UsageItem[];
  /** "Benefits and characteristics" lines (JSON column; read through benefitItems). */
  benefits: string[];
} & ProductInfo;

export type ProductImage = { id: string; path: string };

/** SQL for the main photo of the product aliased `p`. */
export const MAIN_IMAGE_SQL =
  '(select pi.path from product_images pi where pi.product_id = p.id order by pi.position, pi.id limit 1)';
const COLUMNS = `p.id, p.slug, p.name, p.description, p.price_cents, p.stock, p.is_visible, ${INFO_KEYS.map((k) => `p.${k}`).join(', ')}, p.usage, p.benefits,
  ${MAIN_IMAGE_SQL} as image_path, p.updated_at`;

/** Rows straight from the database: the JSON "How to use" list is checked before use. */
const tidy = <T extends { usage: unknown; benefits: unknown }>(rows: T[]) =>
  rows.map((r) => ({ ...r, usage: usageItems(r.usage), benefits: benefitItems(r.benefits) }));

/** Public address of a product photo. */
export function productImageUrl(path: string | null) {
  const base = getSecret('SUPABASE_URL');
  if (!path || !base) return null;
  return `${new URL(base).origin}/storage/v1/object/public/${BUCKET}/${path.split('/').map(encodeURIComponent).join('/')}`;
}

/** Products shown in the shop (visible ones), newest first. */
export async function getShopProducts() {
  const { rows } = await getPool().query<Product>(
    `select ${COLUMNS} from products p where p.is_visible order by p.created_at desc, p.id desc`,
  );
  return tidy(rows);
}

/** A visible product by its address, or null. */
export async function getShopProduct(slug: string) {
  if (!/^[a-z0-9-]{1,100}$/.test(slug)) return null;
  const { rows } = await getPool().query<Product>(`select ${COLUMNS} from products p where p.slug = $1 and p.is_visible`, [slug]);
  return tidy(rows)[0] ?? null;
}

/** The current address of a renamed product, from one of its old addresses, or null. */
export async function getRenamedSlug(oldSlug: string) {
  if (!/^[a-z0-9-]{1,100}$/.test(oldSlug)) return null;
  const { rows } = await getPool().query<{ slug: string }>(
    `select p.slug from product_old_slugs o join products p on p.id = o.product_id where o.slug = $1 and p.is_visible`,
    [oldSlug],
  );
  return rows[0]?.slug ?? null;
}

/** Every product, newest first (admin list). */
export async function getAllProducts() {
  const { rows } = await getPool().query<Product>(`select ${COLUMNS} from products p order by p.created_at desc, p.id desc`);
  return tidy(rows);
}

/** A product's name by id (any product, visible or not), for messages. Null if unknown. */
export async function getProductName(id: string | null | undefined) {
  if (!id || !/^\d+$/.test(id)) return null;
  const { rows } = await getPool().query<{ name: string }>('select name from products where id = $1', [id]);
  return rows[0]?.name ?? null;
}

export async function getProduct(id: string) {
  if (!/^\d+$/.test(id)) return null;
  const { rows } = await getPool().query<Product>(`select ${COLUMNS} from products p where p.id = $1`, [id]);
  return tidy(rows)[0] ?? null;
}

/** A product's photos in order (the first is the main one). */
export async function getProductImages(productId: string) {
  if (!/^\d+$/.test(productId)) return [];
  const { rows } = await getPool().query<ProductImage>(
    'select id::text, path from product_images where product_id = $1 order by position, id',
    [productId],
  );
  return rows;
}

export type SaveResult = { ok: true; id: string } | { ok: false; error: 'image-upload' };

/** `base`, or `base-2`, `base-3`… : the first address no other product uses. */
async function freeSlug(client: PoolClient, base: string, id?: string) {
  const { rows } = await client.query<{ slug: string }>(
    `select slug from products where (slug = $1 or slug like $1 || '-%') and id is distinct from $2::bigint`,
    [base, id ?? null],
  );
  const taken = new Set(rows.map((r) => r.slug));
  if (!taken.has(base)) return base;
  const stem = base.slice(0, PRODUCT_LIMITS.slug - 4).replace(/-+$/, '');
  for (let n = 2; ; n++) if (!taken.has(`${stem}-${n}`)) return `${stem}-${n}`;
}

const removeFiles = async (supabase: SupabaseClient, paths: string[]) => {
  if (!paths.length) return;
  const { error } = await supabase.storage.from(BUCKET).remove(paths);
  if (error) console.error('[products] removing images failed', error);
};

export type PhotoChanges = {
  /** New photos, added after the existing ones. */
  images?: File[];
  /** Ids of existing photos to delete. */
  removeIds?: string[];
  /** Ids of existing photos in the wanted order (others keep their place after these). */
  order?: string[];
};

/**
 * Creates (no `id`) or updates a product and its photos. New photos are uploaded first, then the rows are
 * saved, then removed photos are deleted from storage, so a failure never leaves a missing file behind.
 * `supabase` must be the admin's own client: the bucket only lets admins write.
 */
export async function saveProduct(
  supabase: SupabaseClient,
  input: ProductInput,
  { id, images = [], removeIds = [], order = [] }: PhotoChanges & { id?: string },
): Promise<SaveResult> {
  const storage = supabase.storage.from(BUCKET);
  const newPaths: string[] = [];
  for (const image of images) {
    const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[image.type] ?? 'jpg';
    // A new name on every upload, so a replaced photo is never served from a cache.
    const path = `${input.slug}-${crypto.randomUUID().slice(0, 8)}.${ext}`;
    const { error } = await storage.upload(path, image, { contentType: image.type, cacheControl: '31536000' });
    if (error) {
      console.error('[products] image upload failed', error);
      await removeFiles(supabase, newPaths);
      return { ok: false, error: 'image-upload' };
    }
    newPaths.push(path);
  }

  const pool = getPool();
  let savedId = '';
  let removedPaths: string[] = [];
  // Another product may take the same address between our check and the save: then try again.
  for (let attempt = 0; ; attempt++) {
    const client = await pool.connect();
    try {
      await client.query('begin');
      const slug = await freeSlug(client, input.slug, id);
      const values = [
        slug, input.name, input.description, input.priceCents, input.stock, input.isVisible,
        ...INFO_KEYS.map((k) => input.info[k]),
        JSON.stringify(input.usage),
        JSON.stringify(input.benefits),
      ];
      // The info columns are $7, $8…, then usage and benefits; the product id comes after them.
      const usageParam = `$${7 + INFO_KEYS.length}`;
      const benefitsParam = `$${8 + INFO_KEYS.length}`;
      const infoSet = [
        ...INFO_KEYS.map((k, i) => `${k} = $${7 + i}`),
        `usage = ${usageParam}::jsonb`,
        `benefits = ${benefitsParam}::jsonb`,
      ].join(', ');
      const idParam = `$${9 + INFO_KEYS.length}`;
      if (id) {
        const { rows } = await client.query<{ id: string; old_slug: string }>(
          `update products p set slug = $1, name = $2, description = $3, price_cents = $4, stock = $5, is_visible = $6,
                  ${infoSet}, updated_at = now()
             from (select slug as old_slug from products where id = ${idParam} for update) old
            where p.id = ${idParam}
            returning p.id, old.old_slug`,
          [...values, id],
        );
        if (!rows[0]) throw new Error(`product ${id} not found`);
        savedId = rows[0].id;
        // Renamed: the old address keeps working (redirects to the new one).
        if (rows[0].old_slug !== slug) {
          await client.query(
            `insert into product_old_slugs (slug, product_id) values ($1, $2)
             on conflict (slug) do update set product_id = excluded.product_id, created_at = now()`,
            [rows[0].old_slug, savedId],
          );
        }
      } else {
        const { rows } = await client.query<{ id: string }>(
          `insert into products (slug, name, description, price_cents, stock, is_visible, ${INFO_KEYS.join(', ')}, usage, benefits)
           values (${values.map((_, i) => `$${i + 1}${i >= values.length - 2 ? '::jsonb' : ''}`).join(', ')}) returning id`,
          values,
        );
        savedId = rows[0].id;
      }

      // Photos: drop the removed ones, put the rest in the chosen order, then add the new ones.
      const removed = await client.query<{ path: string }>(
        'delete from product_images where product_id = $1 and id::text = any($2::text[]) returning path',
        [savedId, removeIds],
      );
      const { rows: kept } = await client.query<{ id: string }>(
        'select id::text from product_images where product_id = $1 order by position, id',
        [savedId],
      );
      const rank = (imageId: string) => {
        const i = order.indexOf(imageId);
        return i === -1 ? order.length : i;
      };
      const ids = kept.map((r) => r.id).sort((a, b) => rank(a) - rank(b));
      await client.query(
        `update product_images i set position = o.pos - 1
           from unnest($2::bigint[]) with ordinality as o(id, pos)
          where i.id = o.id and i.product_id = $1`,
        [savedId, ids],
      );
      await client.query(
        `insert into product_images (product_id, path, position)
         select $1, path, $3 + pos - 1 from unnest($2::text[]) with ordinality as n(path, pos)`,
        [savedId, newPaths, ids.length],
      );

      await client.query('commit');
      removedPaths = removed.rows.map((r) => r.path);
      break;
    } catch (err) {
      await client.query('rollback').catch(() => {});
      if ((err as { code?: string }).code === '23505' && attempt < 3) continue;
      await removeFiles(supabase, newPaths);
      throw err;
    } finally {
      client.release();
    }
  }

  await removeFiles(supabase, removedPaths);
  return { ok: true, id: savedId };
}

/** Deletes a product and its photos. Returns false if it didn't exist. */
export async function deleteProduct(supabase: SupabaseClient, id: string) {
  if (!/^\d+$/.test(id)) return false;
  const { rows } = await getPool().query<{ paths: string[] | null }>(
    `with imgs as (select path from product_images where product_id = $1)
     delete from products where id = $1 returning (select array_agg(path) from imgs) as paths`,
    [id],
  );
  if (!rows[0]) return false;
  await removeFiles(supabase, rows[0].paths ?? []);
  return true;
}
