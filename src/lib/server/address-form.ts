// POST handling shared by the add and edit address pages.
import type { AstroGlobal } from 'astro';
import { checkAddressForm, MAX_ADDRESSES } from '@/lib/addresses';
import { saveAddress } from './addresses';

/** Pages a new address may return to (only these, so the link can't send people elsewhere). */
const RETURN_TO = ['/checkout'] as const;
export const addressReturnTo = (url: URL) => {
  const next = url.searchParams.get('next');
  return (RETURN_TO as readonly string[]).includes(next ?? '') ? next! : null;
};

export async function handleAddressPost(Astro: AstroGlobal, userId: string, id?: number) {
  const { values, errors } = checkAddressForm(await Astro.request.formData());
  if (Object.keys(errors).length) return { values, errors, formError: '' };
  try {
    const result = await saveAddress(userId, values, id);
    if (result === 'not-found') return Astro.rewrite('/404');
    if (result === 'too-many')
      return { values, errors, formError: `You can keep up to ${MAX_ADDRESSES} addresses. Please delete one first.` };
    // From checkout: back there with the new address chosen.
    const next = addressReturnTo(Astro.url);
    if (next) return Astro.redirect(`${next}?address=${result.id}`, 303);
    return Astro.redirect(`/account/addresses?${id === undefined ? 'added' : 'saved'}=1`, 303);
  } catch (err) {
    console.error('[addresses] save failed', err);
    return { values, errors, formError: 'Sorry, the address couldn’t be saved. Please try again.' };
  }
}
