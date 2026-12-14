// @ts-check
import { defineConfig, envField, fontProviders } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';
import sitemap from '@astrojs/sitemap';
import vercel from '@astrojs/vercel';
import { site } from './src/config/site.ts';

const siteHost = new URL(site.url).hostname;

// https://astro.build/config
export default defineConfig({
  // Used for canonical URLs, the sitemap and absolute og:image links.
  site: site.url,
  // Every page is rendered on request: the header and footer depend on the shop_enabled setting.
  // A page that never changes can opt back into a static build with `export const prerender = true`.
  output: 'server',
  // Product photos come from Supabase Storage. On Vercel they are resized and cached by Vercel's image service
  // (sharp in development), so the product grid loads small versions instead of the uploaded originals.
  adapter: vercel({ imageService: true, devImageService: 'sharp' }),
  image: {
    remotePatterns: [{ protocol: 'https', hostname: '**.supabase.co', pathname: '/storage/v1/object/public/product-images/**' }],
  },
  integrations: [sitemap()],
  security: {
    // Hosts the server answers for. Needed so form POSTs (contact form) pass Astro's same-origin check.
    allowedDomains: [
      { hostname: siteHost, protocol: 'https' },
      { hostname: `www.${siteHost}`, protocol: 'https' },
      // The *.vercel.app addresses of this project (production and the current deployment), set by Vercel during the build.
      ...[process.env.VERCEL_PROJECT_PRODUCTION_URL, process.env.VERCEL_BRANCH_URL, process.env.VERCEL_URL]
        .flatMap((hostname) => (hostname ? [{ hostname, protocol: 'https' }] : [])),
    ],
  },
  env: {
    // Secrets are read from the environment when the server runs; they are never written into the build.
    schema: {
      DATABASE_URL: envField.string({ context: 'server', access: 'secret', optional: true }),
      IP_HASH_SALT: envField.string({ context: 'server', access: 'secret', optional: true }),
      // Supabase Auth (customer accounts). Supabase → Project Settings → API.
      SUPABASE_URL: envField.string({ context: 'server', access: 'secret', optional: true }),
      SUPABASE_ANON_KEY: envField.string({ context: 'server', access: 'secret', optional: true }),
      // Stripe (iDEAL payments). Dashboard → Developers → API keys, and the webhook's signing secret.
      STRIPE_SECRET_KEY: envField.string({ context: 'server', access: 'secret', optional: true }),
      STRIPE_WEBHOOK_SECRET: envField.string({ context: 'server', access: 'secret', optional: true }),
      // Order emails through Resend (resend.com → API Keys). EMAIL_FROM must use a domain verified in Resend,
      // e.g. "Moya Aroma Therapy <orders@your-domain>"; until then Resend's test sender only reaches your own address.
      RESEND_API_KEY: envField.string({ context: 'server', access: 'secret', optional: true }),
      EMAIL_FROM: envField.string({ context: 'server', access: 'secret', optional: true }),
      // Where new-order alerts go (default: the contact email in src/config/site.ts).
      ORDER_NOTIFY_EMAIL: envField.string({ context: 'server', access: 'secret', optional: true }),
    },
  },
  // Downloaded at build time and served from this site (no requests to Google from visitors' browsers).
  fonts: [
    {
      provider: fontProviders.google(),
      name: 'Playfair Display',
      cssVariable: '--font-playfair',
      weights: ['400 900'], // variable font: every weight in one file
      styles: ['normal'],
      subsets: ['latin'],
      fallbacks: ['Georgia', 'serif'],
    },
    {
      provider: fontProviders.google(),
      name: 'Lato',
      cssVariable: '--font-lato',
      weights: [400, 700],
      styles: ['normal', 'italic'],
      subsets: ['latin'],
      fallbacks: ['system-ui', 'sans-serif'],
    },
  ],
  vite: {
    plugins: [tailwindcss()],
  },
});
