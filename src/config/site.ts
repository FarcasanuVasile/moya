/** Site-wide settings: name, address, language and the main menu. */
export const site = {
  name: 'Moya',
  // TODO: real description (shown in search results and link previews).
  description: 'Moya Aroma Therapy.',
  // TODO: replace with the real domain once it is connected (used for canonical URLs and og:image).
  url: 'https://moya.vercel.app',
  /** <html lang> and og:locale. */
  lang: 'en',
  locale: 'en_US',
  /** Default share image (the wordmark on cream, 1200×630). Product pages pass their own image instead. */
  ogImage: '/og.jpg',
  email: 'moya.essentialoils@gmail.com',
  instagram: { handle: 'moya.essential', url: 'https://www.instagram.com/moya.essential/' },
  // TODO: fill in once the account is known (e.g. handle 'moya.essential', url 'https://www.tiktok.com/@moya.essential').
  // While the handle is empty, TikTok links are left out (homepage and footer).
  tiktok: { handle: '', url: '' },
};

/** Main menu, shown in the header (desktop and mobile). The shop link says "Products" while the shop is closed. */
export const getNavLinks = (shopEnabled: boolean) => [
  { href: '/', label: 'Home' },
  // Always /products, so links keep working when the shop is switched on or off; only the label changes.
  { href: '/products', label: shopEnabled ? 'Shop' : 'Products' },
  { href: '/our-brand', label: 'Our brand' },
  { href: '/the-team', label: 'The team' },
  { href: '/blog', label: 'Blog' },
  { href: '/contact', label: 'Contact' },
];

/**
 * Footer links. These pages don't exist yet: they show "page not found" until they are built.
 * `shopOnly` links are hidden while the shop is closed.
 */
export const footerLinks: { href: string; label: string; shopOnly?: boolean }[] = [
  { href: '/faq', label: 'FAQ' },
  { href: '/shipping-returns', label: 'Shipping & Returns', shopOnly: true },
  { href: '/terms', label: 'Terms & Conditions' },
  { href: '/privacy', label: 'Privacy Policy' },
  { href: '/legal-product-safety', label: 'Legal & Product Safety' },
];
