#!/usr/bin/env node
/*
 * Build a comparison page (a review page for the owner: logo boards, before/after figures, choices with a
 * recommendation, tables, research notes with sources) from a small JSON spec. How to use it is in SKILL.md.
 *
 *   node .claude/skills/comparison-page/build.cjs <spec.json>     → writes index.html and thumb.png next to the spec
 *
 * All text is escaped; **bold** is the only markup. Image and SVG paths are relative to the spec's folder, which
 * becomes the artifact's folder.
 */
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { drawPreview } = require('./preview.cjs');

const specFile = process.argv[2];
if (!specFile) { console.error('Usage: build.cjs <spec.json>'); process.exit(1); }
const dir = path.dirname(path.resolve(specFile));
const spec = JSON.parse(fs.readFileSync(specFile, 'utf8'));

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
/** Escaped text with **bold**. */
const txt = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
const attr = esc;
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'section';
const need = (f) => {
  if (!f) return;
  if (!fs.existsSync(path.join(dir, f))) throw new Error(`Missing file next to the spec: ${f}`);
};
const src = (list) => (list && list.length ? `<p class="src">${list.map(([l, u]) => `<a href="${attr(u)}">${esc(l)}</a>`).join(' · ')}</p>` : '');

function rules(s) {
  return `<div class="rules">${s.items.map((r) => `<div class="rule"><b>${txt(r.title)}</b>${r.text ? `<p>${txt(r.text)}</p>` : ''}${r.so ? `<p class="so">${txt(r.so)}</p>` : ''}${src(r.sources)}</div>`).join('')}</div>`;
}

/** A logo card: the lockup in the dark and light top bars, browser tabs, and the mark at 64/32/16 on dark and light, plus blurred (the squint test). */
function logos(s) {
  const nav = '<span class="on">Home</span><span>Study</span><span>Tactics</span><span>Games</span>';
  const tile = (mark, m16, mode) => `<div class="tile ${mode}">${[64, 32, 16].map((n) => `<figure><img src="${attr(n === 16 && m16 ? m16 : mark)}" width="${n}" height="${n}" alt=""><span>${n}</span></figure>`).join('')}<figure><img class="blur" src="${attr(mark)}" width="64" height="64" alt=""><span>squint</span></figure></div>`;
  return `<div class="grid">${s.items.map((i) => {
    [i.lockupDark, i.lockupLight, i.markDark, i.markLight, i.mark16Dark, i.mark16Light].forEach(need);
    const markL = i.markLight || i.markDark, m16D = i.mark16Dark || i.markDark, m16L = i.mark16Light || i.mark16Dark || markL;
    return `<article class="card${i.recommended ? ' pick' : ''}"><div class="top"><b>${txt(i.name)}</b><span class="tag">${txt(i.tag || '')}</span></div>
${i.idea ? `<p>${txt(i.idea)}</p>` : ''}
<div class="bar d"><img src="${attr(i.lockupDark)}" alt="${attr(i.name)} logo">${nav}</div>
${i.lockupLight ? `<div class="bar l"><img src="${attr(i.lockupLight)}" alt="">${nav}</div>` : ''}
<div class="tabs"><div class="tab d"><img src="${attr(m16D)}" width="16" height="16" alt="">Tabiya · Today</div><div class="tab l"><img src="${attr(m16L)}" width="16" height="16" alt="">Tabiya · Today</div></div>
<div class="sizes">${tile(i.markDark, i.mark16Dark, 'd')}${tile(markL, m16L, 'l')}</div>
${i.watch ? `<p class="watch">Watch out: ${txt(i.watch)}</p>` : ''}</article>`;
  }).join('')}</div>`;
}

function figures(s) {
  const all = s.items.map((f) => {
    need(f.src);
    const size = f.width ? ` width="${f.width}" height="${f.height}"` : '';
    const cls = `fig${f.narrow ? ' narrow' : ''}${f.phone ? ' phone' : ''}`;
    // (A video: `src` is its still, `video` the file; it plays on a press, with sound.)
    const pic = f.video
      ? `<video src="${attr((need(f.video), f.video))}" poster="${attr(f.src)}"${size} controls playsinline preload="metadata" aria-label="${attr(f.alt || f.caption || '')}"></video>`
      : `<img src="${attr(f.src)}"${size} alt="${attr(f.alt || f.caption || '')}" loading="lazy">`;
    return `<figure class="${cls}">${pic}${f.caption ? `<figcaption>${txt(f.caption)}</figcaption>` : ''}</figure>`;
  }).join('');
  return s.side ? `<div class="side">${all}</div>` : all;
}

function choices(s) {
  return `${s.intro ? `<p>${txt(s.intro)}</p>` : ''}<div class="choices">${s.items.map((c) => `<div class="choice${c.recommended ? ' rec' : ''}"><b>${txt(c.name)}</b>${c.text ? `<p>${txt(c.text)}</p>` : ''}${c.consequence ? `<p class="k">${txt(c.consequence)}</p>` : ''}</div>`).join('')}</div>`
    + (s.figures ? figures({ items: s.figures, side: s.side }) : '')
    + (s.recommendation ? `<div class="rec-line"><b>Recommendation:</b> ${txt(s.recommendation)}</div>` : '');
}

function table(s) {
  return `<div class="scrollx"><table><thead><tr>${s.columns.map((c) => `<th>${txt(c)}</th>`).join('')}</tr></thead><tbody>${s.rows.map((r) => `<tr>${r.map((c, k) => `<td${k && /^[\d.,:/ ×%+−-]+$/.test(String(c)) ? ' class="n"' : ''}>${txt(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}

function text(s) {
  return (s.paragraphs || []).map((p) => `<p>${txt(p)}</p>`).join('') + (s.bullets ? `<ul>${s.bullets.map((b) => `<li>${txt(b)}</li>`).join('')}</ul>` : '');
}

function ask(s) {
  return s.items.map((q, k) => `<div class="ask"><b>${k + 1}.</b> ${txt(q)}</div>`).join('');
}

const KINDS = { rules, logos, figures, choices, table, text, ask };
const sections = spec.sections.map((s) => {
  if (!KINDS[s.type]) throw new Error(`Unknown section type "${s.type}". Known: ${Object.keys(KINDS).join(', ')}`);
  const id = s.id || slug(s.heading || s.type);
  return { id, heading: s.heading, html: `<section id="${attr(id)}">${s.heading ? `<h2>${txt(s.heading)}${s.decided ? ' <span class="done">decided</span>' : ''}</h2>` : ''}${s.note ? `<p class="note">${txt(s.note)}</p>` : ''}${KINDS[s.type](s)}</section>` };
});
const nav = sections.filter((s) => s.heading).length > 3 ? `<nav class="${spec.wrapLinks ? 'wrap-links' : 'scroll'}">${sections.filter((s) => s.heading).map((s) => `<a href="#${attr(s.id)}">${esc(s.heading)}</a>`).join('')}</nav>` : '';
if (!spec.title || !spec.search) throw new Error('The spec needs "title" and "search" (the claude:search text: 2 to 4 plain sentences on what the page is).');

const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${esc(spec.title)}</title>
<meta name="claude:search" content="${attr(spec.search)}">
<link rel="artifact-thumbnail" href="thumb.png">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<style>
:root{color-scheme:light dark;--bg:light-dark(#f6f5f2,#0f0f0f);--ink:light-dark(#18171b,#ecebe8);--muted:light-dark(#56555b,#a9a8a4);--line:light-dark(#dcdad5,#2a2a2a);--card:light-dark(#fff,#181818);--link:light-dark(#2f6db0,#7fb1ea);--green:light-dark(#3f8a2e,#74b95a)}
:root[data-theme=light]{color-scheme:light}:root[data-theme=dark]{color-scheme:dark}
*{box-sizing:border-box;min-width:0}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif;overflow-x:clip}
a{color:var(--link)}
.wrap{max-width:1160px;margin:0 auto;padding:0 max(16px,env(safe-area-inset-right)) max(48px,env(safe-area-inset-bottom)) max(16px,env(safe-area-inset-left))}
header{padding-top:max(28px,env(safe-area-inset-top))}
h1{font-size:clamp(32px,5vw,46px);line-height:1.05;margin:0 0 14px;letter-spacing:-.01em}
h2{font-size:clamp(23px,3.2vw,29px);line-height:1.15;margin:42px 0 10px;letter-spacing:-.01em}
p{max-width:74ch;margin:0 0 12px}
.note{color:var(--muted);font-size:15px}
.small{font-size:14px;color:var(--muted)}
.wrap-links{display:flex;flex-wrap:wrap;gap:8px;padding:10px 0 14px;border-bottom:1px solid var(--line)}
.scroll{overflow-x:auto;display:flex;gap:8px;padding:10px 0;position:sticky;top:0;background:var(--bg);z-index:2;border-bottom:1px solid var(--line)}
.scroll a,.wrap-links a{flex:none;font-size:14px;text-decoration:none;padding:6px 10px;border:1px solid var(--line);border-radius:8px;color:var(--ink)}
@media(max-width:900px){.scroll{position:static}}
.rules{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px}
.rule,.card,.choice{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px}
.rule > b{display:block;font-size:17px;margin-bottom:4px}
.rule p{font-size:15px;line-height:1.45;margin:0 0 6px}
.rule .so,.watch{font-size:14px;color:var(--muted)}
.src{font-size:13px;color:var(--muted);margin:4px 0 0}
.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
.card{display:flex;flex-direction:column;gap:10px}
.card.pick,.choice.rec{border:2px solid var(--green)}
.card p{margin:0;font-size:15px;line-height:1.45}
.top{display:flex;justify-content:space-between;align-items:baseline;gap:10px;flex-wrap:wrap}
.top > b{font-size:19px}.tag{font-size:13px;color:var(--muted)}
.bar{display:flex;align-items:center;gap:18px;border-radius:8px;padding:10px 14px;overflow:hidden}
.bar.d{background:#121110}.bar.l{background:#fff;border:1px solid #e2ded6}
.bar img{height:28px;width:auto;flex:none}
.bar span{font:500 14px/1 Inter,system-ui,sans-serif;white-space:nowrap}
.bar.d span{color:#a39e97}.bar.l span{color:#6a655e}
.bar span.on{color:#fff;background:#5fa346;padding:6px 10px;border-radius:8px}
.tabs{display:flex;gap:6px;flex-wrap:wrap}
.tab{display:flex;align-items:center;gap:7px;font:13px/1 system-ui,sans-serif;border-radius:8px 8px 0 0;padding:7px 10px}
.tab.d{background:#2b2a28;color:#e8e6e1}.tab.l{background:#e9e7e2;color:#222}
.sizes{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.tile{border-radius:8px;padding:12px;display:flex;align-items:flex-end;justify-content:center;gap:14px}
.tile.d{background:#121110;color:#a39e97}.tile.l{background:#fff;color:#55545a;border:1px solid #e2ded6}
.tile figure{margin:0;display:flex;flex-direction:column;align-items:center;gap:4px;font-size:11px}
.blur{filter:blur(3px)}
.choices{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:10px;margin:12px 0}
.choice > b{display:block;font-size:16px;margin-bottom:2px}
.choice p{font-size:15px;margin:0}
.choice .k{font-size:13px;color:var(--muted);margin-top:6px}
.rec-line,.ask{background:var(--card);border-left:4px solid var(--green);border-radius:8px;padding:10px 14px;margin:12px 0;max-width:84ch}
table{border-collapse:collapse;width:100%;font-size:15px;margin:8px 0 14px}
th,td{text-align:left;padding:7px 10px;border-bottom:1px solid var(--line);vertical-align:top}
th{font-size:13px;color:var(--muted);font-weight:600}
td.n{font-variant-numeric:tabular-nums;white-space:nowrap}
.scrollx{overflow-x:auto}
ul{max-width:74ch;padding-left:20px}
.fig{margin:14px 0 18px}
.fig.narrow{max-width:620px}
.fig.phone{max-width:320px}
.side{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr));gap:0 16px;align-items:start}
/* (Four go two by two, not three and one.) */
.side:has(> :nth-child(4):last-child){grid-template-columns:repeat(auto-fit,minmax(min(100%,440px),1fr))}
.fig img,.fig video{display:block;width:100%;height:auto;border-radius:10px;border:1px solid var(--line);background:#111}
figcaption{font-size:14px;color:var(--muted);margin-top:6px;max-width:84ch}
.done{display:inline-block;font-size:13px;font-weight:600;color:var(--green);border:1px solid var(--green);border-radius:99px;padding:1px 9px;margin-left:6px;vertical-align:middle}
@media(max-width:820px){.grid{grid-template-columns:minmax(0,1fr)}}
@media(max-width:420px){.bar span:nth-of-type(n+3){display:none}.tile{gap:8px;padding:10px 4px}}
</style>
</head>
<body>
<div class="wrap">
<header>
  <h1>${txt(spec.title)}</h1>
  ${spec.lede ? `<p>${txt(spec.lede)}</p>` : ''}
  ${spec.note ? `<p class="small">${txt(spec.note)}</p>` : ''}
</header>
${nav}
${sections.map((s) => s.html).join('\n')}
${spec.sources ? `<section id="sources"><h2>Sources</h2><ul class="small">${spec.sources.map(([l, u]) => `<li><a href="${attr(u)}">${esc(l)}</a></li>`).join('')}</ul></section>` : ''}
</div>
</body>
</html>
`;
fs.writeFileSync(path.join(dir, 'index.html'), html);
(async () => {
  const b = await chromium.launch();
  const warning = await drawPreview(b, spec, dir, path.join(dir, 'thumb.png'));
  await b.close();
  console.log(`Wrote ${path.join(dir, 'index.html')} and its link preview, thumb.png`);
  if (warning) { console.log(warning); process.exit(2); }
})().catch((e) => { console.error(e.message); process.exit(1); });
