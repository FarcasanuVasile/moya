// Products: price formatting and the admin form checks. No server-only code here.

export const PRODUCT_LIMITS = { name: 120, description: 5000, slug: 80, maxPriceCents: 100_000_00, maxStock: 100_000 } as const;
/** Photos are resized in the browser before upload; this stops files that skipped that step. Matches the bucket. */
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
/** Photos per product. */
export const MAX_PHOTOS = 10;
/** One form post can't be larger than this on Vercel (its limit is 4.5 MB), so new photos are sent in batches. */
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

const euro = new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' });
/** 1250 → "€12.50" */
export const formatPrice = (cents: number) => euro.format(cents / 100);

/** "Lavender Oil 10 ml" → "lavender-oil-10-ml" (the product's address: /products/<slug>). */
export const slugify = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, PRODUCT_LIMITS.slug)
    .replace(/-+$/, '');

/** "12.5", "12,50" or "€12.50" → 1250 cents; null if it isn't a price. */
export function parsePrice(input: string): number | null {
  const s = input.replace(/[€\s]/g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  return Math.round(Number(s) * 100);
}

/** Cents → what the price field shows, e.g. 1250 → "12.50". */
export const priceInput = (cents: number) => (cents / 100).toFixed(2);

/**
 * Extra product information, shown on the product page: these short fields form the "Details" section.
 * Keys are the database columns and the form field names.
 */
export const DETAIL_FIELDS = [
  { key: 'botanical_name', label: 'Botanical name', placeholder: 'Lavandula angustifolia' },
  { key: 'aroma_profile', label: 'Aroma profile', placeholder: 'Floral, herbal' },
  { key: 'origin', label: 'Origin', placeholder: 'France' },
  { key: 'size', label: 'Size', placeholder: '10 ml' },
] as const;

/**
 * "How to use": a list of ways to use the product, each a title and a description ("Diffuser: Add the
 * recommended amount…"). Stored as JSON in products.usage, so every product can have its own list.
 */
export type UsageItem = { title: string; text: string };
export const USAGE_LIMITS = { items: 10, title: 60, text: 500 } as const;
/** Offered as suggestions in the title field; any other title can be typed. */
export const USAGE_SUGGESTIONS = ['Diffuser', 'Home environment', 'Morning routine', 'Workspace', 'Massage', 'Self-care routine'];
/** "Benefits and characteristics": short lines shown as a bulleted list (JSON list of strings in products.benefits). */
export const BENEFIT_LIMITS = { items: 10, text: 160 } as const;
export const benefitItems = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((i): i is string => typeof i === 'string' && !!i.trim()) : [];

/** A stored list, tidied (the database column is JSON, so check its shape before showing it). */
export const usageItems = (v: unknown): UsageItem[] =>
  Array.isArray(v)
    ? v
        .filter((i): i is UsageItem => !!i && typeof i.title === 'string' && typeof i.text === 'string' && !!i.text)
        .map((i) => ({ title: i.title, text: i.text }))
    : [];
type DetailKey = (typeof DETAIL_FIELDS)[number]['key'];
/** "Product information": the last section of the product page (column: packaging, its first use). */
export const PACKAGING_KEY = 'packaging';
export type InfoKey = DetailKey | typeof PACKAGING_KEY;
export const INFO_KEYS: InfoKey[] = [...DETAIL_FIELDS.map((f) => f.key), PACKAGING_KEY];
export type ProductInfo = Record<InfoKey, string>;
export const INFO_LIMITS = { detail: 120, packaging: 2000 } as const;
export const emptyInfo = (): ProductInfo => Object.fromEntries(INFO_KEYS.map((k) => [k, ''])) as ProductInfo;

/** "First paragraph\n\nSecond" → paragraphs, for descriptions. */
export const paragraphsOf = (text: string) =>
  text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);

export type ProductInput = {
  name: string;
  slug: string;
  description: string;
  priceCents: number;
  stock: number;
  isVisible: boolean;
  info: ProductInfo;
  usage: UsageItem[];
  benefits: string[];
};
/** What the form fields contain (strings), so a form with mistakes is shown again as typed. */
export type ProductFormValues = {
  name: string;
  description: string;
  price: string;
  stock: string;
  isVisible: boolean;
  info: ProductInfo;
  /** "How to use" rows as typed (including half-filled ones, so a form with mistakes is shown again as typed). */
  usage: UsageItem[];
  /** "Benefits and characteristics" lines, without the empty ones. */
  benefits: string[];
  /** Existing photo ids in the chosen order, and the ones ticked for removal (kept when the form is shown again). */
  photoOrder: string[];
  removePhotos: string[];
};
export type ProductErrors = Partial<Record<'name' | 'description' | 'price' | 'stock' | 'images' | 'usage' | 'benefits', string>>;

const field = (fd: FormData, k: string, max: number) => {
  const v = fd.get(k);
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
};

const ids = (fd: FormData, k: string) =>
  fd
    .getAll(k)
    .filter((v): v is string => typeof v === 'string' && /^\d{1,18}$/.test(v))
    .slice(0, 100);

/** The "How to use" rows of the form (title/description pairs, in order), without the empty ones. */
const usageRows = (fd: FormData): UsageItem[] => {
  const text = (v: FormDataEntryValue | undefined, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const titles = fd.getAll('usage_title');
  const texts = fd.getAll('usage_text');
  return Array.from({ length: Math.min(Math.max(titles.length, texts.length), 30) }, (_, i) => ({
    title: text(titles[i], USAGE_LIMITS.title).replace(/\s+/g, ' '),
    text: text(texts[i], USAGE_LIMITS.text).replace(/\s+/g, ' '),
  })).filter((u) => u.title || u.text);
};

/** Reads and checks the product form. New photos are checked separately (checkImages). */
export function checkProductForm(fd: FormData) {
  const values: ProductFormValues = {
    name: field(fd, 'name', PRODUCT_LIMITS.name),
    description: field(fd, 'description', PRODUCT_LIMITS.description).replace(/\r\n?/g, '\n'),
    price: field(fd, 'price', 20),
    stock: field(fd, 'stock', 10),
    isVisible: fd.get('is_visible') === 'on',
    info: Object.fromEntries([
      ...DETAIL_FIELDS.map((f) => [f.key, field(fd, f.key, INFO_LIMITS.detail).replace(/\s+/g, ' ')]),
      [PACKAGING_KEY, field(fd, PACKAGING_KEY, INFO_LIMITS.packaging).replace(/\r\n?/g, '\n')],
    ]) as ProductInfo,
    usage: usageRows(fd),
    benefits: fd
      .getAll('benefit')
      .filter((v): v is string => typeof v === 'string')
      .map((v) => v.trim().replace(/\s+/g, ' ').slice(0, BENEFIT_LIMITS.text))
      .filter(Boolean)
      .slice(0, 30),
    photoOrder: ids(fd, 'photo_order'),
    removePhotos: ids(fd, 'remove_photo'),
  };
  const errors: ProductErrors = {};

  // How to use: a description is required, the title is optional ("Diffuser"); empty rows are skipped.
  const untitled = values.usage.find((u) => u.title && !u.text);
  if (untitled) errors.usage = `Please add a description for “${untitled.title}”, or empty its title.`;
  else if (values.usage.length > USAGE_LIMITS.items) errors.usage = `At most ${USAGE_LIMITS.items} ways to use, please.`;
  if (values.benefits.length > BENEFIT_LIMITS.items) errors.benefits = `At most ${BENEFIT_LIMITS.items} lines, please.`;

  if (!values.name) errors.name = 'Please enter the product name.';
  // The address is always made from the name (saveProduct adds "-2" etc. if another product has it).
  const slug = slugify(values.name) || 'product';

  const priceCents = parsePrice(values.price);
  if (priceCents === null) errors.price = 'Enter a price in euros, e.g. 12.50.';
  else if (priceCents > PRODUCT_LIMITS.maxPriceCents) errors.price = 'That price is too high.';

  const stock = /^\d+$/.test(values.stock) ? Number(values.stock) : NaN;
  if (!Number.isInteger(stock) || stock > PRODUCT_LIMITS.maxStock) errors.stock = 'Enter a whole number, 0 or more.';

  const input: ProductInput = {
    name: values.name,
    slug,
    description: values.description,
    priceCents: priceCents ?? 0,
    stock,
    isVisible: values.isVisible,
    info: values.info,
    usage: values.usage.filter((u) => u.text).slice(0, USAGE_LIMITS.items),
    benefits: values.benefits.slice(0, BENEFIT_LIMITS.items),
  };
  return { values, input, errors };
}

/** The new photos chosen, or an error message. `existing` is how many the product keeps. */
export function checkImages(entries: FormDataEntryValue[], existing: number): File[] | string {
  const files = entries.filter((f): f is File => f instanceof File && f.size > 0);
  for (const file of files) {
    if (!(IMAGE_TYPES as readonly string[]).includes(file.type)) return 'Please choose JPEG, PNG or WebP photos.';
    if (file.size > MAX_IMAGE_BYTES) return `“${file.name}” is too large (4 MB at most).`;
  }
  if (existing + files.length > MAX_PHOTOS) {
    const left = Math.max(0, MAX_PHOTOS - existing);
    return `A product can have ${MAX_PHOTOS} photos at most${existing ? `; you can add ${left} more` : ''}.`;
  }
  return files;
}
