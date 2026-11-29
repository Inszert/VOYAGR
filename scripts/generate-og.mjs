/**
 * Generate the landing page's Open Graph image: public/og/landing.png, 1200x630.
 *
 * Why a PNG: Facebook, LinkedIn, Slack and X do not render an SVG og:image, so the file has to be
 * a raster. The repo has no image library, so this draws an SVG from the design tokens and has the
 * browser Playwright already uses for the test suite rasterise it. No new dependency.
 *
 * Colours are the tokens in src/app/globals.css (--color-bg, --color-panel, --color-text,
 * --color-tint-ink, --color-stage-sea, --color-stage-atmosphere, --color-accent-to).
 * The image states no price: a figure on a preview card would be a promise.
 *
 * Usage: node scripts/generate-og.mjs   (PLAYWRIGHT_CHANNEL=chrome where the bundled browser is blocked)
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'public', 'og', 'landing.png');

const T = {
  bg: '#05070e',
  panel: '#0c101b',
  text: '#ffffff',
  muted: '#98a0b0',
  tint: '#e3c08d',
  sea: '#1a4468',
  atmosphere: '#4f9dff',
  cta: '#a0633a',
};

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs>
    <radialGradient id="globe" cx="40%" cy="35%" r="75%">
      <stop offset="0" stop-color="${T.sea}"/>
      <stop offset="1" stop-color="${T.bg}"/>
    </radialGradient>
  </defs>
  <rect width="1200" height="630" fill="${T.bg}"/>
  <circle cx="960" cy="330" r="290" fill="${T.atmosphere}" opacity="0.18"/>
  <circle cx="960" cy="330" r="270" fill="url(#globe)" stroke="${T.atmosphere}" stroke-opacity="0.55" stroke-width="2"/>
  <g fill="none" stroke="${T.tint}" stroke-width="2" stroke-opacity="0.8">
    <path d="M880 250 Q 960 150 1050 230"/>
    <path d="M880 250 Q 930 330 1020 400"/>
  </g>
  <g fill="${T.tint}"><circle cx="880" cy="250" r="7"/><circle cx="1050" cy="230" r="7"/><circle cx="1020" cy="400" r="7"/></g>
  <text x="80" y="110" fill="${T.tint}" font-family="Georgia, 'Times New Roman', serif" font-size="40">Voyagr</text>
  <text x="80" y="260" fill="${T.text}" font-family="Georgia, 'Times New Roman', serif" font-size="76" letter-spacing="-2">See where you can go,</text>
  <text x="80" y="345" fill="${T.text}" font-family="Georgia, 'Times New Roman', serif" font-size="76" letter-spacing="-2">priced as a <tspan fill="${T.tint}">whole trip</tspan></text>
  <text x="80" y="430" fill="${T.muted}" font-family="Arial, Helvetica, sans-serif" font-size="30">Flights, hotel and airport transfer, priced together.</text>
  <rect x="80" y="490" width="300" height="64" rx="32" fill="${T.cta}"/>
  <text x="230" y="531" text-anchor="middle" fill="${T.text}" font-family="Arial, Helvetica, sans-serif" font-size="26" font-weight="600">Search trips</text>
</svg>`;

mkdirSync(dirname(out), { recursive: true });
const channel = process.env.PLAYWRIGHT_CHANNEL;
const browser = await chromium.launch(channel ? { channel } : {});
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.setContent(`<body style="margin:0">${svg}</body>`);
writeFileSync(
  out,
  await page.screenshot({ type: 'png', clip: { x: 0, y: 0, width: 1200, height: 630 } }),
);
await browser.close();
console.log(`wrote ${out}`);
