/**
 * The shared YouTube key's daily budget (/api/yt/…, src/worker/ytProxy.ts): one Durable Object for the
 * whole site that counts, per Lichess user and in total, the units of YouTube's daily quota each call
 * costs, and refuses a call that would go past the user's share or the site's. YouTube's quota resets at
 * midnight Pacific time, and so do these counts.
 *
 * It also remembers which Lichess user a sign-in belongs to (src/worker/ytAuth.ts), by the SHA-256 of
 * the token, for a day: the token itself is never stored.
 *
 * Kept small for the free plan (100,000 rows written a day): a call writes two rows (the user's count
 * and the total), and the most the shared quota allows is about 10,000 calls a day.
 */

/** A Google Cloud project's daily quota for the YouTube Data API. */
export const YOUTUBE_DAILY_QUOTA = 10_000;
/** What the site lets all users together spend a day (headroom under Google's 10,000). */
export const SHARED_DAILY = 9_500;
/** Each signed-in user's share a day (all their devices together)… */
export const USER_DAILY = 1_000;
/** …of which searches (100 units each) may take this much: three a day. */
export const USER_SEARCH = 300;

const DAY_MS = 86_400_000;
/** How long a sign-in's user is remembered before Lichess is asked again. */
export const VERDICT_MS = DAY_MS;

const pacific = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' });
/** The day where YouTube's quota resets (midnight Pacific time), as 2026-12-20. */
export function quotaDay(now: number): string {
  return pacific.format(now);
}

export interface Usage {
  day: string;
  units: number;
  search: number;
}

export type Refusal = 'userBudget' | 'searchBudget' | 'sharedBudget';

export interface Charge {
  ok: boolean;
  reason?: Refusal;
  /** The user's count and the site's after this call (unchanged when refused). */
  user: Usage;
  total: Usage;
}

/**
 * Whether a call of `units` fits today's budgets, and the counts after it. Yesterday's counts start
 * again from zero.
 */
export function charge(user: Usage | undefined, total: Usage | undefined, units: number, search: boolean, day: string): Charge {
  const u: Usage = user?.day === day ? user : { day, units: 0, search: 0 };
  const t: Usage = total?.day === day ? total : { day, units: 0, search: 0 };
  const refuse = (reason: Refusal): Charge => ({ ok: false, reason, user: u, total: t });
  if (search && u.search + units > USER_SEARCH) return refuse('searchBudget');
  if (u.units + units > USER_DAILY) return refuse('userBudget');
  if (t.units + units > SHARED_DAILY) return refuse('sharedBudget');
  const s = search ? units : 0;
  return { ok: true, user: { day, units: u.units + units, search: u.search + s }, total: { day, units: t.units + units, search: t.search + s } };
}

/** What a Durable Object's storage gives (the parts used here). */
export interface BudgetStorage {
  get<T>(key: string): Promise<T | undefined>;
  put(entries: Record<string, unknown>): Promise<void>;
  delete(keys: string[]): Promise<number>;
  list<T>(options: { prefix: string }): Promise<Map<string, T>>;
}

interface Verdict {
  user: string;
  at: number;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/**
 * The Durable Object. Requests (from the Worker only):
 * - POST /spend {user, units, search}: 200 {used, budget} or 429 {reason, used, budget}
 * - GET /usage?user=: today's {units, search}
 * - GET /verdict?h=: {user} for a sign-in seen in the last day, else 404; PUT /verdict?h= {user}
 */
export class YouTubeBudget {
  private readonly storage: BudgetStorage;
  private readonly now: () => number;
  constructor(state: { storage: BudgetStorage }, _env?: unknown, now?: () => number) {
    this.storage = state.storage;
    this.now = now ?? Date.now;
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const now = this.now();
    const day = quotaDay(now);
    switch (url.pathname) {
      case '/spend': {
        const b = (await req.json().catch(() => ({}))) as { user?: unknown; units?: unknown; search?: unknown };
        if (typeof b.user !== 'string' || !b.user || typeof b.units !== 'number' || !(b.units > 0)) return json({ error: 'bad request' }, 400);
        const [user, total] = await Promise.all([this.storage.get<Usage>(`u:${b.user}`), this.storage.get<Usage>('total')]);
        // A new day: sign-ins not seen for a day are forgotten.
        if (total && total.day !== day) await this.forgetOldVerdicts(now);
        const c = charge(user, total, b.units, b.search === true, day);
        if (!c.ok) return json({ reason: c.reason, used: c.user.units, budget: USER_DAILY }, 429);
        await this.storage.put({ [`u:${b.user}`]: c.user, total: c.total });
        return json({ used: c.user.units, budget: USER_DAILY });
      }
      case '/usage': {
        const u = await this.storage.get<Usage>(`u:${url.searchParams.get('user') ?? ''}`);
        return json(u?.day === day ? { units: u.units, search: u.search } : { units: 0, search: 0 });
      }
      case '/verdict': {
        const h = url.searchParams.get('h') ?? '';
        if (!/^[0-9a-f]{64}$/.test(h)) return json({ error: 'bad request' }, 400);
        if (req.method === 'PUT') {
          const b = (await req.json().catch(() => ({}))) as { user?: unknown };
          if (typeof b.user !== 'string' || !b.user) return json({ error: 'bad request' }, 400);
          await this.storage.put({ [`t:${h}`]: { user: b.user, at: now } satisfies Verdict });
          return new Response(null, { status: 204 });
        }
        const v = await this.storage.get<Verdict>(`t:${h}`);
        return v && now - v.at < VERDICT_MS ? json({ user: v.user }) : json({ error: 'unknown' }, 404);
      }
    }
    return json({ error: 'not found' }, 404);
  }

  private async forgetOldVerdicts(now: number) {
    const all = await this.storage.list<Verdict>({ prefix: 't:' });
    const old = [...all].filter(([, v]) => now - v.at >= VERDICT_MS).map(([k]) => k);
    // (A Durable Object deletes at most 128 keys at a time.)
    for (let i = 0; i < old.length; i += 128) await this.storage.delete(old.slice(i, i + 128));
  }
}
