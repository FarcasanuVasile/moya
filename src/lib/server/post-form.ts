import type { AstroGlobal } from 'astro';
import { checkPostForm, today, type PostErrors, type PostFormValues } from '../posts';
import { IMAGE_TYPES, MAX_IMAGE_BYTES } from '../products';
import { displayName } from '../account';
import { savePost, type Post } from './posts';

/** A new post: today's date, and the admin's own name as the author. */
export const emptyPostValues = (user: Parameters<typeof displayName>[0]): PostFormValues => ({
  title: '',
  intro: '',
  body: '',
  author: displayName(user),
  publishedOn: today(),
  imageAlt: '',
  isPublished: false,
  removeImage: false,
});

export const postToValues = (p: Post): PostFormValues => ({
  title: p.title,
  intro: p.intro,
  body: p.body,
  author: p.author,
  publishedOn: p.published_on,
  imageAlt: p.image_alt,
  isPublished: p.is_published,
  removeImage: false,
});

/**
 * Handles a POST of the post form (new post when `id` is missing).
 * Returns the redirect to send on success, or what the form should show again.
 */
export async function handlePostPost(
  Astro: AstroGlobal,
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
      const result = await savePost(Astro.locals.supabase(), input, { id, image, removeImage: values.removeImage });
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
