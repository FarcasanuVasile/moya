// TEMPORARY (testing only, remove before launch): logs every page view to the page_views table.
// To remove: delete this file and its call in src/middleware.ts, then `drop table if exists page_views;`.
import { createHash } from 'node:crypto';
import type { APIContext } from 'astro';
import { getSecret } from 'astro:env/server';
import { geolocation, ipAddress, waitUntil } from '@vercel/functions';
import { getPool } from './db';

const SKIP = /^\/(api|_astro|_image|_actions|@|favicon|apple-touch-icon|robots\.txt|sitemap)/;
const BOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp|curl|wget|python|headless|lighthouse/i;

// Browser, operating system and device type from the user agent. The first match wins, so in-app browsers
// and Chrome-based browsers come before Chrome, and Chrome before Safari (Chrome's user agent says Safari too).
const BROWSERS: [string, RegExp][] = [
  ['Instagram', /Instagram ([\d.]+)/],
  ['Facebook', /FBAV\/([\d.]+)/],
  ['TikTok', /musical_ly|BytedanceWebview|TikTok/], // its numbers are build numbers, not versions
  ['Edge', /Edg(?:e|A|iOS)?\/([\d.]+)/],
  ['Opera', /(?:OPR|Opera)\/([\d.]+)/],
  ['Samsung Internet', /SamsungBrowser\/([\d.]+)/],
  ['Firefox', /(?:Firefox|FxiOS)\/([\d.]+)/],
  ['Chrome', /(?:Chrome|CriOS)\/([\d.]+)/],
  ['Safari', /Version\/([\d.]+).*Safari\//],
];
const SYSTEMS: [string, RegExp][] = [
  ['iOS', /iPhone|iPad|iPod/],
  ['Android', /Android/],
  ['Windows', /Windows/],
  ['ChromeOS', /CrOS/],
  ['macOS', /Mac OS X|Macintosh/],
  ['Linux', /Linux/],
];

export function parseUserAgent(ua: string, headers?: Headers) {
  const b = BROWSERS.find(([, re]) => re.test(ua));
  const version = b ? (ua.match(b[1])?.[1]?.split('.')[0] ?? null) : null;
  const os = SYSTEMS.find(([, re]) => re.test(ua))?.[0] ?? null;
  // Chrome also says it directly ("?1" on phones).
  const mobileHint = headers?.get('sec-ch-ua-mobile');
  const device = BOT.test(ua)
    ? 'bot'
    : /iPad|Tablet/i.test(ua) || (/Android/.test(ua) && !/Mobile/.test(ua))
      ? 'tablet'
      : mobileHint === '?1' || /Mobi|iPhone|iPod/.test(ua)
        ? 'mobile'
        : 'desktop';
  return { browser: b?.[0] ?? null, browserVersion: version, os, device };
}

const cut = (s: string | null | undefined, max: number) => (s ? s.slice(0, max) : null);
const num = (s: string | undefined) => (s && Number.isFinite(Number(s)) ? Number(s) : null);

/**
 * Logs one page view (HTML pages only, admin pages included; not files or API calls), after the response is sent:
 * it never slows down or breaks the page.
 */
export function logPageView(context: APIContext, response: Response, userId: string | null) {
  // Only on the deployed site: views on the dev server (localhost) aren't logged.
  if (import.meta.env.DEV) return;
  const { request, url } = context;
  if (request.method !== 'GET' || SKIP.test(url.pathname)) return;
  if (!(response.headers.get('content-type') ?? '').startsWith('text/html')) return;
  // Link prefetches aren't views.
  if (request.headers.get('sec-purpose')?.includes('prefetch') || request.headers.get('purpose') === 'prefetch') return;

  let ip = ipAddress(request);
  if (!ip) {
    try {
      ip = context.clientAddress;
    } catch {
      ip = undefined;
    }
  }
  const ua = request.headers.get('user-agent');
  // Bots (crawlers, link previews, deploy screenshots) and requests without a user agent aren't logged.
  if (!ua || BOT.test(ua)) return;
  const visitor = ip
    ? createHash('sha256').update(`${getSecret('IP_HASH_SALT') ?? ''}:${ip}`).digest('hex').slice(0, 32)
    : null;
  const geo = geolocation(request);
  const city = geo.city ? decodeURIComponent(geo.city) : null;
  const agent = parseUserAgent(ua, request.headers);

  const insert = getPool()
    .query(
      // Returning: this visitor (same IP hash) or account was here before, more than 30 minutes ago (an
      // earlier visit, not an earlier page of this one). Otherwise new.
      `insert into page_views (path, status, referrer, user_agent, is_bot, user_id, visitor, country, region, city,
                               postal_code, latitude, longitude, browser, browser_version, os, device, visitor_type)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17,
               case when exists (select 1 from page_views
                                  where (visitor = $7 or user_id = $6::uuid)
                                    and created_at < now() - interval '30 minutes')
                    then 'returning' else 'new' end)`,
      [
        cut(url.pathname + url.search, 500),
        response.status,
        cut(request.headers.get('referer'), 500),
        cut(ua, 500),
        false,
        userId,
        visitor,
        cut(geo.country, 2),
        cut(geo.countryRegion, 10),
        cut(city, 100),
        cut(geo.postalCode, 20),
        num(geo.latitude),
        num(geo.longitude),
        agent.browser,
        agent.browserVersion,
        agent.os,
        agent.device,
      ],
    )
    .catch((err) => console.error('[page-views] logging failed', err));
  // On Vercel, keep the function alive until the row is written; locally the promise just runs.
  waitUntil(insert);
}
