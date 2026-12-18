import type { AstroGlobal } from 'astro';
import { checkImages, checkProductForm, emptyInfo, INFO_KEYS, priceInput, type ProductInfo, type ProductErrors, type ProductFormValues } from '@/lib/products';
import { getProductImages, saveProduct, type Product } from './products';

export const emptyProductValues = (): ProductFormValues => ({ name: '', description: '', price: '', stock: '0', isVisible: true, info: emptyInfo(), usage: [], benefits: [], photoOrder: [], removePhotos: [] });

export const productToValues = (p: Product): ProductFormValues => ({
  name: p.name,
  description: p.description,
  price: priceInput(p.price_cents),
  stock: String(p.stock),
  isVisible: p.is_visible,
  info: Object.fromEntries(INFO_KEYS.map((k) => [k, p[k]])) as ProductInfo,
  usage: p.usage,
  benefits: p.benefits,
  photoOrder: [],
  removePhotos: [],
});

/**
 * Handles a POST of the product form (new product when `id` is missing).
 * Returns the redirect to send on success, or what the form should show again.
 */
export async function handleProductPost(
  Astro: AstroGlobal,
  id?: string,
): Promise<Response | { values: ProductFormValues; errors: ProductErrors; formError: string }> {
  const fd = await Astro.request.formData();
  const { values, input, errors } = checkProductForm(fd);
  const current = id ? await getProductImages(id) : [];
  const keeping = current.filter((img) => !values.removePhotos.includes(img.id)).length;
  const images = checkImages(fd.getAll('images'), keeping);
  if (typeof images === 'string') errors.images = images;

  let formError = '';
  if (!Object.keys(errors).length) {
    try {
      const result = await saveProduct(Astro.locals.supabase(), input, {
        id,
        images: images as File[],
        removeIds: values.removePhotos,
        order: values.photoOrder,
      });
      if (result.ok) return Astro.redirect(`/admin/products?saved=${result.id}`, 303);
      formError = 'The photos couldn’t be uploaded. Please try again, or save without them.';
    } catch (err) {
      console.error('[products] save failed', err);
      formError = 'The product couldn’t be saved. Please try again.';
    }
  } else if (errors.images || (Array.isArray(images) && images.length)) {
    // A file input can't be filled in again, so say so.
    errors.images = `${errors.images ? errors.images + ' ' : ''}Please choose the new photos again.`;
  }
  Astro.response.status = 400;
  return { values, errors, formError };
}
