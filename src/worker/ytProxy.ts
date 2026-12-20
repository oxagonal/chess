/**
 * /api/yt/… — Tabiya's shared YouTube Data API key, for signed-in users without a key of their own
 * (the video finder, src/services/youtube.ts). It forwards only the read-only calls the app makes,
 * with only the parameters it uses, to https://www.googleapis.com/youtube/v3 and adds the key from the
 * Worker secret YOUTUBE_API_KEY (never in the repository or the app). Each call's units are counted
 * against the user's share and the site's (src/worker/ytBudget.ts) before it goes out, as YouTube
 * counts failed calls too. Nothing YouTube answers is kept here: the answer goes straight back.
 *
 * - GET /api/yt/status: whether the shared key is set up, the budgets, and (signed in) today's use.
 * - GET /api/yt/{channels|playlistItems|videos|search}?…: the call, as the YouTube Data API v3 takes it.
 *
 * Refusals are JSON in YouTube's own error shape ({ error: { code, message, errors: [{ reason }] } }).
 */
import { allowed, budgetStub, type AuthEnv, type Fetcher } from './ytAuth';
import { USER_DAILY, USER_SEARCH } from './ytBudget';

export interface YouTubeEnv extends AuthEnv {
  /** The Google Cloud project's API key, restricted to the YouTube Data API v3 (a Worker secret). */
  YOUTUBE_API_KEY?: string;
}

const API = 'https://www.googleapis.com/youtube/v3';

type Check = (v: string) => boolean;
const is =
  (value: string): Check =>
  (v) => v === value;
const matches =
  (re: RegExp): Check =>
  (v) => re.test(v);
const upTo =
  (max: number): Check =>
  (v) => /^\d{1,2}$/.test(v) && Number(v) >= 1 && Number(v) <= max;

const CHANNEL_ID = /^UC[\w-]{22}$/;

interface Endpoint {
  /** Units of YouTube's daily quota a call costs. */
  units: number;
  search?: boolean;
  params: Record<string, Check>;
  required: string[];
  /** Exactly one of these. */
  oneOf?: string[];
}

/** The calls the app makes and the parameters it sends: nothing else gets through. */
export const ENDPOINTS: Record<string, Endpoint> = {
  channels: {
    units: 1,
    params: { part: is('snippet,contentDetails'), id: matches(CHANNEL_ID), forHandle: matches(/^@?[\p{L}\p{N}._·-]{3,100}$/u) },
    required: ['part'],
    oneOf: ['id', 'forHandle'],
  },
  playlistItems: {
    units: 1,
    params: { part: is('contentDetails'), playlistId: matches(/^[\w-]{12,64}$/), maxResults: upTo(50), pageToken: matches(/^[\w-]{1,200}$/) },
    required: ['part', 'playlistId'],
  },
  videos: {
    units: 1,
    params: { part: is('snippet,contentDetails,liveStreamingDetails'), id: matches(/^[\w-]{11}(,[\w-]{11}){0,49}$/), maxResults: upTo(50) },
    required: ['part', 'id'],
  },
  search: {
    units: 100,
    search: true,
    params: {
      part: is('snippet'),
      type: is('video'),
      q: (v) => v.trim().length > 0 && v.length <= 200,
      maxResults: upTo(25),
      relevanceLanguage: matches(/^[a-z]{2}$/),
      channelId: matches(CHANNEL_ID),
    },
    required: ['part', 'type', 'q'],
  },
};

/** The endpoint and its units if the call is one the app makes, else why not. */
export function checkCall(endpoint: string, params: URLSearchParams): { ok: true; units: number; search: boolean } | { ok: false; message: string } {
  const e = Object.hasOwn(ENDPOINTS, endpoint) ? ENDPOINTS[endpoint] : undefined;
  if (!e) return { ok: false, message: `${endpoint || 'This call'} isn’t one Tabiya makes.` };
  const seen = new Set<string>();
  for (const [k, v] of params) {
    if (seen.has(k)) return { ok: false, message: `${k} is given twice.` };
    seen.add(k);
    const check = Object.hasOwn(e.params, k) ? e.params[k] : undefined;
    if (!check) return { ok: false, message: `${k} isn’t a parameter Tabiya sends.` };
    if (!check(v)) return { ok: false, message: `${k} has a value Tabiya doesn’t send.` };
  }
  const missing = e.required.find((k) => !seen.has(k));
  if (missing) return { ok: false, message: `${missing} is missing.` };
  if (e.oneOf && e.oneOf.filter((k) => seen.has(k)).length !== 1) return { ok: false, message: `Give one of ${e.oneOf.join(', ')}.` };
  return { ok: true, units: e.units, search: !!e.search };
}

function error(status: number, reason: string, message: string, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify({ error: { code: status, message, errors: [{ reason, message }] } }), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
}

const BUDGET_WORDS: Record<string, string> = {
  userBudget: `You’ve used today’s share of Tabiya’s shared YouTube key (${USER_DAILY.toLocaleString('en-US')} units). It carries on after midnight Pacific time, or add your own key.`,
  searchBudget: `That’s today’s searches on Tabiya’s shared YouTube key (${USER_SEARCH / 100} a day). Your own key would allow more.`,
  sharedBudget: 'Tabiya’s shared YouTube key has used up today’s quota. It carries on after midnight Pacific time, or add your own key.',
};

/** Handles /api/yt/… (the path after /api/yt/ is the endpoint). */
export async function handleYouTube(request: Request, env: YouTubeEnv, deps: { fetch?: Fetcher; now?: number } = {}): Promise<Response> {
  const fetcher = deps.fetch ?? ((u, i) => fetch(u, i));
  const url = new URL(request.url);
  const endpoint = url.pathname.slice('/api/yt/'.length);
  if (request.method !== 'GET') return error(405, 'methodNotAllowed', 'Only GET.');

  if (endpoint === 'status') {
    const body: { shared: boolean; budget: number; search: number; signedIn?: boolean; used?: { units: number; search: number } } = {
      shared: !!env.YOUTUBE_API_KEY,
      budget: USER_DAILY,
      search: USER_SEARCH,
    };
    if (body.shared && request.headers.has('authorization')) {
      const who = await allowed(request, env, deps);
      body.signedIn = who.ok;
      const stub = budgetStub(env);
      if (who.ok && stub) {
        const r = await stub.fetch(new Request(`https://yt-budget/usage?user=${encodeURIComponent(who.user)}`)).catch(() => undefined);
        if (r?.ok) body.used = (await r.json()) as { units: number; search: number };
      }
    }
    return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
  }

  const call = checkCall(endpoint, url.searchParams);
  if (!call.ok) return error(400, 'notAllowed', call.message);
  if (!env.YOUTUBE_API_KEY) return error(503, 'sharedKeyMissing', 'Tabiya’s shared YouTube key isn’t set up on this site. Add your own key in Settings → YouTube videos.');

  const who = await allowed(request, env, deps);
  if (!who.ok) return error(who.status, who.reason, who.message);

  const stub = budgetStub(env);
  if (!stub) return error(503, 'sharedKeyMissing', 'Tabiya’s shared YouTube key isn’t set up on this site (no budget). Add your own key in Settings → YouTube videos.');
  const spent = await stub
    .fetch(
      new Request('https://yt-budget/spend', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ user: who.user, units: call.units, search: call.search }),
      }),
    )
    .catch(() => undefined);
  if (!spent) return error(503, 'budgetDown', 'Couldn’t count this call against the shared key’s budget. Try again in a minute.');
  const b = (await spent.json().catch(() => ({}))) as { used?: number; budget?: number; reason?: string };
  const usage = { 'x-yt-used': String(b.used ?? 0), 'x-yt-budget': String(b.budget ?? USER_DAILY) };
  if (spent.status === 429) return error(429, b.reason ?? 'userBudget', BUDGET_WORDS[b.reason ?? 'userBudget'] ?? BUDGET_WORDS.userBudget, usage);
  if (!spent.ok) return error(503, 'budgetDown', 'Couldn’t count this call against the shared key’s budget. Try again in a minute.');

  let res: Response;
  try {
    // The key goes in a header, so it's in no address.
    res = await fetcher(`${API}/${endpoint}?${url.searchParams}`, { headers: { 'x-goog-api-key': env.YOUTUBE_API_KEY, accept: 'application/json' } });
  } catch {
    return error(502, 'youtubeDown', 'Couldn’t reach YouTube just now.', usage);
  }
  return new Response(res.body, {
    status: res.status,
    headers: { 'content-type': res.headers.get('content-type') ?? 'application/json', 'cache-control': 'no-store', ...usage },
  });
}
