#!/usr/bin/env node
/**
 * Regenerates every raster icon / splash from the DIG DOWN logo mark (mirrors art/logo.tsx, variant "mark").
 * No native deps: renders inline SVG with Playwright's Chromium and screenshots at exact pixel sizes.
 *
 *   node tools/icons/generate.cjs
 *
 * Writes:
 *   client/public/icons/*            PWA icons (any + maskable), apple-touch-icon, favicon PNGs
 *   android/app/src/main/res/...     legacy + adaptive launcher icons and splash (only if android/ exists)
 *   client/public/favicon.svg        left untouched (hand-maintained)
 */
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..', '..');
const PUB = path.join(ROOT, 'client', 'public', 'icons');
const RES = path.join(ROOT, 'android', 'app', 'src', 'main', 'res');

const C = { bgTop: '#3a2416', bgBot: '#120a06', splash: '#0a0806', ember: '#ff8a3c', wood: '#8a5a2b' };

const DEFS = `<defs>
  <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${C.bgTop}"/><stop offset="1" stop-color="${C.bgBot}"/></linearGradient>
  <linearGradient id="steel" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#dfe6ee"/><stop offset="0.55" stop-color="#aeb7c2"/><stop offset="1" stop-color="#7f8996"/></linearGradient>
</defs>`;

const SHOVEL = `<g>
  <rect x="-3" y="-44" width="6" height="52" fill="${C.wood}"/>
  <rect x="-3" y="-44" width="2.2" height="52" fill="#b47a3c"/>
  <path d="M-13 -50h26v7h-4v-3h-18v3h-4z" fill="#b47a3c"/>
  <path d="M-6 6h12l2 6h-16z" fill="#7f8996"/>
  <path d="M-9 12h18c4 4 6 11 4 18-1.6 5.5-7 11-13 14-6-3-11.4-8.5-13-14-2-7 0-14 4-18z" fill="url(#steel)"/>
  <path d="M0 13l3 29-3 4-3-4z" fill="#fff" opacity="0.35"/>
</g>`;
const CHEVRON = `<path d="M30 32l20 16 20-16" fill="none" stroke="${C.ember}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" opacity="0.9"/>`;
const STRATA = `<path d="M0 74h100v26H0z" fill="#5e3d25"/><path d="M0 74h100v6H0z" fill="#7fa650"/><path d="M0 88h100v12H0z" fill="#3d2616"/>`;
const SHOVEL_PLACED = `<g transform="translate(50 56) scale(0.82)">${SHOVEL}</g>`;

/** 100x100 viewBox scenes. `inner` is drawn in logo coordinates. */
const svgs = {
  // Rounded-square badge on transparent corners: purpose "any", favicons, legacy launcher.
  badge: (r = 22) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${DEFS}
    <clipPath id="c"><rect width="100" height="100" rx="${r}"/></clipPath>
    <g clip-path="url(#c)"><rect width="100" height="100" fill="url(#bg)"/>${STRATA}</g>${CHEVRON}${SHOVEL_PLACED}</svg>`,
  // Full-bleed square; whole mark scaled to the central 72% (maskable safe zone is 80%, circle radius 40%).
  maskable: (scale = 0.72) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${DEFS}
    <rect width="100" height="100" fill="url(#bg)"/>${STRATA}
    <g transform="translate(50 50) scale(${scale}) translate(-50 -50)">${CHEVRON}${SHOVEL_PLACED}</g></svg>`,
  // Adaptive foreground: transparent, artwork inside the inner 66/108 safe zone.
  foreground: (scale = 0.76) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${DEFS}
    <g transform="translate(50 50) scale(${scale}) translate(-50 -53)">${CHEVRON}${SHOVEL_PLACED}</g></svg>`,
  // Adaptive background (also shipped as the vector drawable in res/drawable).
  background: () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${DEFS}
    <rect width="100" height="100" fill="url(#bg)"/>${STRATA}</svg>`,
  // Solid launch background with the badge centred (pre-Android-12 splash overlay, CENTER_CROP'd by the plugin).
  splash: () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="${C.splash}"/>
    <g transform="translate(50 50) scale(0.22) translate(-50 -50)">${svgs.badge().replace(/<svg[^>]*>/, '<g>').replace('</svg>', '</g>')}</g></svg>`,
};

async function main() {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  async function render(svg, size, out, transparent = true) {
    fs.mkdirSync(path.dirname(out), { recursive: true });
    const [w, h] = Array.isArray(size) ? size : [size, size];
    await page.setViewportSize({ width: w, height: h });
    await page.setContent(
      `<!doctype html><style>html,body{margin:0;background:transparent}svg{display:block;width:${w}px;height:${h}px}</style>${svg}`
    );
    await page.screenshot({ path: out, omitBackground: transparent, clip: { x: 0, y: 0, width: w, height: h } });
    return out;
  }

  const made = [];
  const web = async (name, svg, size) => made.push(await render(svg, size, path.join(PUB, name)));
  // PWA
  await web('icon-192.png', svgs.badge(), 192);
  await web('icon-512.png', svgs.badge(), 512);
  await web('icon-maskable-192.png', svgs.maskable(), 192);
  await web('icon-maskable-512.png', svgs.maskable(), 512);
  await web('apple-touch-icon.png', svgs.maskable(0.86), 180); // iOS rounds corners itself, wants opaque full-bleed
  await web('favicon-32.png', svgs.badge(), 32);
  await web('favicon-48.png', svgs.badge(), 48);

  // Android launcher icons
  if (fs.existsSync(path.join(ROOT, 'android', 'app', 'src', 'main'))) {
    const legacy = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };
    const adaptive = { mdpi: 108, hdpi: 162, xhdpi: 216, xxhdpi: 324, xxxhdpi: 432 };
    for (const d of Object.keys(legacy)) {
      const dir = path.join(RES, `mipmap-${d}`);
      made.push(await render(svgs.badge(18), legacy[d], path.join(dir, 'ic_launcher.png')));
      // Round legacy icon: clip the badge to a circle.
      const round = svgs.badge(50);
      made.push(await render(round, legacy[d], path.join(dir, 'ic_launcher_round.png')));
      made.push(await render(svgs.foreground(), adaptive[d], path.join(dir, 'ic_launcher_foreground.png')));
    }
    // Splash: drawable/splash.png (plugin overlay) + drawable-nodpi/splash_icon.png (badge used by drawable/splash_window.xml).
    made.push(await render(svgs.splash(), [1080, 1080], path.join(RES, 'drawable', 'splash.png'), false));
    made.push(await render(svgs.badge(), 512, path.join(RES, 'drawable-nodpi', 'splash_icon.png')));
    fs.mkdirSync(PUB, { recursive: true });
  }
  await browser.close();
  console.log(made.map((f) => path.relative(ROOT, f)).join('\n'));
}

main().catch((e) => { console.error(e); process.exit(1); });
