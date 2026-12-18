import type { AstroGlobal } from 'astro';
import type { User } from '@supabase/supabase-js';
import { checkPostForm, type PostErrors, type PostFormValues } from '@/lib/posts';
import { IMAGE_TYPES, MAX_IMAGE_BYTES } from '@/lib/products';
import { displayName } from '@/lib/account';
import { savePost, type Post } from './posts';

export const emptyPostValues = (): PostFormValues => ({
  title: '',
  intro: '',
  body: '',
  imageAlt: '',
  isPublished: false,
  removeImage: false,
});

export const postToValues = (p: Post): PostFormValues => ({
  title: p.title,
  intro: p.intro,
  body: p.body,
  imageAlt: p.image_alt,
  isPublished: p.is_published,
  removeImage: false,
});

/** The name shown as a post's author: the admin's account name. */
export const authorName = (user: User) => displayName(user) || 'MOYA';

/**
 * Handles a POST of the post form (new post when `id` is missing; `user` becomes its author).
 * Returns the redirect to send on success, or what the form should show again.
 */
export async function handlePostPost(
  Astro: AstroGlobal,
  user: User,
  id?: string,
): Promise<Response | { values: PostFormValues; errors: PostErrors; formError: string }> {
  const fd = await Astro.request.formData();
  const { values, input, errors } = checkPostForm(fd);
  const file = fd.get('image');
  const image = file instanceof File && file.size > 0 ? file : undefined;
  if (image && !(IMAGE_TYPES as readonly string[]).includes(image.type)) errors.image = 'Please choose a JPEG, PNG or WebP photo.';
  else if (image && image.size > MAX_IMAGE_BYTES) errors.image = 'This photo is too large (4 MB at most).';

  let formError = '';
  if (!Object.keys(errors).length) {
    try {
      const result = await savePost(Astro.locals.supabase(), input, {
        id,
        author: id ? undefined : { id: user.id, name: authorName(user) },
        image,
        removeImage: values.removeImage,
      });
      if (result.ok) return Astro.redirect(`/admin/posts?saved=${result.id}`, 303);
      formError = 'The photo couldn’t be uploaded. Please try again, or save without it.';
    } catch (err) {
      console.error('[posts] save failed', err);
      formError = 'The post couldn’t be saved. Please try again.';
    }
  } else if (image) {
    // A file input can't be filled in again, so say so.
    errors.image = `${errors.image ? errors.image + ' ' : ''}Please choose the photo again.`;
  }
  Astro.response.status = 400;
  return { values, errors, formError };
}
