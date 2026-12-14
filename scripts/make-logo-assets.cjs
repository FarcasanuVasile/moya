// Regenerates the logo files from src/assets/logo.jpeg (brown wordmark on off-white):
//   src/assets/logo.png (transparent, cropped), public/og.jpg (1200×630 on cream), public/favicon.png, public/apple-touch-icon.png
// Usage: node scripts/make-logo-assets.cjs   (from the project root). The crop box and ink colour below are measured from that JPEG.
const sharp = require(require.resolve('sharp', { paths: [process.cwd()] }));
const INK = [84, 48, 24], BG_SUM = 255 + 253 + 246, INK_SUM = INK[0] + INK[1] + INK[2];
const CREAM = { r: 0xf3, g: 0xeb, b: 0xe0 };
(async () => {
  const { data, info } = await sharp('src/assets/logo.jpeg').removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: W, height: H } = info;
  const out = Buffer.alloc(W * H * 4);
  for (let i = 0, j = 0; i < data.length; i += 3, j += 4) {
    const a = Math.max(0, Math.min(1, (BG_SUM - (data[i] + data[i + 1] + data[i + 2])) / (BG_SUM - INK_SUM)));
    out[j] = INK[0]; out[j + 1] = INK[1]; out[j + 2] = INK[2]; out[j + 3] = Math.round(a * 255);
  }
  const pad = 6, box = { left: 182 - pad, top: 470 - pad, width: 1096 - 182 + 1 + 2 * pad, height: 759 - 470 + 1 + 2 * pad };
  const raw = { raw: { width: W, height: H, channels: 4 } };
  const logo = await sharp(out, raw).extract(box).png().toBuffer();
  await sharp(logo).toFile('src/assets/logo.png');

  // Find where the "M" ends: first fully empty column after the start.
  let mEnd = box.left;
  for (let x = 190; x < W; x++) {
    let empty = true;
    for (let y = 470; y <= 759 && empty; y++) if (out[(y * W + x) * 4 + 3] > 10) empty = false;
    if (empty) { mEnd = x; break; }
  }
  // The "M" alone (without the "Aroma Therapy" arc, which starts above it) for the icons.
  const m = await sharp(out, raw).extract({ left: 182, top: 512, width: mEnd - 182, height: 759 - 512 + 1 }).png().toBuffer();
  const icon = async (size, file) => {
    const inner = Math.round(size * 0.72);
    const glyph = await sharp(m).resize(inner, inner, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).toBuffer();
    await sharp({ create: { width: size, height: size, channels: 4, background: { ...CREAM, alpha: 1 } } })
      .composite([{ input: glyph, gravity: 'center' }]).png().toFile(file);
  };
  await icon(32, 'public/favicon.png');
  await icon(180, 'public/apple-touch-icon.png');

  const og = await sharp(logo).resize({ width: 820 }).toBuffer();
  await sharp({ create: { width: 1200, height: 630, channels: 3, background: CREAM } })
    .composite([{ input: og, gravity: 'center' }]).jpeg({ quality: 90 }).toFile('public/og.jpg');
  console.log('M ends at x =', mEnd, '| logo', (await sharp(logo).metadata()).width, 'x', (await sharp(logo).metadata()).height);
})();
