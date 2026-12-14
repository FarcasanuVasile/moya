import type { SupabaseClient } from '@supabase/supabase-js';
import { getSecret } from 'astro:env/server';
import { getPool } from './db';

/** Public Supabase Storage bucket for profile photos (see db/schema.sql). Each user writes only in <user id>/. */
const BUCKET = 'avatars';
export const AVATAR_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const MAX_AVATAR_BYTES = 2 * 1024 * 1024;

/** Public address of a profile photo. */
export function avatarUrl(path: string | null | undefined) {
  const base = getSecret('SUPABASE_URL');
  if (!path || !base) return null;
  return `${new URL(base).origin}/storage/v1/object/public/${BUCKET}/${path.split('/').map(encodeURIComponent).join('/')}`;
}

/** The user's profile photo (storage path), or null. */
export async function getAvatarPath(userId: string) {
  const { rows } = await getPool().query<{ avatar_path: string | null }>('select avatar_path from profiles where user_id = $1', [userId]);
  return rows[0]?.avatar_path ?? null;
}

/** Checks an uploaded photo: an error message, or null if it's fine. */
export function checkAvatar(file: unknown): string | null {
  if (!(file instanceof File) || file.size === 0) return 'Please choose a photo.';
  if (!(AVATAR_TYPES as readonly string[]).includes(file.type)) return 'Please choose a JPEG, PNG or WebP photo.';
  if (file.size > MAX_AVATAR_BYTES) return 'This photo is too large (2 MB at most).';
  return null;
}

const removeFile = async (supabase: SupabaseClient, path: string | null) => {
  if (!path) return;
  const { error } = await supabase.storage.from(BUCKET).remove([path]);
  if (error) console.error('[profiles] removing avatar failed', error);
};

/**
 * Sets (a file) or removes (null) the user's profile photo. `supabase` must be the user's own client: the
 * bucket only lets users write in their own folder. The old file is deleted after the row is saved.
 */
export async function setAvatar(supabase: SupabaseClient, userId: string, file: File | null) {
  let path: string | null = null;
  if (file) {
    const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[file.type] ?? 'jpg';
    // A new name on every upload, so a replaced photo is never served from a cache.
    path = `${userId}/${crypto.randomUUID().slice(0, 8)}.${ext}`;
    const { error } = await supabase.storage.from(BUCKET).upload(path, file, { contentType: file.type, cacheControl: '31536000' });
    if (error) {
      console.error('[profiles] avatar upload failed', error);
      return false;
    }
  }
  try {
    const { rows } = await getPool().query<{ old: string | null }>(
      `with old as (select avatar_path from profiles where user_id = $1)
       insert into profiles (user_id, avatar_path) values ($1, $2)
       on conflict (user_id) do update set avatar_path = excluded.avatar_path, updated_at = now()
       returning (select avatar_path from old) as old`,
      [userId, path],
    );
    await removeFile(supabase, rows[0]?.old ?? null);
    return true;
  } catch (err) {
    console.error('[profiles] saving avatar failed', err);
    await removeFile(supabase, path);
    return false;
  }
}

/** "Dania Sharfi" → "DS" (for the circle shown when there is no photo). */
export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');
