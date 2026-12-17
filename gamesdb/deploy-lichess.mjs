// Deploys our Lichess explorer (gamesdb/lichess-dist/host-<n>, built by gamesdb/lichess.ts) to its sites, one
// Cloudflare Worker with static assets each, named after the site (https://<name>.<account>.workers.dev).
// The first site, whose manifest the app reads, goes last: the new month shows once every file is up.
// Needs `npx wrangler login` once, or CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID (the monthly GitHub run).
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dist = process.argv[2] ?? join(here, 'lichess-dist');
const { hosts } = JSON.parse(readFileSync(join(here, 'lichess-sites.json'), 'utf8'));
const order = hosts.map((h, i) => i).slice(1).concat(0);
for (const i of order) {
  const dir = join(dist, `host-${i}`);
  if (!existsSync(join(dir, 'manifest.json'))) throw new Error(`${dir} has no manifest.json: run the export first (gamesdb/LICHESS.md)`);
  const name = new URL(hosts[i]).hostname.split('.')[0];
  console.log(`Deploying ${dir} to ${hosts[i]}…`);
  const r = spawnSync('npx', ['--yes', 'wrangler@4', 'deploy', '--name', name, '--assets', dir, '--compatibility-date', '2026-11-01'], { stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
}
console.log('Done.');
