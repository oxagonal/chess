// Deploys our Lichess explorer (gamesdb/lichess-dist/host-<n>, built by gamesdb/lichess.ts) to its sites, one
// Cloudflare Worker with static assets each, named after the site (https://<name>.<account>.workers.dev).
// The first site, whose manifest the app reads, goes last: the new month shows once every file is up.
// Needs `npx wrangler login` once, or CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID (the monthly GitHub run).
//
//   node gamesdb/deploy-lichess.mjs [--dry-run] [dist folder]
//
// Each site gets a config of its own, written next to its folder: without one, wrangler would use the
// nearest wrangler.jsonc above the current folder (the app's, with its Worker script, or the OTB site's).
//
// Wrangler is the one in package.json (an exact version, in the lockfile, installed by `npm ci`), never one
// fetched at deploy time: the monthly run hands it a Cloudflare token that can change every Worker.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const dist = resolve(args.find((a) => !a.startsWith('--')) ?? join(here, 'lichess-dist'));
const { hosts } = JSON.parse(readFileSync(join(here, 'lichess-sites.json'), 'utf8'));
let wrangler;
try {
  const pkg = createRequire(import.meta.url).resolve('wrangler/package.json');
  wrangler = join(dirname(pkg), JSON.parse(readFileSync(pkg, 'utf8')).bin.wrangler);
} catch {
  throw new Error('Wrangler is not installed: run `npm ci` first (it is in package.json).');
}
const order = hosts.map((h, i) => i).slice(1).concat(0);
for (const i of order) {
  const dir = join(dist, `host-${i}`);
  if (!existsSync(join(dir, 'manifest.json'))) throw new Error(`${dir} has no manifest.json: run the export first (gamesdb/LICHESS.md)`);
  const name = new URL(hosts[i]).hostname.split('.')[0];
  const config = join(dist, `wrangler-host-${i}.json`);
  writeFileSync(config, JSON.stringify({ name, compatibility_date: '2026-11-01', workers_dev: true, assets: { directory: `./host-${i}` } }, null, 2));
  console.log(`${dryRun ? 'Checking' : 'Deploying'} ${dir} to ${hosts[i]}…`);
  const r = spawnSync(process.execPath, [wrangler, 'deploy', '-c', config, ...(dryRun ? ['--dry-run'] : [])], { stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
}
console.log('Done.');
