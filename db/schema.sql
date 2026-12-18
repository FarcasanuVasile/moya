-- Moya database schema. Safe to run more than once: npm run db:migrate

-- Messages sent through the contact form.
create table if not exists contact_messages (
  id         bigint generated always as identity primary key,
  name       text        not null,
  email      text        not null,
  message    text        not null,
  -- SHA-256 of the sender's IP address with a secret salt: lets us limit how often one address
  -- can send, without storing the address itself.
  ip_hash    text,
  created_at timestamptz not null default now()
);
create index if not exists contact_messages_ip_recent on contact_messages (ip_hash, created_at desc);

-- Supabase exposes tables in `public` through its Data API. Row level security with no policies
-- blocks that path entirely; the site's server connects directly with DATABASE_URL instead.
alter table contact_messages enable row level security;
-- When the admin marked the message as read (Admin → Messages); null = unread.
alter table contact_messages add column if not exists read_at timestamptz;

-- Shop settings changed from the admin. Exactly one row (id = 1).
create table if not exists shop_settings (
  id           smallint    primary key default 1 check (id = 1),
  -- On: prices, quantity, Add to cart and checkout. Off: catalog only (image and title).
  shop_enabled boolean     not null default true,
  updated_at   timestamptz not null default now()
);
insert into shop_settings (id) values (1) on conflict (id) do nothing;
alter table shop_settings enable row level security;

-- Emails of the accounts allowed into /admin. Manage with: npm run admin -- add|remove|list [email]
-- An account counts as admin only once its email is confirmed in Supabase.
create table if not exists admins (
  email      text primary key check (email = lower(email)),
  created_at timestamptz not null default now()
);
alter table admins enable row level security;

-- Products, managed in /admin/products. Prices in euro cents. One price per product: another size is
-- another product. `stock` goes down with each paid order; 0 shows "Out of stock".
-- Hidden products (is_visible = false) don't appear in the shop at all.
create table if not exists products (
  id          bigint generated always as identity primary key,
  slug        text        not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name        text        not null check (length(name) between 1 and 120),
  description text        not null default '',
  price_cents integer     not null check (price_cents >= 0),
  stock       integer     not null default 0 check (stock >= 0),
  is_visible  boolean     not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
alter table products enable row level security;

-- Product information for the product page: "Details" (botanical name, origin, size),
-- ("How to use" and "Benefits" are the JSON lists below). Empty means not shown.
alter table products
  add column if not exists botanical_name text not null default '' check (length(botanical_name) <= 120),
  add column if not exists origin         text not null default '' check (length(origin) <= 120),
  add column if not exists size           text not null default '' check (length(size) <= 120);
-- "Plant part used" was removed from Details.
alter table products drop column if exists plant_part;
-- There was a "Safety" text section; it was removed.
alter table products drop column if exists safety;
-- "Aroma profile" in Details (e.g. "Floral, herbal").
alter table products add column if not exists aroma_profile text not null default '' check (length(aroma_profile) <= 120);
-- "Product information" in the admin: the last section of the product page.
alter table products add column if not exists packaging text not null default '';
-- Now a whole section (it began as a one-line note), so up to 2000 characters.
alter table products drop constraint if exists products_packaging_check;
alter table products add constraint products_packaging_check check (length(packaging) <= 2000);
-- "How to use": a list of { "title": "Diffuser", "text": "Add the recommended amount…" } (title may be empty).
alter table products add column if not exists usage jsonb not null default '[]'::jsonb
  check (jsonb_typeof(usage) = 'array');
-- "Benefits and characteristics": short lines, e.g. ["Calming floral aroma", "100% pure essential oil"].
alter table products add column if not exists benefits jsonb not null default '[]'::jsonb
  check (jsonb_typeof(benefits) = 'array');
-- It used to be one text (how_to_use): move any text into the list (without a title), then drop the column.
do $$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'products' and column_name = 'how_to_use') then
    update products set usage = jsonb_build_array(jsonb_build_object('title', '', 'text', how_to_use))
     where how_to_use <> '' and usage = '[]'::jsonb;
    alter table products drop column how_to_use;
  end if;
end $$;

-- Old addresses of renamed products (the address is made from the name), so shared links still work:
-- /products/<old slug> redirects to the product's current address.
create table if not exists product_old_slugs (
  slug       text        primary key,
  product_id bigint      not null references products (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table product_old_slugs enable row level security;

-- Product photos, in order: the first (lowest position) is the main photo, used on cards, in the cart and
-- as the share image. `path` is the file in the "product-images" storage bucket.
create table if not exists product_images (
  id         bigint      generated always as identity primary key,
  product_id bigint      not null references products (id) on delete cascade,
  path       text        not null unique,
  position   integer     not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists product_images_product on product_images (product_id, position, id);
alter table product_images enable row level security;

-- Products used to have a single photo (products.image_path): move it into product_images.
do $$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'products' and column_name = 'image_path') then
    insert into product_images (product_id, path, position)
      select id, image_path, 0 from products where image_path is not null
      on conflict (path) do nothing;
    alter table products drop column image_path;
  end if;
end $$;

-- Product photos: a public Supabase Storage bucket (anyone can view the images the shop shows), where only
-- confirmed admins can upload, replace or delete. The site uploads with the admin's own login, so no secret
-- key is needed. Skipped on a plain PostgreSQL without Supabase.
do $$
begin
  if to_regclass('storage.objects') is null or to_regclass('auth.users') is null then
    return;
  end if;

  execute $f$
    create or replace function public.is_site_admin() returns boolean
    language sql stable security definer set search_path = '' as $body$
      select exists (
        select 1 from auth.users u join public.admins a on a.email = lower(u.email)
         where u.id = auth.uid() and u.email_confirmed_at is not null)
    $body$
  $f$;
  revoke execute on function public.is_site_admin() from public, anon;
  grant execute on function public.is_site_admin() to authenticated;

  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('product-images', 'product-images', true, 4194304, array['image/jpeg', 'image/png', 'image/webp'])
  on conflict (id) do nothing;

  drop policy if exists "product images: admins write" on storage.objects;
  create policy "product images: admins write" on storage.objects for all to authenticated
    using (bucket_id = 'product-images' and public.is_site_admin())
    with check (bucket_id = 'product-images' and public.is_site_admin());
end
$$;

-- Shopping carts. A guest's cart is found by its id, kept in an httpOnly cookie (moya_cart); a logged-in
-- customer's cart by user_id (Supabase auth user). On login the guest cart is merged into the user's cart.
-- Prices are never stored here: they are read from products whenever the cart is shown.
create table if not exists carts (
  id         uuid        primary key default gen_random_uuid(),
  user_id    uuid        unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists carts_guest_updated on carts (updated_at) where user_id is null;
alter table carts enable row level security;

create table if not exists cart_items (
  cart_id    uuid    not null references carts (id) on delete cascade,
  product_id bigint  not null references products (id) on delete cascade,
  quantity   integer not null check (quantity between 1 and 99),
  added_at   timestamptz not null default now(),
  primary key (cart_id, product_id)
);
alter table cart_items enable row level security;

-- Free delivery for orders whose subtotal reaches this amount (euro cents). Null = no free delivery offer.
alter table shop_settings add column if not exists free_delivery_from_cents integer
  check (free_delivery_from_cents >= 0);
-- Card payments (Stripe card, Apple Pay, Google Pay) offered at checkout. iDEAL and pay on delivery stay.
alter table shop_settings add column if not exists card_enabled boolean not null default true;
-- iDEAL payments offered at checkout.
alter table shop_settings add column if not exists ideal_enabled boolean not null default true;
-- Pay on delivery offered at checkout.
alter table shop_settings add column if not exists cod_enabled boolean not null default true;

-- Customers' delivery addresses (several per account). At most one default per customer (used first at
-- checkout). Every query must filter by user_id: the server is the only gate, there are no RLS policies.
create table if not exists addresses (
  id          bigint generated always as identity primary key,
  user_id     uuid        not null references auth.users (id) on delete cascade,
  full_name   text        not null check (char_length(full_name) between 1 and 100),
  line1       text        not null check (char_length(line1) between 1 and 120),
  line2       text        not null default '' check (char_length(line2) <= 120),
  city        text        not null check (char_length(city) between 1 and 80),
  postal_code text        not null check (char_length(postal_code) between 1 and 20),
  region      text        not null default '' check (char_length(region) <= 80),
  country     char(2)     not null check (country ~ '^[A-Z]{2}$'),
  phone       text        not null default '' check (char_length(phone) <= 30),
  is_default  boolean     not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists addresses_user on addresses (user_id);
create unique index if not exists addresses_one_default on addresses (user_id) where is_default;
alter table addresses enable row level security;

-- Flat delivery price (euro cents) charged when the order doesn't reach free delivery. 0 = free delivery.
alter table shop_settings add column if not exists delivery_price_cents integer not null default 0
  check (delivery_price_cents >= 0);

-- Orders. Prices, product names and the delivery address are copied in at checkout, so an order never
-- changes when a product or an address is edited later. Stock is taken when the order is created (also
-- while an online payment is open) and given back if the order is cancelled or the payment expires.
--   status:  awaiting_payment (online payment not done yet) → processing → shipped → completed; or cancelled
--   payment: unpaid / paid (iDEAL or card: by the Stripe webhook; pay on delivery: when marked delivered)
create table if not exists orders (
  id                bigint generated always as identity (start with 1001) primary key,
  user_id           uuid        references auth.users (id) on delete set null,
  email             text        not null,
  status            text        not null check (status in ('awaiting_payment', 'processing', 'shipped', 'completed', 'cancelled')),
  payment_method    text        not null check (payment_method in ('ideal', 'card', 'cod')),
  payment_status    text        not null default 'unpaid' check (payment_status in ('unpaid', 'paid')),
  ship_name         text        not null,
  ship_line1        text        not null,
  ship_line2        text        not null default '',
  ship_city         text        not null,
  ship_postal_code  text        not null,
  ship_region       text        not null default '',
  ship_country      char(2)     not null,
  ship_phone        text        not null default '',
  subtotal_cents    integer     not null check (subtotal_cents >= 0),
  delivery_cents    integer     not null check (delivery_cents >= 0),
  total_cents       integer     not null check (total_cents >= 0),
  stripe_session_id text        unique,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  paid_at           timestamptz
);
create index if not exists orders_user on orders (user_id, created_at desc);
create index if not exists orders_created on orders (created_at desc);
alter table orders enable row level security;

create table if not exists order_items (
  id               bigint generated always as identity primary key,
  order_id         bigint  not null references orders (id) on delete cascade,
  product_id       bigint  references products (id) on delete set null,
  name             text    not null,
  unit_price_cents integer not null check (unit_price_cents >= 0),
  quantity         integer not null check (quantity between 1 and 99)
);
create index if not exists order_items_order on order_items (order_id);
alter table order_items enable row level security;

-- Card payments (added after the orders table was first created).
alter table orders drop constraint if exists orders_payment_method_check;
alter table orders add constraint orders_payment_method_check check (payment_method in ('ideal', 'card', 'cod'));

-- When the order emails went out (null: not yet). Each is sent once per order.
alter table orders add column if not exists confirmation_sent_at timestamptz;
alter table orders add column if not exists shop_notified_at timestamptz;

-- Blog posts (Admin → Posts, public at /blog/<slug>). `slug` is made from the title; `image_path` is a file
-- in the "product-images" bucket under blog/. Drafts (is_published = false) are only seen in the admin.
create table if not exists posts (
  id           bigint generated always as identity primary key,
  slug         text        not null unique check (slug ~ '^[a-z0-9-]{1,100}$'),
  title        text        not null check (char_length(title) between 1 and 120),
  intro        text        not null check (char_length(intro) between 1 and 300),
  body         text        not null check (char_length(body) between 1 and 20000),
  author       text        not null check (char_length(author) between 1 and 80),
  published_on date        not null default current_date,
  image_path   text,
  image_alt    text        not null default '' check (char_length(image_alt) <= 200),
  is_published boolean     not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists posts_published on posts (published_on desc, id desc) where is_published;
alter table posts enable row level security;

-- Old addresses of renamed posts: /blog/<old> redirects to the current one.
create table if not exists post_old_slugs (
  slug       text        primary key,
  post_id    bigint      not null references posts (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table post_old_slugs enable row level security;

-- Profile photos (Account → Account). One row per user who added one; `avatar_path` is the file in the public
-- "avatars" bucket, under a folder named after the user's id.
create table if not exists profiles (
  user_id     uuid        primary key,
  avatar_path text,
  updated_at  timestamptz not null default now()
);
alter table profiles enable row level security;

-- Blog posts are written by the admin who creates them: `author_id` links to that user (for the name and
-- profile photo); `author` keeps the name as it was, in case the account is deleted.
alter table posts add column if not exists author_id uuid;

do $$
begin
  if to_regclass('auth.users') is null then
    return;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'profiles_user_fkey') then
    alter table profiles add constraint profiles_user_fkey foreign key (user_id) references auth.users (id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'posts_author_fkey') then
    alter table posts add constraint posts_author_fkey foreign key (author_id) references auth.users (id) on delete set null;
  end if;
end
$$;

-- The "avatars" bucket: public to view; a logged-in user can only write inside their own folder (<user id>/…).
-- The site uploads with the user's own login, so no secret key is needed. Max 2 MB.
do $$
begin
  if to_regclass('storage.objects') is null then
    return;
  end if;
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('avatars', 'avatars', true, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
  on conflict (id) do nothing;

  drop policy if exists "avatars: own folder" on storage.objects;
  create policy "avatars: own folder" on storage.objects for all to authenticated
    using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text)
    with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
end
$$;

-- TEMPORARY (testing only, remove before launch together with src/lib/server/page-views.ts and its call in
-- src/middleware.ts, then run: drop table if exists page_views;)
-- One row per page view. `visitor` is a salted hash of the IP address (same visitor = same hash, the address
-- itself is not stored); the location comes from Vercel's IP lookup (empty in local dev).
create table if not exists page_views (
  id          bigint generated always as identity primary key,
  created_at  timestamptz not null default now(),
  path        text        not null,
  status      integer     not null,
  referrer    text,
  user_agent  text,
  is_bot      boolean     not null default false,
  user_id     uuid,
  visitor     text,
  country     text,
  region      text,
  city        text,
  postal_code text,
  latitude    double precision,
  longitude   double precision
);
create index if not exists page_views_created on page_views (created_at desc);
-- Read from the user agent: browser (and version), operating system, device type (mobile / tablet / desktop / bot).
alter table page_views add column if not exists browser         text;
alter table page_views add column if not exists browser_version text;
alter table page_views add column if not exists os              text;
alter table page_views add column if not exists device          text;
-- 'new' or 'returning': returning when the same visitor (or account) was seen more than 30 minutes earlier.
alter table page_views add column if not exists visitor_type    text;
create index if not exists page_views_visitor on page_views (visitor, created_at);
create index if not exists page_views_user on page_views (user_id, created_at) where user_id is not null;
alter table page_views enable row level security;

-- Returns: customers ask to send back products from a shipped or delivered order (Account → Returns); the admin
-- approves or declines, then marks them received and refunded (Admin → Returns). One return belongs to one order.
create table if not exists returns (
  id         bigint generated always as identity primary key,
  order_id   bigint      not null references orders (id) on delete cascade,
  user_id    uuid        references auth.users (id) on delete set null,
  status     text        not null default 'requested'
             check (status in ('requested', 'approved', 'received', 'refunded', 'declined')),
  reason     text        not null check (reason in ('changed-mind', 'damaged', 'wrong-item', 'other')),
  note       text        not null default '' check (char_length(note) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists returns_user on returns (user_id, created_at desc);
create index if not exists returns_order on returns (order_id);
create index if not exists returns_created on returns (created_at desc);
alter table returns enable row level security;

create table if not exists return_items (
  id            bigint  generated always as identity primary key,
  return_id     bigint  not null references returns (id) on delete cascade,
  order_item_id bigint  not null references order_items (id) on delete cascade,
  quantity      integer not null check (quantity between 1 and 99),
  unique (return_id, order_item_id)
);
create index if not exists return_items_order_item on return_items (order_item_id);
alter table return_items enable row level security;
-- Refunds: "Accept return" refunds online payments through Stripe at once (status refunded); pay-on-delivery
-- returns wait as approved ("Accepted") until the admin has sent a bank transfer. 'received' is no longer used.
alter table returns add column if not exists refund_cents integer check (refund_cents >= 0);
alter table returns add column if not exists refund_includes_delivery boolean not null default false;
alter table returns add column if not exists stripe_refund_id text unique;
alter table returns add column if not exists refunded_at timestamptz;
alter table returns drop constraint if exists returns_status_check;
alter table returns add constraint returns_status_check check (status in ('requested', 'approved', 'refunded', 'declined'));
