/**
 * Who may use Tabiya's shared YouTube key (/api/yt/…): anyone signed in with Lichess. The app sends its
 * Lichess token as `Authorization: Bearer …`; Lichess's /api/account says whose it is. The answer is
 * remembered for about a day by the token's SHA-256 (in this Worker's memory and in the budget's
 * Durable Object, src/worker/ytBudget.ts), so Lichess is asked about once a day per sign-in. The token
 * itself is never stored or logged.
 *
 * On its own on purpose: when Tabiya has accounts of its own, `allowed` checks the session instead.
 */
import { VERDICT_MS } from './ytBudget';

export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

/** The parts of a Durable Object namespace used here. */
export interface DurableObjectStub {
  fetch(request: Request): Promise<Response>;
}
export interface DurableObjectNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): DurableObjectStub;
}

export interface AuthEnv {
  /** The shared key's budget, which also remembers sign-ins (src/worker/ytBudget.ts). */
  YT_BUDGET?: DurableObjectNamespace;
}

export type Verdict = { ok: true; user: string } | { ok: false; status: 401 | 503; reason: string; message: string };

const LICHESS_ACCOUNT = 'https://lichess.org/api/account';
/** A token Lichess refused is not asked about again for this long. */
const REFUSED_MS = 10 * 60_000;
const MEMORY_MAX = 500;
/** At most this many new sign-ins are checked with Lichess a minute (by this instance): made-up tokens can't flood it. */
const CHECKS_PER_MINUTE = 30;
const checks: number[] = [];

/** Sign-ins this Worker instance has seen: SHA-256 of the token → the user (or null: refused) and until when. */
const memory = new Map<string, { user: string | null; until: number }>();

/** The budget's Durable Object (one for the site). */
export function budgetStub(env: AuthEnv): DurableObjectStub | undefined {
  return env.YT_BUDGET?.get(env.YT_BUDGET.idFromName('shared'));
}

async function sha256(text: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  let s = '';
  for (const b of d) s += b.toString(16).padStart(2, '0');
  return s;
}

function remember(hash: string, user: string | null, until: number) {
  if (memory.size >= MEMORY_MAX) memory.delete(memory.keys().next().value!);
  memory.set(hash, { user, until });
}

/** For tests: forget what this instance remembers. */
export function forgetSignIns() {
  memory.clear();
  checks.length = 0;
}

const refuse = (status: 401 | 503, reason: string, message: string): Verdict => ({ ok: false, status, reason, message });

/** Whether this request may use the shared key, and whose it is (the Lichess user id). */
export async function allowed(request: Request, env: AuthEnv, deps: { fetch?: Fetcher; now?: number } = {}): Promise<Verdict> {
  const fetcher = deps.fetch ?? ((u, i) => fetch(u, i));
  const now = deps.now ?? Date.now();
  const m = /^Bearer ([A-Za-z0-9_-]{8,200})$/.exec(request.headers.get('authorization') ?? '');
  if (!m) return refuse(401, 'signInRequired', 'Sign in with Lichess to use Tabiya’s shared YouTube key.');
  const token = m[1];
  const hash = await sha256(token);

  const seen = memory.get(hash);
  if (seen && seen.until > now) {
    return seen.user ? { ok: true, user: seen.user } : refuse(401, 'signInExpired', 'Your Lichess sign-in has expired. Connect Lichess again.');
  }
  const stub = budgetStub(env);
  if (stub) {
    const r = await stub.fetch(new Request(`https://yt-budget/verdict?h=${hash}`)).catch(() => undefined);
    if (r?.ok) {
      const { user } = (await r.json()) as { user: string };
      remember(hash, user, now + VERDICT_MS);
      return { ok: true, user };
    }
  }

  while (checks.length && now - checks[0] > 60_000) checks.shift();
  if (checks.length >= CHECKS_PER_MINUTE) return refuse(503, 'lichessBusy', 'Too many sign-ins to check just now. Try again in a minute.');
  checks.push(now);
  let res: Response;
  try {
    res = await fetcher(LICHESS_ACCOUNT, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } });
  } catch {
    return refuse(503, 'lichessDown', 'Couldn’t reach Lichess to check your sign-in. Try again in a minute.');
  }
  if (res.status === 401 || res.status === 403) {
    remember(hash, null, now + REFUSED_MS);
    return refuse(401, 'signInExpired', 'Your Lichess sign-in has expired. Connect Lichess again.');
  }
  if (!res.ok) return refuse(503, 'lichessDown', `Couldn’t check your Lichess sign-in (Lichess answered ${res.status}). Try again in a minute.`);
  const acct = (await res.json().catch(() => ({}))) as { id?: unknown; disabled?: boolean; tosViolation?: boolean };
  if (typeof acct.id !== 'string' || !acct.id || acct.disabled || acct.tosViolation) {
    remember(hash, null, now + REFUSED_MS);
    return refuse(401, 'signInRefused', 'This Lichess account can’t use Tabiya’s shared YouTube key. Your own key still works.');
  }
  const user = acct.id.toLowerCase();
  remember(hash, user, now + VERDICT_MS);
  if (stub) {
    await stub
      .fetch(new Request(`https://yt-budget/verdict?h=${hash}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user }) }))
      .catch(() => undefined);
  }
  return { ok: true, user };
}
