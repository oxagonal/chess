/**
 * Stand-ins for the network data local testing can't reach (the strong-games sites, Lichess's explorer,
 * tablebase and puzzles, imports for a made-up account: src/dev/answers.ts), for the dev server and the phone
 * check. vite.config.ts's devStandIns plugin adds this script to the dev server's page only: a build never has
 * it, nor anything it imports.
 *
 * Off until switched on, in this browser: open the app with ?fake (it sticks; ?fake=0 turns it off), or set
 * localStorage 'tabiya:fake-network' to '1' before the app loads (the phone check does). ?seed also fills
 * the browser's database with the sample profile (src/dev/seed.ts), and turns the stand-ins on.
 */
import { FAKED_HOSTS } from './hosts';
import { fakePlayerApi } from './player';

const KEY = 'tabiya:fake-network';
const params = new URLSearchParams(location.search);
if (params.has('fake') || params.has('seed')) {
  if (params.get('fake') === '0') localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, '1');
}

if (localStorage.getItem(KEY) === '1') {
  const real = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    if (FAKED_HOSTS.has(url.hostname)) {
      const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
      // (A moment's wait, like the network: the pages' "Looking…" states show.)
      await new Promise((r) => setTimeout(r, 30));
      if (signal?.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
      const { answer } = await import('./answers');
      const res = await answer(url, { method: init?.method ?? (input instanceof Request ? input.method : 'GET'), body: init?.body });
      if (res) return res;
    }
    return real(input, init);
  };
  // YouTube's player too (src/dev/player.ts): Watch and solve asks for window.YT before it loads YouTube's.
  fakePlayerApi();
  console.info('[dev] Stand-ins on for', [...FAKED_HOSTS].join(', '), '(src/dev/answers.ts). ?fake=0 turns them off.');
}

if (params.has('seed')) {
  // (The address without ?seed, so a reload doesn't seed again.)
  history.replaceState(null, '', location.pathname + location.hash);
  void import('./seed').then(async ({ seedSample }) => console.info('[dev] Seeded the sample profile:', await seedSample()));
}
