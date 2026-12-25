/*
 * The link preview: the card with a picture that shows when the page's link is texted or posted. 1200×630, drawn by
 * the browser from the spec: the title, a short line, and the page's own marks (a logo board) or first screenshot.
 * `"preview": { "title", "text", "images": [...] }` in the spec overrides any of it. build.cjs writes thumb.png and
 * names it in the page's head (<link rel="artifact-thumbnail">); check.cjs draws it as small as a text shows it.
 */
const fs = require('fs');
const path = require('path');

const TYPES = { '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const plain = (s) => String(s ?? '').replace(/\*\*/g, '');

/** What goes on the card: the spec's own choice, else the recommended marks first, else the first figure. */
function pick(spec) {
  const own = spec.preview || {};
  const marks = spec.sections.filter((s) => s.type === 'logos').flatMap((s) => s.items);
  const ordered = [...marks.filter((m) => m.recommended), ...marks.filter((m) => !m.recommended)].map((m) => m.markDark);
  const figure = spec.sections.flatMap((s) => (s.type === 'figures' ? s.items : s.figures || []))[0];
  const images = own.images || (ordered.length ? ordered.slice(0, 4) : figure ? [figure.src] : []);
  return { title: plain(own.title || spec.title), text: plain(own.text ?? ''), images, marks: images.every((f) => /\.svg$/i.test(f)) };
}

async function drawPreview(browser, spec, dir, out) {
  const { title, text, images, marks } = pick(spec);
  const uri = (f) => {
    const p = path.join(dir, f);
    if (!fs.existsSync(p)) throw new Error(`Missing file for the link preview: ${f}`);
    return `data:${TYPES[path.extname(f).toLowerCase()]};base64,${fs.readFileSync(p).toString('base64')}`;
  };
  const LOGO = '<path fill="#f0d9b5" d="M0 0h10v10H0z"/><path fill="#b58863" d="M10 0h10v10H10zM0 10h10v10H0z"/><path fill="#74b95a" d="M10 10H20L10 20z"/>';
  // Marks sit in a row under the title; a screenshot fills the right side, bleeding off the edge; a page with
  // neither gets Tabiya's own mark, large.
  const art = !images.length ? `<svg class="big" viewBox="0 0 20 20">${LOGO}</svg>`
    : marks ? `<div class="marks">${images.map((f) => `<img src="${uri(f)}">`).join('')}</div>`
    : `<div class="shot"><img src="${uri(images[0])}"></div>`;
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  await page.setContent(`<!DOCTYPE html><html><head><style>
    *{box-sizing:border-box}body{margin:0;width:1200px;height:630px;overflow:hidden;background:#121110;color:#edeae5;font-family:Inter,system-ui,"Segoe UI",sans-serif;position:relative}
    .words{position:absolute;left:64px;top:56px;width:${!images.length ? 640 : marks ? 1072 : 500}px}
    .brand{display:flex;align-items:center;gap:14px;font-size:30px;font-weight:750;margin-bottom:30px}
    h1{margin:0;font-size:${title.length > 48 ? 54 : 66}px;line-height:1.08;letter-spacing:-.02em;font-weight:750;text-wrap:balance}
    p{margin:18px 0 0;font-size:30px;line-height:1.35;color:#a49f99}
    .marks{position:absolute;left:64px;bottom:56px;display:flex;gap:50px}.marks img{width:230px;height:230px}
    .big{position:absolute;right:72px;top:135px;width:360px;height:360px}
    .shot{position:absolute;left:620px;top:56px;right:0;bottom:0;border-radius:18px 0 0 0;overflow:hidden;border:2px solid #32302e;border-width:2px 0 0 2px}
    .shot img{display:block;height:100%;width:100%;object-fit:cover;object-position:left top}
    </style></head><body>${art}<div class="words"><div class="brand"><svg width="34" height="34" viewBox="0 0 20 20">${LOGO}</svg>Tabiya</div><h1>${esc(title)}</h1>${text ? `<p>${esc(text)}</p>` : ''}</div></body></html>`);
  await page.evaluate(() => Promise.all([...document.images].map((i) => i.decode().catch(() => {}))));
  await page.screenshot({ path: out });
  // The words must not run into the picture: say so rather than ship a card that overlaps.
  const clash = await page.evaluate(() => {
    const w = document.querySelector('.words').getBoundingClientRect();
    const m = document.querySelector('.marks')?.getBoundingClientRect();
    return w.bottom > 630 - 24 || (!!m && w.bottom > m.top - 12);
  });
  await page.close();
  return clash ? 'The link preview\'s words are too long for the card: give the spec a shorter "preview" title or text.' : '';
}

/** The card as a text message shows it (about 300 px wide, the title under the picture), to judge it at that size. */
async function drawInAText(browser, dir, title, out) {
  const page = await browser.newPage({ viewport: { width: 390, height: 300 }, deviceScaleFactor: 2 });
  const src = `data:image/png;base64,${fs.readFileSync(path.join(dir, 'thumb.png')).toString('base64')}`;
  await page.setContent(`<!DOCTYPE html><html><body style="margin:0;background:#fff;padding:20px;font-family:system-ui"><div style="margin-left:auto;width:290px;border-radius:18px;overflow:hidden;background:#e9e9eb"><img src="${src}" style="display:block;width:290px"><div style="padding:9px 13px 11px"><div style="font-size:14px;font-weight:600;color:#111">${esc(title)}</div><div style="font-size:12px;color:#77777c">claude.ai</div></div></div></body></html>`);
  await page.waitForTimeout(150);
  await page.screenshot({ path: out });
  await page.close();
}

module.exports = { drawPreview, drawInAText };
