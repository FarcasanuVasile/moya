# Moya

Website for **Moya Aroma Therapy**, an essential-oils brand: presentation pages, a shop with Stripe payments, and a contact form. The site is in **English**.

It is a separate project from `~/blog` (a salon booking site), but reuses its stack and patterns. Look there for working examples of admin pages, settings tables and Supabase login.

## Commands

```sh
npm run dev          # dev server at http://localhost:4321 (Astro 7 runs it in the background: `astro dev stop|status|logs`)
npm run build        # production build for Vercel (.vercel/output)
npm run db:migrate   # applies db/schema.sql to DATABASE_URL (safe to run again)
npm run admin -- add|remove|list [email]   # who counts as admin (admins table)
node scripts/make-logo-assets.cjs   # regenerates logo.png, og.jpg and the favicons from src/assets/logo.jpeg
```

`astro preview` does not work with the Vercel adapter for server-rendered pages: test those with `npm run dev`.

## Stack

- **Astro 7** with the **Vercel** adapter and `output: 'server'`: every page renders on request, because the header and footer depend on `shop_enabled`. A page that must never change could opt back into a static build with `export const prerender = true`, but it would then freeze the menu label at build time.
- **Tailwind CSS 4**: brand colors and fonts are tokens in `src/styles/global.css`.
- **Supabase Postgres**, queried directly with `pg` (`src/lib/server/db.ts`), not through the Supabase client. The schema is in `db/schema.sql`. Every table gets `enable row level security` with no policies, which blocks Supabase's public API; the server connects with `DATABASE_URL` instead.
- **Supabase Auth** for customer accounts (and later admin login), through `@supabase/ssr` on the server only: the session is in cookies and no Supabase key reaches the browser.
- **Stripe Checkout** (`stripe` package: iDEAL and cards) for online payment, created lazily in `src/lib/server/stripe.ts`. React only if a page ever needs real interactivity (the cart turned out not to: it is plain forms with a little JavaScript). There is no Express and there should not be.
- Secrets are declared in the `env.schema` block of `astro.config.mjs` and read with `getSecret()` from `astro:env/server`. See `.env.example`.

## Layout

```
src/config/site.ts        name, URL, language, contact email, Instagram, main menu (navLinks)
src/layouts/BaseLayout    <head> (fonts, favicons, SEO), header, footer; accepts the SEO props
src/components/SEO.astro  title, description, canonical, Open Graph tags
src/components/Header     logo top left, menu top right, hamburger panel below the md breakpoint
src/components/Footer     email, Instagram, help/legal links (footerLinks), payment badges, copyright; no logo or menu
src/components/PaymentIcons  footer payment badges (iDEAL, Visa, Mastercard, Apple Pay, Google Pay, Pay on delivery); keep in step with the payment methods really offered (each can be switched off in Admin → Settings)
src/components/FormField  labelled input or textarea with an accessible error message
src/components/Toggle     on/off switch (checkbox with role="switch"): off ink/65, on sage-dark, white square knob. Submits "on" or nothing, so a form using it needs a hidden marker field if "missing" must mean off. Optional `states={{ on, off }}` shows the current state as a word beside the switch, `srLabel` adds screen-reader text to the label, and `position` is `start` (label after the switch), `end` (switch at the far right, settings rows) or `top` (label above, like a form field)
src/lib/contact.ts        contact form checks and bot filtering (no server-only code)
src/lib/server/           code that touches the database or secrets
src/lib/server/settings   getShopSettings() / saveShopSettings() for the one-row shop_settings table
src/middleware.ts         gives pages locals.supabase() and locals.getUser() (both lazy)
src/lib/server/supabase   Supabase client per request, safeNext(), English auth error messages
src/lib/account.ts        account form checks (password rules, bot check shared with contact)
src/lib/addresses.ts      delivery address checks, country names (Intl), display lines
src/components/BotTrap    honeypot field + timestamp for public forms
src/pages/                index (placeholder), contact, account/*, auth/confirm, checkout/*, api/stripe-webhook, admin/ (tabs: orders, returns, messages, products, posts, settings), blog/, 404
```

## Design

**Colors** (`global.css`, as Tailwind colors). Contrast was checked against WCAG AA; keep to these roles:

| Token | Hex | Use |
|---|---|---|
| `cream` | `#F3EBE0` | page background |
| `ink` | `#403E3E` | body text (8.99:1) |
| `sage` | `#6F7D5C` | headings only (3.73:1, too faint for small text) |
| `sage-dark` | `#5E6B4D` | links and button backgrounds (4.82:1; white on it 5.7:1) |
| `sand` | `#C1B2A4` | dividers, hover backgrounds (never text: 1.75:1) |

- Form field borders use `ink/65`, because `sand` is too faint for a field outline (which needs 3:1).
- Error text uses `red-800`.
- Ready-made classes: `.link` for underlined text links, `.btn` for buttons (sage-dark, turning `sand` with `ink` text on hover).

**Fonts**: Playfair Display for headings (`font-serif`) and Lato for body text (`font-sans`). Both are loaded with Astro's Fonts API (`fonts` in `astro.config.mjs`, `<Font>` in `BaseLayout`), so the files are served from the site and visitors never contact Google.

**Logo**: the brown "MOYA Aroma Therapy" wordmark. `src/assets/logo.jpeg` is the original from the client. Don't edit the generated files by hand; regenerate them with `scripts/make-logo-assets.cjs`:
- `src/assets/logo.png`: a transparent, cropped copy used in the header and footer.
- `public/og.jpg`: the default share image, the wordmark on cream at 1200×630.
- `public/favicon.png` and `public/apple-touch-icon.png`: just the "M".

**Share images**: every page shares `og.jpg`, except product detail pages, which must pass the product photo: `<BaseLayout image={...} imageAlt={...} type="product">`.

## Contact form (`/contact`)

- The page handles its own POST, with no JavaScript needed. A successful send redirects to `/contact?sent=1`, so refreshing doesn't send it again.
- Bot filtering is in `src/lib/contact.ts`: an off-screen honeypot field (`website`), a hidden timestamp `t` that rejects anything sent within 3 seconds, and spam patterns (link code in the message, links in the name).
- Bots get the same success redirect as real people, so they can't tell they were caught.
- More than 2 links in a message shows a normal error, since a real customer might paste one.
- `src/lib/server/contact.ts` saves messages to `contact_messages` and limits each sender to 3 messages per 10 minutes, identified by a salted hash of their IP (`IP_HASH_SALT`).
- Without `DATABASE_URL`, messages are printed to the console in dev; in production the visitor sees an error asking them to email instead.
- Astro's same-origin check for form POSTs is only enforced in the production build. `security.allowedDomains` lists the real domain and the Vercel URLs.
- **Admin → Messages** (`/admin/messages`, second tab): every message newest first, unread ones with a "New" badge and a white card; Reply (mailto), Mark as read / unread, Delete (with confirm). `contact_messages.read_at` (null = unread); the unread count shows beside "Messages" in the admin menu (`SideNav counts`). Code: `src/lib/server/contact-messages.ts`.
- Not built yet: an email alert to the shop when a message arrives (can reuse `sendEmail`).

## Customer accounts (`/account`)

- Logged-in pages use `AccountLayout`: "Hello, name" with an Admin link beside it (admins only), and a menu on the left (a row on phones) with icons: Orders (`/account`), Returns (`/account/returns`), Addresses (`/account/addresses`), Account (`/account/details`: name, email, change password), Sign out (a POST form). New account pages: add them to the menu in `AccountLayout`.
- **Addresses** (`/account/addresses`, menu "Addresses"): table `addresses` (several per customer, `user_id` → `auth.users` with cascade delete, at most one `is_default`, max 10). List with Default badge, Edit, Make default, Delete; add/edit at `/account/addresses/new` and `/account/addresses/<id>`. The first address becomes the default; deleting the default promotes the newest remaining one. Every query in `src/lib/server/addresses.ts` filters by `user_id` (another customer's id gives the 404). Checks in `src/lib/addresses.ts`; countries offered are `SHIPPING_COUNTRIES` in `src/config/shipping.ts` (Netherlands only; with a single country the form preselects it). Dutch postcodes are checked and tidied to `1234 AB`..
- **Profile photo** (`/account/details`, "Photo"): table `profiles` (`user_id`, `avatar_path`), files in the public Supabase bucket `avatars` under `<user id>/` (max 2 MB; storage policy: each user writes only in their own folder, uploaded with the user's own session). The browser crops it to a 512 px square first. Upload / Remove; the old file is deleted. Shown by `Avatar` (round photo, or initials on sage-dark). Code: `src/lib/server/profiles.ts`. Only shown publicly for blog authors.
- Pages: `/account` (orders; guests are sent to log in), `/account/login`, `/account/register` (name, email, password ×2), `/account/forgot-password`, `/account/new-password`, and `POST /account/logout`. The header has an account icon linking to `/account`.
- Email links land on `/auth/confirm`, which accepts both `?code=` (Supabase's default templates) and `?token_hash=&type=` (works on any device; see the comment in the file for the template lines to paste into Supabase).
- Register and forgot-password use the same honeypot and 3-second timer as the contact form. Bots see the normal "check your email" page.
- Forgot-password gives the same answer whether or not the account exists.
- Needs `SUPABASE_URL` and `SUPABASE_ANON_KEY`. Without them the pages show "accounts aren't available yet".
- Supabase settings: Site URL = the real domain; Redirect URLs must include `http://localhost:4321/auth/confirm` and the production `/auth/confirm`.
- Emails: Supabase's built-in sender is for testing only (a few emails per hour, from a Supabase address). Once the domain exists, set custom SMTP in Supabase (Authentication → Emails → SMTP), e.g. Resend with the domain verified, so emails come from our address.

## Products (admin: `/admin/products`)

- Table `products`: name, slug (unique, the `/products/<slug>` address, always made from the name: there is no field for it; a taken one gets `-2`, `-3`…), description, `price_cents` (**EUR**), `stock`, `is_visible`. Photos are in `product_images` (see below).
- Product information (`DETAIL_FIELDS` in `src/lib/products.ts`; columns of the same names, empty = not shown): `botanical_name`, `aroma_profile`, `origin`, `size` make the **Details** section; **Benefits and characteristics** is `products.benefits`, a JSON list of short lines (max 10, `benefitItems()`), shown with check marks after Details; **How to use** is `products.usage`, a JSON list of `{ title, text }` (title optional, max 10; read through `usageItems()`), both edited as rows in the admin form (`data-repeat` groups: Add / Remove with JavaScript, always one empty row without) and shown as a bulleted "Title: description" list; `packaging` ("Product information" in the admin, a text box, max 2000, blank lines make paragraphs) is the last section, **Product information**. Adding a Details field: add it to `DETAIL_FIELDS` and to `db/schema.sql`.
- **Renaming** changes the address. The old one is kept in `product_old_slugs` and `/products/<old>` redirects (301) to the current address, so shared links keep working.
- Visibility is shown as **Status** (Visible / Hidden): the switch on the product form, and a badge on each row of the admin list.
- One price per product: another size is another product. Stock is tracked; 0 means out of stock. Orders take it when they are created (see Checkout).
- `src/lib/products.ts`: price parsing/formatting (`formatPrice`), `slugify`, form checks (no server code). `src/lib/server/products.ts`: queries, `saveProduct`, `deleteProduct`, `productImageUrl`. `src/lib/server/product-form.ts`: the POST handling shared by the new and edit pages.
- **Photos**: table `product_images` (`product_id`, `path`, `position`), up to `MAX_PHOTOS` (10) per product. The first is the **main photo**: `MAIN_IMAGE_SQL` gives it as `image_path` in product queries (cards, cart, admin list, share image); `getProductImages(id)` lists them all.
- Admin form: existing photos with Main badge, ← → buttons to reorder (JavaScript; hidden `photo_order` fields in the new order) and a Remove checkbox each; "Add more photos" takes several files at once (appended at the end). After an error the chosen order and removals are kept, but new files must be chosen again.
- Files go to the public Supabase Storage bucket `product-images` (max 4 MB each, JPEG/PNG/WebP). Only confirmed admins can write (storage policy using `public.is_site_admin()`); the server uploads with the admin's own session, so no service key is needed. The form shrinks photos to 2000 px in the browser first and refuses a batch over 4 MB in total (Vercel refuses request bodies over 4.5 MB): add the rest after saving.
- Each upload gets a new file name. Removed photos are deleted from storage after the rows are saved; deleting a product deletes all its files.

## Shop pages (`/products`)

- **The address is always `/products`** (and `/products/<slug>`), whether the shop module is on or off; only the menu label changes (Shop / Products). This keeps shared links and search results working. `/shop/...` redirects there (301).
- `/products`: intro ("Shop" / "Our products" in small capitals above "Discover the MOYA collection", tagline, two paragraphs), then a grid of visible products (`ProductCard`), newest first: 4 per row on desktop (lg), 3 on tablets (md), 2 on phones. Shop on: price and "Out of stock". Shop off: photo and name only. Nothing on the site hints at selling then (no "orders are paused" notes).
- `/products/<slug>`: photo gallery (`ProductGallery`: swipeable scroll-snap row, arrows, thumbnails linking to `#photo-N`, works without JavaScript), name, price and size, description (blank lines make paragraphs; its first line is bold), Add to cart, then the sections Details, Benefits and characteristics, How to use, Product information (`ProductSections`: `<details>` closed on phones, always open from md). Shop on: price with the size beside it ("€12.50 · 10 ml"; the size alone when the shop is off), "Out of stock" or "Only N left" (5 or fewer). Hidden or unknown products get the 404. Passes the main photo as the share image.
- Photos use `<Image>` from `astro:assets` with remote Supabase URLs (allowed in `image.remotePatterns`). On Vercel they're resized by Vercel's image service (`imageService: true`), in dev by sharp.
- Shop on: product pages have a quantity input and Add to cart (`AddToCart`), or "Out of stock". Cards (`ProductCard`: square photo, name in Playfair, price with the size at the right, then a full-width filled sage-dark "Add to cart" pill, or an "Out of stock" pill) add one per click; the quantity box is only on the product page.

## Blog (`/blog`, admin: `/admin/posts`)

- Table `posts`: title, slug (from the title like products, `-2` when taken; renamed posts keep their old address in `post_old_slugs`, which redirects 301), `intro` (max 300), `body` (max 20000), `author_id` (the admin who created it, set automatically; there is no author field) with `author` (their name at the time, used if the account is gone), `published_on` (the creation day in Amsterdam time; no date field, never changes), `image_path` + `image_alt` (one optional photo), `is_published` (Status: Published / Draft; drafts give the 404).
- Photos go to the same `product-images` bucket under `blog/` (same admin-only storage policy); the form shrinks them in the browser. Replacing or removing a photo deletes the old file after saving; deleting a post deletes its photo.
- Post text: a blank line starts a paragraph, a paragraph starting with `## ` is a subheading (`postBlocks()`), single line breaks are kept.
- `/blog`: "The MOYA blog" / "Blog", cards newest first (by date): photo, date · author, title (the whole card is the link), intro, "Read more". `/blog/<slug>`: title, the author's round photo (`Avatar`, initials when none) beside their name and the date, photo, the intro as a lead, then the text. Shares the post photo (`type="article"`).
- The author's name and photo are read live from `auth.users` (`full_name`) and `profiles`, so changes show on every post.
- Code: `src/lib/posts.ts` (checks, `formatPostDate`, `postBlocks`), `src/lib/server/posts.ts` (queries, `savePost`, `deletePost`), `src/lib/server/post-form.ts`, `src/components/admin/PostForm.astro`.
- No scheduling: a post with a future date is shown as soon as it's published.

## Cart (`/cart`)

- Stored in the database (`carts`, `cart_items`), never in the browser. Guests: a random cart id in the httpOnly cookie `moya_cart` (60 days). Logged-in customers: the cart with their `user_id`. Code: `src/lib/server/cart.ts`.
- **Guest → account**: the middleware, on any request with both a session and a guest cart cookie, calls `mergeGuestCart` (quantities add up, max 20) and deletes the cookie. So it works however the person logged in (form, email link, signup).
- The middleware also checks the session (`getUser`) **before** the page renders whenever a session cookie is present: a refreshed Supabase session must set its cookies before the response streams. Don't set cookies from layouts or components.
- Prices and stock are read from `products` every time. `getCart` lowers quantities above the stock (and says so); hidden or sold-out products show "No longer available" and aren't counted. Max 20 of one product.
- `POST /cart/add` (product_id, quantity, back) redirects back with `?notice=added|limited|out-of-stock|unavailable|closed|cart-error`; `Notice` (in BaseLayout) shows the message and then removes it from the address bar.
- `/cart` handles its own POSTs (update quantity, remove; the button field is named `intent`, never `action`, which would shadow `form.action`).
- **No page reloads with JavaScript** (`src/scripts/cart.ts`, loaded by `Toast` in BaseLayout). Every cart form still works without JavaScript:
  - `form[data-ajax-cart="add"]` → fetch with `Accept: application/json`; `/cart/add` answers `{ notice, text, ok, cartLink, count }`. The header badge (`[data-cart-badge]`, always rendered, `hidden` at 0) and a toast update.
  - `form[data-ajax-cart="update"]` on `/cart` → normal POST via fetch, which follows the redirect; the returned `[data-cart-root]` replaces the current one (lines, progress bar, summary), so all numbers still come from the server. Focus returns to the same element, or the heading if it's gone. Quantities save 400 ms after a change.
  - On any failure the script falls back to a normal submit (copying the pressed button into a hidden field).
  - Message texts live in `src/lib/notices.ts` (`noticeText` names the product, except for "unavailable", which may be a hidden product), shared by `Notice` (after a redirect) and the toast.
  - Toasts (`src/scripts/toast.ts`, `showToast`/`hideToast`): top right below the header, listed one under another (max 3, oldest removed first), each closing after 5 s (paused on hover/focus).
- Shop off: `/cart/add` refuses without any message (the script reloads the page, a plain form goes back to it; either way it now has no prices or buttons) and `/cart` and `/checkout` redirect to `/products` without a message (both read the setting fresh). The header cart icon (with item count) shows only while the shop is on.
- Guest carts untouched for 90 days are deleted when a new cart is created.
- Free delivery: `shop_settings.free_delivery_from_cents` (null = no offer), set on Admin → Settings ("Free delivery from (€)", empty turns it off). When set, `/cart` shows a progress bar at the top ("Spend €X more to get free delivery"). Below it, the flat `shop_settings.delivery_price_cents` applies (Admin → Settings "Delivery price", 0 = free). `deliveryFor()` in `src/lib/orders.ts` computes it for the cart, checkout and orders.
- `/cart` layout: items on the left, an "Order summary" on the right that is sticky on large screens (`lg:sticky lg:top-28`, below the 5rem header); on phones it follows the items.
- The Checkout button links to `/checkout` (guests log in first; their cart merges into the account).

## Shop: planned behaviour

- **Admin flag `shop_enabled`**: built. It's in the one-row `shop_settings` table (`id = 1`, default true), read with `getShopSettings()`.
  - `BaseLayout` reads it and passes `shopEnabled` to `Header` and `Footer`. The menu link to `/shop` says "Shop" when on and "Products" when off (`getNavLinks` in `site.ts`). Footer links with `shopOnly` (Shipping & Returns) and the payment badges are hidden when off.
  - Pages use a 30-second cache per server instance. Endpoints that take orders must call `getShopSettings({ fresh: true })`.
  - If the database can't be read in production, it counts as off (fail closed). In dev without `DATABASE_URL` it counts as on.
  - `saveShopSettings(changes)` saves only the fields given and reads the current row straight from the database (a failed read must never save "closed").
  - `/admin/settings`: a row per setting (`divide-y`), the setting's name on the left (Lato, bold, no description) and its control on the right. Fields without a visible label keep an `sr-only` one (e.g. the free delivery amount, which shows a € sign inside the field). Controls save in the background (fetch with `Accept: application/json`, JSON answer, toast "… Visitors see it within 30 seconds."): the switch when flipped, text fields when you leave them (`change`) or press Enter. Field errors appear under the field. Without JavaScript, `<noscript>` Save buttons post normally. The admin page reads the setting fresh, not from the cache.
  - When it's on, product cards show the price, a quantity input and Add to cart, and the flow is cart → `/checkout` → (iDEAL: Stripe) → `/checkout/done`.
  - When it's off, cards show only the image and title.
- **Enforce the flag on the server**, not only by hiding buttons: the add-to-cart and checkout endpoints refuse, and `/cart` and `/checkout` redirect to `/products` quietly. Leave prices out of the HTML entirely when it's off. Pages that depend on the flag must be server-rendered.
- **Stripe**: confirm orders only in the Stripe webhook, never on the return page. The webhook keeps working when the shop is off, so payments already in progress still complete.

## Checkout and orders

- `/checkout` (logged-in only, `private, no-store`, shop flag read fresh): delivery address (radio cards from the customer's addresses), payment (iDEAL, Credit or debit card, or Pay on delivery), and a sticky order summary. It handles its own POST through `placeOrder` (`src/lib/server/orders.ts`), which reads prices and stock again with the product rows locked (`for update`, by id) and refuses with `changed` if the total differs from the hidden `expected_total` the customer saw. Errors come back as `/checkout?error=…` (keeping the chosen address and payment).
- **No address**: "Add an address" opens a `<dialog>` with `AddressForm`, posting to `/account/addresses/new?next=/checkout` with fetch. Saved: the server redirects to `/checkout?address=<id>` and the script swaps in the fresh `[data-checkout-addresses]`. Errors: it swaps in the returned `form[data-address-form]`. Without JavaScript the button is a link to that page, which returns to checkout (`addressReturnTo` only allows `/checkout`).
- Tables `orders` (numbers start at 1001, shown as `#1001`) and `order_items`. Names, prices and the address are copied in, so later edits don't change orders. Statuses: `awaiting_payment` (iDEAL open) → `processing` (shown "Being prepared") → `shipped` → `completed` ("Delivered"), or `cancelled`; `payment_status` unpaid/paid.
- **Stock** is taken when the order is created, also while an iDEAL payment is open, and given back by `cancelOrder` (cancel, payment expired or failed).
- **Pay on delivery**: the order is final at once (`processing`) and the ordered products leave the cart. The admin's "Mark as delivered and paid" marks it paid.
- **iDEAL / card**: a Stripe Checkout Session limited to the chosen method (`allowed_payment_method_types: ['ideal']` or `['card']`, the latter including Apple Pay / Google Pay when enabled in Stripe; open 31 min, idempotency key per order). The ordered products leave the cart as soon as the payment page is created (not if Stripe fails: then the order is cancelled and the cart stays). Stripe's back link `/checkout/cancel` closes the session, cancels the order and goes to `/cart?notice=payment-cancelled`; nothing is put back in the cart. Starting a new online checkout first closes the customer's other open payments. If Stripe fails, the order is cancelled at once.
- **Webhook** `POST /api/stripe-webhook` (signature checked on the raw body): `checkout.session.completed` (if paid) and `async_payment_succeeded` → `markSessionPaid`; `async_payment_failed` and `expired` → `cancelSession`. All of them are safe to repeat; a 500 makes Stripe retry.
- **Payment switches**: `shop_settings.ideal_enabled`, `card_enabled`, `cod_enabled` (Admin → Settings "iDEAL payments" / "Card payments" / "Pay on delivery", default on; `enabledPaymentMethods()` in `src/lib/orders.ts`). Off: `/checkout` doesn't offer that option, `placeOrder` refuses it with `method-off`, and the footer hides its badges (`PaymentIcons ideal / cards / cod`; no badges at all hides the list). All off: checkout says ordering isn't possible (contact link) and the button is disabled; the admin page and toast warn.
- Online payment needs `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` (`stripeConfigured()`); without them the option shows "Not available yet". iDEAL and Cards must also be enabled in the Stripe dashboard (Settings → Payment methods). Locally: `stripe listen --forward-to localhost:4321/api/stripe-webhook --events checkout.session.completed,checkout.session.async_payment_succeeded,checkout.session.async_payment_failed,checkout.session.expired`.
- `/checkout/done?order=` (the customer's own order only) shows the state and reloads every 3 s (max 20) while a payment is awaited. Customers see their orders on `/account` and `/account/orders/<id>`; admins on Admin → Orders (`/admin/orders`, first tab) with Mark as shipped / delivered / Cancel order (a cancelled paid online order must be refunded in Stripe by hand).
- **Order emails** (`src/lib/server/order-emails.ts`, sent through Resend's API by `src/lib/server/email.ts`, no package): a confirmation to the customer and a "New order" alert to `ORDER_NOTIFY_EMAIL` (default `site.email`, reply-to = the customer). Sent when the order is final: right after a pay-on-delivery checkout, and from the webhook once an online payment is paid. `confirmation_sent_at` / `shop_notified_at` on the order plus Resend idempotency keys make each go out once; a failure is logged and never blocks the order. Sending is automatic only: the admin has no email controls or status. Without `RESEND_API_KEY` nothing is sent (dev prints the email to the console). Until a domain is verified in Resend, leave `EMAIL_FROM` empty: the test sender `onboarding@resend.dev` only delivers to the Resend account's own email.
- Not built yet: shipping-notice emails. Refunds from the admin exist only for returns (see Returns); a cancelled paid order is still refunded in Stripe by hand.
- **Returns** (`/account/returns`, `/admin/returns`; tables `returns` and `return_items`, code `src/lib/returns.ts` and `src/lib/server/returns.ts`): products of a `shipped` or `completed` order can be returned. Account → Returns lists the customer's returns (status + what happens next) and shows **New return** while something is left to return; `/account/returns/new` lists those order lines (checkbox, "How many" when more than one is left), a reason (`RETURN_REASONS`; "Another reason" needs a note) and an optional note. Lines from several orders make one return per order. `createReturns` locks the order lines and checks ownership, order status and quantity left (ordered minus returns that weren't declined). Numbers `R1`, `R2`… (`returnNumber`). Admin: **Accept return** or **Decline return** while requested; requests waiting show as a count beside "Returns" in the admin menu. Accept (`acceptReturn`, return and order rows locked) works out the refund (`planRefund`: the returned products' price, plus the order's delivery once accepted returns cover the whole order, never more than is left of the total) and, for a paid iDEAL/card order, refunds it through Stripe at once (`refundPayment`: the payment from the order's Checkout session, idempotency key `moya-return-<id>-refund`) → `refunded`; if Stripe refuses, nothing changes. Pay on delivery can't be refunded by Stripe: Accept → `approved` (shown "Accepted"), the admin sends a bank transfer and presses **Mark as refunded**. Columns `refund_cents`, `refund_includes_delivery`, `stripe_refund_id`, `refunded_at`. Stripe refunds that fail later (rare) only show in the Stripe dashboard. Stock is never changed by returns. No emails and no time limit are enforced (the 14 days in the Terms are checked by the admin). Customer order pages of shipped/delivered orders link to "Return products"; admin order pages list their returns. Orders whose returns gave money back get a gray **Refunded** (refunds ≥ the order total) or **Partly refunded** badge beside their status (`refundState`, from `refundedCents` = sum of `refund_cents` of returns with status `refunded`; shown by `OrderStatus` when given `refundedCents` and `totalCents`), on the order lists and pages, plus a "Refunded: €X of €Y" line on both order pages. The order's own `status` and `payment_status` don't change (a later partial refund needs `paid`). Cancelled orders refunded by hand in Stripe aren't counted.
- **Admin access**: `isAdmin(user)` in `src/lib/server/admin.ts` checks the `admins` table, and only for a confirmed email. Always check it on the server. Every admin page starts with `const admin = await requireAdmin(Astro); if (admin instanceof Response) return admin;` (guests go to log in, non-admins get the 404, responses are `private, no-store`), then wraps its content in `<AdminLayout current="..." title="...">`. AdminLayout has the same frame as AccountLayout (both use `SideNav` + `Icon`): the sections menu on the left (listed with their icons in `src/config/admin.ts`; `/admin` opens the first one) and the page in a white box on the right, its title inside; put a button beside the title with `slot="actions"`. The account page shows an Admin link to admins.

## Page view log (TEMPORARY, remove before launch)

- Every HTML page view on the deployed site (never in `npm run dev`; GET, admin pages included, not `/api`, files, prefetches or bots: user agents matching `BOT`, or none, are skipped) is written to `page_views` by `logPageView` (`src/lib/server/page-views.ts`), called at the end of `src/middleware.ts`, after the response via `waitUntil` (`@vercel/functions`). Columns: path, status, referrer, user agent, `is_bot` (always false now that bots are skipped), `user_id` (when logged in), `visitor` (salted hash of the IP, `IP_HASH_SALT`; the IP itself isn't stored), Vercel's IP location (country, region, city, postal code, latitude/longitude; empty in local dev), and from the user agent (`parseUserAgent`): `browser` (incl. the Instagram / Facebook / TikTok in-app browsers), `browser_version` (major), `os`, `device` (mobile / tablet / desktop). `visitor_type`: `returning` when the same `visitor` hash or `user_id` has a view more than 30 minutes older (an earlier visit), else `new`; set in the insert. Guests are matched by IP hash, so a changed IP counts as new and a shared IP as returning.
- On purpose not in the Privacy Policy, because it is only for testing. **Before launch**: delete the file and its call (and the `@vercel/functions` dependency if nothing else uses it), remove the table from `db/schema.sql`, and run `drop table if exists page_views;`.

## Open items

- TikTok: `site.tiktok` in `src/config/site.ts` is empty until the account is known; its links (homepage, footer) and the "and TikTok" in the homepage sentence appear once the handle is set.
- `site.url` (`https://moya.vercel.app`) and `site.description` in `src/config/site.ts` are placeholders until the real domain and copy exist.
- `/the-team` (menu "The team"): "Meet the team" above the heading "The people behind MOYA", then the members as cards (`TEAM` in the page: name, title, description; initials in a circle until there are photos), then "One team. One vision." on a sage-dark band to close.
- `/our-brand` (menu "Our brand"; `/about` redirects there): "Meet our brand" above the heading "The story behind MOYA", then "Our mission" (lighter band, mission in large serif) "Our vision" (heading left, text right) "Our values" (four cards with icons, `VALUES` in the page) and "Why the name MOYA?" (the wordmark above a centred text); more sections to come.
- `/legal-product-safety` (footer "Legal & Product Safety"): eyebrow, heading "Our commitment to responsible products", intro, then the sections in `SECTIONS` in the page (title + paragraphs, divided by sand lines).
- `/privacy` (footer "Privacy Policy"): written from what the site really does (data stored, cookies `moya_cart` and Supabase `sb-…`, processors Vercel, Supabase, Stripe (add Resend once order emails are switched on), retention). Keep it in step: a new form, cookie, analytics or service means updating the text and `UPDATED`. Missing: the legal entity's name and address.
- `/terms` (footer "Terms & Conditions", also linked under the checkout button): numbered sections in `SECTIONS`, incl. the 14-day right to cancel (sealed-product exception) and the model cancellation form. Keep it in step with checkout (payment methods, 30-minute payment window, Netherlands only) and update `UPDATED`. Missing: the legal entity's name, address, KvK and VAT number.
- The homepage has an intro ("Wellness starts with a single breath") and a collection section ("Explore our collection.", button "Shop our essential oils", or "Explore…" while the shop is off, the four oils with their one-line descriptions in `OILS` in `src/pages/index.astro`, each linked to the visible product with that name, showing its main photo when it has one) "Our philosophy" (heading left, text right) and "Stay connected" (sage-dark band, Instagram and TikTok buttons); more sections to come. The FAQ and Shipping & Returns pages don't exist yet; their links currently show "page not found".
- The project isn't a git repository yet.

## Conventions

- Import from `src/` with the `@/` alias (`import Header from '@/components/Header.astro'`, set in `tsconfig.json`), never with `../`. Same-folder `./` imports are fine.
- Keep checks that matter on the server; anything hidden in the browser is cosmetic.
- Keep accessibility intact: labelled fields, `aria-invalid` and `aria-describedby` on errors, a visible focus outline (`sage-dark`), the skip link, and `aria-current` on menu links.
- Check new color pairings against the contrast table above before using them.
