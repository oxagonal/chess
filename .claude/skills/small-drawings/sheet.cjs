#!/usr/bin/env node
/**
 * A contact sheet of small drawings on the app's dark card, each at its real sizes, with the reason under it.
 *   node sheet.cjs <sketches.json> <out.png> [--sizes 126,84] [--cols 6]
 * sketches.json: [{ name, why, keep?, box: "0 0 84 60", svg: "<path …/>" }]
 */
const fs = require('fs');
const { chromium } = require('playwright');

const [, , input, out, ...rest] = process.argv;
if (!input || !out) {
  console.error('node sheet.cjs <sketches.json> <out.png> [--sizes 126,84] [--cols 6]');
  process.exit(1);
}
const opt = (name, fallback) => (rest.includes(name) ? rest[rest.indexOf(name) + 1] : fallback);
const sizes = opt('--sizes', '126,84').split(',').map(Number);
const cols = Number(opt('--cols', '6'));
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

let used = 0;
/** One drawing at one width, its ids made its own (the same id twice on a page clips with the first one's shape). */
function draw(s, width) {
  const mine = `s${used++}-`;
  const [, , w, h] = s.box.split(/\s+/).map(Number);
  const body = s.svg.replace(/\bid="/g, `id="${mine}`).replace(/url\(#/g, `url(#${mine}`).replace(/href="#/g, `href="#${mine}`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${(width * h) / w}" viewBox="${s.box}">${body}</svg>`;
}

const sketches = JSON.parse(fs.readFileSync(input, 'utf8'));
const cell = sizes.reduce((a, b) => a + b + 16, 32);
const html = `<!doctype html><body><style>
  body { margin: 0; padding: 20px; background: #0a0807; color: #ece7df; font: 500 13px/1.35 Inter, system-ui, sans-serif; }
  main { display: grid; grid-template-columns: repeat(${cols}, ${Math.max(cell, 180)}px); gap: 12px; width: max-content; }
  div { background: #1c1b19; border-radius: 8px; padding: 20px 16px 14px; }
  div.keep { box-shadow: inset 0 0 0 2px #6fae5c; }
  p { display: flex; align-items: center; gap: 16px; margin: 0 0 12px; }
  span { display: block; color: #a39d93; font-size: 12px; }
</style><main>${sketches
  .map((s, i) => `<div class="${s.keep ? 'keep' : ''}"><p>${sizes.map((w) => draw(s, w)).join('')}</p>${i + 1} ${esc(s.name)}<span>${esc(s.why)}</span></div>`)
  .join('')}</main></body>`;

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ deviceScaleFactor: 2, viewport: { width: 400, height: 400 } });
  await page.route('**/*', (r) => r.abort());
  await page.setContent(html);
  await page.locator('main').screenshot({ path: out });
  await browser.close();
  console.log(`${sketches.length} drawings at ${sizes.join(', ')} px: ${out}`);
})();
