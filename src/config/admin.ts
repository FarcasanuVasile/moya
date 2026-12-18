/** Admin sections (menu on the left), in order. Add one here and give its page `<AdminLayout current="...">`. `/admin` opens the first one. */
export const ADMIN_TABS = [
  { key: 'orders', href: '/admin/orders', label: 'Orders', icon: 'receipt' },
  { key: 'returns', href: '/admin/returns', label: 'Returns', icon: 'return' },
  { key: 'messages', href: '/admin/messages', label: 'Messages', icon: 'mail' },
  { key: 'products', href: '/admin/products', label: 'Products', icon: 'box' },
  { key: 'posts', href: '/admin/posts', label: 'Posts', icon: 'pen' },
  { key: 'settings', href: '/admin/settings', label: 'Settings', icon: 'settings' },
] as const;
export type AdminTab = (typeof ADMIN_TABS)[number]['key'];
