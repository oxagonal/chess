/**
 * An in-memory Tabiya server for tests: the Worker's routing and one Account per name, on SQLite in memory. It answers
 * the page's own `/api/account/…`; `other` answers any other address (a program on this computer).
 */
import { vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { Account, handleAccount, ACCOUNT_PATH, type AccountStorage, type Verifier } from '../../worker/account';

/** A Durable Object's SQLite storage, in memory; counts rows written (the free plan's limit). */
export function sqliteStorage() {
  let sqlite = new DatabaseSync(':memory:');
  const counts = { written: 0 };
  const storage: AccountStorage & { counts: typeof counts; dump(): string } = {
    counts,
    sql: {
      exec(query: string, ...bindings: unknown[]) {
        const st = sqlite.prepare(query);
        const args = bindings as (string | number | null)[];
        if (/^\s*(INSERT|UPDATE|DELETE)/i.test(query)) {
          counts.written += Number(st.run(...args).changes);
          return { toArray: () => [] };
        }
        const rows = st.all(...args).map((r) => ({ ...r }));
        return { toArray: () => rows };
      },
    },
    transactionSync<T>(fn: () => T): T {
      sqlite.exec('BEGIN');
      try {
        const r = fn();
        sqlite.exec('COMMIT');
        return r;
      } catch (e) {
        sqlite.exec('ROLLBACK');
        throw e;
      }
    },
    async deleteAll() {
      sqlite.close();
      sqlite = new DatabaseSync(':memory:');
    },
    /** Everything stored, as text (to look for what must never be kept). */
    dump() {
      const tables = sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[];
      return tables.map(({ name }) => JSON.stringify(sqlite.prepare(`SELECT * FROM ${name}`).all())).join('\n');
    },
  };
  return storage;
}

/** Made-up Lichess accounts (the verifier stands in for lichess.org). */
export const TOKENS: Record<string, { id: string; username: string }> = {
  'lip_sampletokenone': { id: 'sample_player', username: 'Sample_Player' },
  'lip_sampletokentwo': { id: 'other_sample', username: 'Other_Sample' },
};

export function fakeServer(other?: (url: string, init: RequestInit) => Promise<Response>) {
  const objects = new Map<string, { account: Account; storage: ReturnType<typeof sqliteStorage> }>();
  const calls: string[] = [];
  const verified: string[] = [];
  const verify: Verifier = async (token) => {
    verified.push(token);
    return TOKENS[token] ?? null;
  };
  const ns = {
    idFromName: (name: string) => name,
    get(id: unknown) {
      const name = id as string;
      let o = objects.get(name);
      if (!o) {
        const storage = sqliteStorage();
        o = { account: new Account({ storage }, undefined, () => Date.now()), storage };
        objects.set(name, o);
      }
      const account = o.account;
      return { fetch: (r: Request) => account.fetch(r) };
    },
  };
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const req = new Request(new URL(url, 'https://tabiya.test'), init);
    const m = ACCOUNT_PATH.exec(new URL(req.url).pathname);
    if (!m) return other?.(url, init) ?? new Response('not found', { status: 404 });
    calls.push(m[1]);
    return handleAccount(req, m[1], ns, verify);
  });
  return { objects, calls, verified, ns, storage: (name: string) => objects.get(name)!.storage };
}
