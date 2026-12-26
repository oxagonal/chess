/*
 * The picture on the card a text or a post shows for the app's link: public/share.jpg, 1200×630, named in index.html's
 * og: tags. Redraw it when the look changes, from two phone screenshots of the real app (a dev server on 5450):
 *   node .claude/skills/show-on-real-app/harness.cjs --port 5450 --out <folder> --devices phone --screens home,builder
 *   node scripts/share-card.cjs <folder>
 * Texts show it about 300 px wide, so the words are few and large. Keep it under 300 KB: some apps drop bigger ones.
 */
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const dir = process.argv[2];
if (!dir) { console.error('Usage: node scripts/share-card.cjs <folder with phone-home.png and phone-builder.png>'); process.exit(2); }
const root = path.join(__dirname, '..');
const shot = (name) => `data:image/png;base64,${fs.readFileSync(path.join(dir, `${name}.png`)).toString('base64')}`;
const mark = fs.readFileSync(path.join(root, 'public/tabiya-mark.svg'), 'utf8');

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1, colorScheme: 'dark' }); // dark: the mark without its light-page edge
  await page.setContent(`<!DOCTYPE html><html><head><style>
    *{box-sizing:border-box}body{margin:0;width:1200px;height:630px;overflow:hidden;position:relative;background:#121110;color:#edeae5;font-family:Inter,system-ui,sans-serif}
    .words{position:absolute;left:64px;top:0;bottom:0;width:450px;display:flex;flex-direction:column;justify-content:center}
    .mark svg{display:block;width:112px;height:112px}
    h1{margin:30px 0 0;font-size:104px;line-height:1;letter-spacing:-.03em;font-weight:750}
    p{margin:24px 0 0;font-size:37px;line-height:1.3;color:#c9c4bd;text-wrap:balance}
    .phone{position:absolute;width:300px;height:660px;border-radius:34px;overflow:hidden;border:3px solid #3a3734;background:#121110;box-shadow:0 18px 50px rgb(0 0 0/.55)}
    .phone img{display:block;width:100%}
    .a{left:556px;top:118px}.b{left:874px;top:52px}
    </style></head><body><div class="words"><div class="mark">${mark}</div><h1>Tabiya</h1><p>Learn your chess openings and keep them</p></div>
    <div class="phone a"><img src="${shot('phone-builder')}"></div><div class="phone b"><img src="${shot('phone-home')}"></div></body></html>`);
  await page.evaluate(() => Promise.all([...document.images].map((i) => i.decode())));
  const out = path.join(root, 'public/share.jpg');
  await page.screenshot({ path: out, type: 'jpeg', quality: 88 });
  await browser.close();
  console.log(`${path.relative(root, out)}: ${Math.round(fs.statSync(out).size / 1024)} KB`);
})();
