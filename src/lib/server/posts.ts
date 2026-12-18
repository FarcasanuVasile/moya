import type { SupabaseClient } from '@supabase/supabase-js';
import type { PoolClient } from 'pg';
import { POST_LIMITS, type PostInput } from '@/lib/posts';
import { getPool } from './db';
import { BUCKET } from './products';

export type Post = {
  id: string;
  slug: string;
  title: string;
  intro: string;
  body: string;
  /** The author's current name (from their account), or the name saved with the post. */
  author: string;
  /** The author's profile photo (path in the "avatars" bucket), or null. */
  author_avatar: string | null;
  /** The day the post was created (YYYY-MM-DD). */
  published_on: string;
  image_path: string | null;
  image_alt: string;
  is_published: boolean;
};

// The date as text: pg would turn a date column into a JavaScript Date at local midnight.
// The author's name and photo come from their account, so a changed name or photo shows on every post.
const COLUMNS = `p.id::text, p.slug, p.title, p.intro, p.body,
  coalesce(nullif(u.raw_user_meta_data->>'full_name', ''), p.author) as author, pr.avatar_path as author_avatar,
  to_char(p.published_on, 'YYYY-MM-DD') as published_on, p.image_path, p.image_alt, p.is_published`;
const FROM = `posts p left join auth.users u on u.id = p.author_id left join profiles pr on pr.user_id = p.author_id`;
const ORDER = 'order by p.published_on desc, p.id desc';
const SLUG = /^[a-z0-9-]{1,100}$/;

/** Published posts, newest first (the blog page). */
export async function getPublishedPosts() {
  const { rows } = await getPool().query<Post>(`select ${COLUMNS} from ${FROM} where p.is_published ${ORDER}`);
  return rows;
}

/** A published post by its address, or null. */
export async function getPublishedPost(slug: string) {
  if (!SLUG.test(slug)) return null;
  const { rows } = await getPool().query<Post>(`select ${COLUMNS} from ${FROM} where p.slug = $1 and p.is_published`, [slug]);
  return rows[0] ?? null;
}

/** The current address of a renamed post, from one of its old addresses, or null. */
export async function getRenamedPostSlug(oldSlug: string) {
  if (!SLUG.test(oldSlug)) return null;
  const { rows } = await getPool().query<{ slug: string }>(
    'select p.slug from post_old_slugs o join posts p on p.id = o.post_id where o.slug = $1 and p.is_published',
    [oldSlug],
  );
  return rows[0]?.slug ?? null;
}

/** Every post, drafts included (admin list). */
export async function getAllPosts() {
  const { rows } = await getPool().query<Post>(`select ${COLUMNS} from ${FROM} ${ORDER}`);
  return rows;
}

export async function getPost(id: string) {
  if (!/^\d+$/.test(id)) return null;
  const { rows } = await getPool().query<Post>(`select ${COLUMNS} from ${FROM} where p.id = $1`, [id]);
  return rows[0] ?? null;
}

/** `base`, or `base-2`, `base-3`…: the first address no other post uses. */
async function freeSlug(client: PoolClient, base: string, id?: string) {
  const { rows } = await client.query<{ slug: string }>(
    `select slug from posts where (slug = $1 or slug like $1 || '-%') and id is distinct from $2::bigint`,
    [base, id ?? null],
  );
  const taken = new Set(rows.map((r) => r.slug));
  if (!taken.has(base)) return base;
  const stem = base.slice(0, POST_LIMITS.slug - 4).replace(/-+$/, '');
  for (let n = 2; ; n++) if (!taken.has(`${stem}-${n}`)) return `${stem}-${n}`;
}

const removeFile = async (supabase: SupabaseClient, path: string | null) => {
  if (!path) return;
  const { error } = await supabase.storage.from(BUCKET).remove([path]);
  if (error) console.error('[posts] removing image failed', error);
};

export type SavePostResult = { ok: true; id: string } | { ok: false; error: 'image-upload' };

/**
 * Creates (no `id`, with `author`: the admin writing it) or updates a post. The author and date are set when
 * the post is created and never change. A new photo is uploaded first and replaces the old one, which is
 * deleted from storage after the row is saved. `supabase` must be the admin's own client.
 */
export async function savePost(
  supabase: SupabaseClient,
  input: PostInput,
  { id, author, image, removeImage = false }: { id?: string; author?: { id: string; name: string }; image?: File; removeImage?: boolean },
): Promise<SavePostResult> {
  let newPath: string | null = null;
  if (image) {
    const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[image.type] ?? 'jpg';
    // A new name on every upload, so a replaced photo is never served from a cache.
    newPath = `blog/${input.slug}-${crypto.randomUUID().slice(0, 8)}.${ext}`;
    const { error } = await supabase.storage
      .from(BUCKET)
      .upload(newPath, image, { contentType: image.type, cacheControl: '31536000' });
    if (error) {
      console.error('[posts] image upload failed', error);
      return { ok: false, error: 'image-upload' };
    }
  }

  const pool = getPool();
  // Another post may take the same address between our check and the save: then try again.
  for (let attempt = 0; ; attempt++) {
    const client = await pool.connect();
    try {
      await client.query('begin');
      const slug = await freeSlug(client, input.slug, id);
      const values = [slug, input.title, input.intro, input.body, input.imageAlt, input.isPublished];
      let savedId: string;
      let oldImage: string | null = null;
      if (id) {
        const { rows: old } = await client.query<{ slug: string; image_path: string | null }>(
          'select slug, image_path from posts where id = $1 for update',
          [id],
        );
        if (!old[0]) throw new Error(`post ${id} not found`);
        // Keep the current photo unless it's replaced or removed.
        const imagePath = newPath ?? (removeImage ? null : old[0].image_path);
        await client.query(
          `update posts set slug = $1, title = $2, intro = $3, body = $4, image_alt = $5, is_published = $6,
                  image_path = $7, updated_at = now()
            where id = $8`,
          [...values, imagePath, id],
        );
        savedId = id;
        if (imagePath !== old[0].image_path) oldImage = old[0].image_path;
        // Renamed: the old address keeps working (redirects to the new one).
        if (old[0].slug !== slug) {
          await client.query(
            `insert into post_old_slugs (slug, post_id) values ($1, $2)
             on conflict (slug) do update set post_id = excluded.post_id, created_at = now()`,
            [old[0].slug, id],
          );
        }
      } else {
        if (!author) throw new Error('a new post needs its author');
        // Dated today in the shop's time zone.
        const { rows } = await client.query<{ id: string }>(
          `insert into posts (slug, title, intro, body, image_alt, is_published, image_path, author_id, author, published_on)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, (now() at time zone 'Europe/Amsterdam')::date) returning id::text`,
          [...values, newPath, author.id, author.name.slice(0, POST_LIMITS.author)],
        );
        savedId = rows[0].id;
      }
      await client.query('commit');
      await removeFile(supabase, oldImage);
      return { ok: true, id: savedId };
    } catch (err) {
      await client.query('rollback').catch(() => {});
      if ((err as { code?: string }).code === '23505' && attempt < 3) continue;
      await removeFile(supabase, newPath);
      throw err;
    } finally {
      client.release();
    }
  }
}

/** Deletes a post and its photo. Returns false if it didn't exist. */
export async function deletePost(supabase: SupabaseClient, id: string) {
  if (!/^\d+$/.test(id)) return false;
  const { rows } = await getPool().query<{ image_path: string | null }>('delete from posts where id = $1 returning image_path', [id]);
  if (!rows[0]) return false;
  await removeFile(supabase, rows[0].image_path);
  return true;
}
