# Design: Moya

The locked system. Every Hallmark run reads this first and pages share it. Change it on purpose; the file is the rule.

## System
- Genre: editorial
- Shape of the first page: Marquee Hero (home: a Poster hero, the lavender field full-bleed)
- Theme: brand (the client's cream, ink and sage; Playfair Display and Lato; the MOYA wordmark)
- Axes: light/high-contrast-serif/chromatic-green · posture: restrained

## Tokens
`src/styles/tokens.css` is the source of truth (a Tailwind 4 `@theme static` block, so each is a utility: `bg-paper`, `text-heading`, `text-display`, `rounded-card`). The roles:
```css
:root {
  --color-paper: oklch(94.3% 0.017 76.1);  --color-paper-2: oklch(96.6% 0.011 76);  --color-paper-3: oklch(90.6% 0.022 72);
  --color-ink: oklch(36.6% 0.003 17.3);  --color-ink-2: oklch(45.5% 0.008 40);  --color-muted: oklch(54% 0.008 40);  --color-rule: oklch(77.2% 0.026 65.5);
  --color-heading: oklch(56.9% 0.052 126.7);  /* sage: headings and large text only */
  --color-accent: oklch(50.8% 0.048 127.1);  --color-accent-ink: oklch(97.8% 0.008 76);  --color-focus: oklch(48% 0.11 128);
  --font-display: Playfair Display (400 only);  --font-body: Lato (400, 700);
  --radius-card: 6px;  --radius-pill: 999px;  --rule-hair: 1px;  --shadow-card: none;
}
```
The old names (`cream`, `sage`, `sage-dark`, `sand`, `font-serif`, `font-sans`) are aliases of these roles in `global.css`, kept for the account, checkout and admin screens. Public pages use the role names. Tailwind's own `text-xs` to `text-3xl` keep Tailwind's values; public pages size type with `text-display`, `text-display-s`, `text-section`, `text-title`, `text-lead`, `text-lg`, `text-sm`.

## Page frame
- One container: `.wrap` (1440px cap, 64px gutters, 24px under 60rem, 16px under 40rem). Never Tailwind's `container`, never `max-w-6xl mx-auto px-4`.
- Twelve columns (`md:grid-cols-12` / `lg:grid-cols-12`, gap `gap-8`); place blocks on column spans so left edges line up with the nav.
- Section padding from the scale: `py-30` (120px), `py-36` (144px), `py-44` (176px), mixed; bands `py-24 md:py-30`.
- Page openers (the Banner hero on inner pages): `h1` at `text-display` (or `text-display-s` for long heads), `leading-[1.02]`, on columns 1 to 7; its one lead line at `text-lead` on columns 8 to 12 or beneath. No eyebrow above it.
- Section heads: `h2` at `text-section`, six words or fewer; item titles `h3` at `text-title`.
- Surfaces: whitespace, then a hairline (`border-rule`), then a well (`bg-paper-2` or `bg-paper-3`, no border). Never a white card on cream, never a card in a card, never `bg-white/*`.

## Type rules
- Headings: Playfair 400, `text-heading` (sage) on paper, `text-accent-ink` on the sage band; one colour, one weight, no italic word inside.
- Body: Lato 16px+, `leading-relaxed`, `text-ink`; secondary text `text-ink-2`. Measure 45 to 75ch.
- Labels, captions, meta, nav links, table heads: Lato, `text-sm`, sentence case, untracked. Never `uppercase`, never `tracking-*`.
- No middle-dot strings (one dot in a byline at most), no arrow glued to link text (`← Back` is out: use an icon with a gap, or words alone).

## Controls
- Primary: `.btn`, a sage-dark pill, 48px, Lato 700, turning sand with ink on hover. One filled primary per screen.
- Secondary: `.btn btn--quiet` (outlined, same height and radius). On the sage band: `.btn btn--on-accent`.
- Text links in prose: `.link`.
- Inputs: 48px, `border border-muted`, `bg-paper-2`, `rounded-card`; focus is the global outline ring, never a border change; disabled by `disabled` attribute + `opacity-55 cursor-not-allowed`.

## Pictures
- Library stand-ins only through `node <hallmark>/scripts/theme.mjs photos`, in a `<figure class="photo" data-slot="<name>" data-alt="what the owner's own photo should show">`, credited through `<BaseLayout credits={[...]}>`. Below the hero, photos take at most a third of a page. Never a hover zoom on an image.
- Product photos come from the database (`<Image>`), framed with `rounded-card` on `bg-paper-3`.

## Motion
- Character: calm. Colour transitions at 220ms; no reveals; under reduced motion everything ends at once.

## Exports
`src/styles/tokens.css` in this project (Tailwind 4 `@theme static`).
