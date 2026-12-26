#!/usr/bin/env node
/*
 * Check a comparison page before it becomes an artifact (see SKILL.md):
 *
 *   node .claude/skills/comparison-page/check.cjs <folder with index.html>
 *
 * Serves the folder, opens it at 1280×800 and 390×844, scrolls through so lazy images load, and reports sideways
 * scroll, page errors, missing files and images that didn't load. Scans every SVG and HTML file for scripts,
 * embedded images, base64 and outside links, and flags font files (they can't be read, so they can't be published).
 * Checks the link preview (thumb.png) and draws it as a text message shows it (.check/preview-in-a-text.png).
 * Writes full-page screenshots to <folder>/.check/ for you to look at, and <folder>/.check/files.json: the file list
 * for publish_files (index.html first, nothing from dot-folders, no spec or check files).
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { drawInAText } = require('./preview.cjs');

const dir = path.resolve(process.argv[2] || '.');
if (!fs.existsSync(path.join(dir, 'index.html'))) { console.error(`No index.html in ${dir}`); process.exit(1); }
const checkDir = path.join(dir, '.check');
fs.mkdirSync(checkDir, { recursive: true });

const TYPES = { '.html': 'text/html', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.mp4': 'video/mp4', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json' };

/** Every file the artifact would carry: not dot-folders, not the spec, not node files. */
function listFiles(d, rel = '') {
  const out = [];
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue;
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...listFiles(path.join(d, e.name), r));
    else if (!/^spec.*\.json$/.test(e.name)) out.push(r);
  }
  return out;
}

(async () => {
  const problems = [];
  const files = listFiles(dir);

  // What's in the files themselves.
  for (const f of files) {
    if (/\.(woff2?|ttf|otf)$/i.test(f)) problems.push(`${f}: a font file can't be read, so it can't be published (load fonts from Google Fonts instead)`);
    if (!/\.(svg|html)$/i.test(f)) continue;
    const s = fs.readFileSync(path.join(dir, f), 'utf8');
    const isPage = f === 'index.html';
    if (!isPage && /<script/i.test(s)) problems.push(`${f}: has a <script>`);
    if (/<image\b/i.test(s)) problems.push(`${f}: embeds an <image>`);
    if (/base64,/i.test(s) && !isPage) problems.push(`${f}: has base64 data`);
    if (/<foreignObject/i.test(s)) problems.push(`${f}: has a foreignObject`);
    if (!isPage && /(xlink:)?href="https?:/i.test(s)) problems.push(`${f}: links outside`);
  }
  const page = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  if (!/^<!DOCTYPE html>/i.test(page)) problems.push('index.html: must start with <!DOCTYPE html>');
  if (!/<meta name="claude:search"/.test(page)) problems.push('index.html: needs <meta name="claude:search"> right after <title>');
  if (/<script[^>]+src="https?:/i.test(page)) problems.push('index.html: loads an outside script');

  // The page in a browser.
  const missing = new Set();
  const server = http.createServer((req, res) => {
    const p = path.join(dir, decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html');
    if (!p.startsWith(dir) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { missing.add(req.url); res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(p).toLowerCase()] || 'application/octet-stream' });
    fs.createReadStream(p).pipe(res);
  });
  await new Promise((r) => server.listen(0, r));
  const base = `http://localhost:${server.address().port}/`;
  const b = await chromium.launch();
  // (Both sizes at once: they don't depend on each other.)
  await Promise.all([[1280, 800, 'desk'], [390, 844, 'phone']].map(async ([w, h, name]) => {
    const p = await b.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message.split('\n')[0]));
    p.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    await p.goto(base + 'index.html', { waitUntil: 'networkidle' });
    // Scroll through so lazy images load, then back to the top.
    const height = await p.evaluate(() => document.body.scrollHeight);
    for (let y = 0; y < height; y += h / 2) { await p.evaluate((y) => window.scrollTo(0, y), y); await p.waitForTimeout(120); }
    await p.evaluate(() => window.scrollTo(0, 0));
    await p.waitForLoadState('networkidle');
    await p.waitForTimeout(400);
    const r = await p.evaluate(() => ({
      sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      broken: [...document.images].filter((i) => !i.complete || i.naturalWidth === 0).map((i) => i.getAttribute('src')),
    }));
    if (r.sideways) problems.push(`${name}: the page scrolls sideways`);
    for (const src of r.broken) problems.push(`${name}: image didn't load: ${src}`);
    for (const e of errors) problems.push(`${name}: page error: ${e}`);
    await p.screenshot({ path: path.join(checkDir, `page-${name}.png`), fullPage: true });
    await p.close();
  }));
  // The link preview: named in the head, the right size, and drawn as small as a text shows it.
  const thumb = path.join(dir, 'thumb.png');
  if (!/<link rel="artifact-thumbnail" href="thumb\.png">/.test(page.slice(0, 8192))) problems.push('index.html: no link preview named in its first 8 KB (<link rel="artifact-thumbnail" href="thumb.png">)');
  else if (!fs.existsSync(thumb)) problems.push('thumb.png: the link preview is missing (build.cjs makes it)');
  else {
    const png = fs.readFileSync(thumb);
    const [tw, th] = [png.readUInt32BE(16), png.readUInt32BE(20)];
    if (tw > 2048 || th > 2048 || png.length > 1e6) problems.push(`thumb.png: ${tw}×${th}, ${Math.round(png.length / 1024)} KB; the limit is 2048 px a side and 1 MB`);
    const title = (page.match(/<title>(.*?)<\/title>/) || [])[1] || '';
    await drawInAText(b, dir, title.replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"'), path.join(checkDir, 'preview-in-a-text.png'));
  }
  await b.close();
  server.close();
  for (const m of missing) if (!/favicon\.ico/.test(m)) problems.push(`missing file: ${m}`);

  const list = ['index.html', ...files.filter((f) => f !== 'index.html')].map((f) => ({ as: f, path: path.join(dir, f) }));
  fs.writeFileSync(path.join(checkDir, 'files.json'), JSON.stringify(list));
  console.log(`${files.length} files; screenshots in ${checkDir}; file list for publish_files in ${path.join(checkDir, 'files.json')}`);
  if (problems.length) { console.log('Problems:\n  ' + problems.join('\n  ')); process.exit(2); }
  console.log('No problems found. Now look at the screenshots, and read every file you didn\'t write before publishing.');
})().catch((e) => { console.error(e); process.exit(1); });
