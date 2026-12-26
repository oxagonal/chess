/**
 * Runs Maia's net off the page (services/maia): gets the net (from this device, or downloaded once and kept), then
 * answers one position at a time, about 20 ms each. The net runs in maia.wasm, 21 KB built from
 * scripts/maia/maia.c for this net alone, and in about 8 MB of memory: a general runtime is a 15 MB download.
 */
import wasmUrl from './maia.wasm?url';

/** What the worker is asked. `at`: where the legal moves' scores are (lib/maia maiaIndex). */
export type MaiaAsk = { type: 'load'; url: string; cache: string; bytes: number } | { type: 'moves'; id: number; boards: Uint8Array; self: number; other: number; at: Uint16Array };
export type MaiaSay =
  | { type: 'loading'; loaded: number }
  | { type: 'ready'; kept: boolean }
  | { type: 'failed'; why: 'network' | 'browser' | 'other' }
  | { type: 'scores'; id: number; scores: Float32Array };

interface Net {
  memory: WebAssembly.Memory;
  net_ptr(): number;
  net_bytes(): number;
  boards_ptr(): number;
  logits_ptr(): number;
  net_run(self: number, other: number): void;
}

const say = (m: MaiaSay, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);
let net: Net | undefined;

/** The browser's store for the net, or nothing where it has none (a private window): then it's downloaded each time. */
async function store(name: string): Promise<Cache | undefined> {
  try {
    return await caches.open(name);
  } catch {
    return undefined;
  }
}

/** The net's file: kept on this device, else downloaded (saying how far it is) and kept. */
async function netFile(url: string, cacheName: string, bytes: number): Promise<{ file: Uint8Array; kept: boolean }> {
  const cache = await store(cacheName);
  const hit = await cache?.match(url);
  if (hit) {
    const file = new Uint8Array(await hit.arrayBuffer());
    if (file.length === bytes) return { file, kept: true };
  }
  // (Past the browser's own cache when it's kept in ours: one copy on the device, not two.)
  const res = await fetch(url, { cache: cache ? 'no-store' : 'default' });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
  const file = new Uint8Array(bytes);
  const reader = res.body.getReader();
  let loaded = 0;
  let said = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    // (A page in its place, from a server that answers everything with the app: not the net.)
    if (loaded + value.length > bytes) throw new Error('not the net');
    file.set(value, loaded);
    loaded += value.length;
    if (loaded - said >= bytes / 50) say({ type: 'loading', loaded: (said = loaded) });
  }
  if (loaded !== bytes) throw new Error('the download was cut short');
  // (An older net's file goes; one that can't be kept, the device being full, is used all the same.)
  const kept = await (async () => {
    if (!cache) return false;
    for (const old of await cache.keys()) await cache.delete(old);
    await cache.put(url, new Response(file, { headers: { 'content-type': 'application/octet-stream' } }));
    return true;
  })().catch(() => false);
  return { file, kept };
}

async function load(ask: Extract<MaiaAsk, { type: 'load' }>) {
  let made: Net;
  try {
    const wasm = await fetch(wasmUrl);
    if (!wasm.ok) return say({ type: 'failed', why: 'network' });
    const bytes = await wasm.arrayBuffer();
    // (Browsers without WebAssembly SIMD, Safari before 16.4, can't run it: nor Stockfish.)
    if (!WebAssembly.validate(bytes)) return say({ type: 'failed', why: 'browser' });
    made = (await WebAssembly.instantiate(bytes)).instance.exports as unknown as Net;
  } catch {
    return say({ type: 'failed', why: 'network' });
  }
  if (made.net_bytes() !== ask.bytes) return say({ type: 'failed', why: 'other' });
  try {
    const { file, kept } = await netFile(ask.url, ask.cache, ask.bytes);
    new Uint8Array(made.memory.buffer).set(file, made.net_ptr());
    net = made;
    say({ type: 'ready', kept });
  } catch {
    say({ type: 'failed', why: 'network' });
  }
}

self.onmessage = (e: MessageEvent<MaiaAsk>) => {
  const ask = e.data;
  if (ask.type === 'load') return void load(ask);
  if (!net) return;
  new Uint8Array(net.memory.buffer).set(ask.boards, net.boards_ptr());
  net.net_run(ask.self, ask.other);
  const all = new Float32Array(net.memory.buffer, net.logits_ptr());
  const scores = Float32Array.from(ask.at, (i) => all[i]);
  say({ type: 'scores', id: ask.id, scores }, [scores.buffer]);
};
