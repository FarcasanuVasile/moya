// Blog post form checks and display helpers (no server code).
import { slugify } from './products';

export const POST_LIMITS = { title: 120, intro: 300, body: 20000, author: 80, imageAlt: 200, slug: 100 } as const;

export type PostFormValues = {
  title: string;
  intro: string;
  body: string;
  author: string;
  /** YYYY-MM-DD */
  publishedOn: string;
  imageAlt: string;
  isPublished: boolean;
  removeImage: boolean;
};
export type PostInput = Omit<PostFormValues, 'removeImage'> & { slug: string };
export type PostErrors = Partial<Record<'title' | 'intro' | 'body' | 'author' | 'publishedOn' | 'image', string>>;

const field = (fd: FormData, k: string, max: number) => {
  const v = fd.get(k);
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
};

/** Today as YYYY-MM-DD, in the shop's time zone. */
export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam' }).format(new Date());

const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

/** "2026-12-14" → "14 December 2026" */
export const formatPostDate = (ymd: string) =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(`${ymd}T00:00:00Z`),
  );

export function checkPostForm(fd: FormData) {
  const values: PostFormValues = {
    title: field(fd, 'title', POST_LIMITS.title),
    intro: field(fd, 'intro', POST_LIMITS.intro),
    body: field(fd, 'body', POST_LIMITS.body).replace(/\r\n/g, '\n'),
    author: field(fd, 'author', POST_LIMITS.author),
    publishedOn: field(fd, 'published_on', 10),
    imageAlt: field(fd, 'image_alt', POST_LIMITS.imageAlt),
    isPublished: fd.get('is_published') === 'on',
    removeImage: fd.get('remove_image') === 'on',
  };
  const errors: PostErrors = {};
  if (!values.title) errors.title = 'Please enter a title.';
  if (!values.intro) errors.intro = 'Please write a short intro.';
  if (!values.body) errors.body = 'Please write the post.';
  if (!values.author) errors.author = 'Please enter the author’s name.';
  if (!isDate(values.publishedOn)) errors.publishedOn = 'Please choose a date.';
  const { removeImage: _, ...rest } = values;
  const input: PostInput = { ...rest, slug: slugify(values.title).slice(0, POST_LIMITS.slug).replace(/-+$/, '') || 'post' };
  return { values, input, errors };
}

/**
 * The post text as blocks: a blank line starts a new paragraph, and a paragraph starting with "## " is a
 * subheading.
 */
export const postBlocks = (body: string) =>
  body
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => (p.startsWith('## ') ? { kind: 'heading' as const, text: p.slice(3).trim() } : { kind: 'paragraph' as const, text: p }));
