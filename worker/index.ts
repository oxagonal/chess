/**
 * The Cloudflare Worker in front of the static site: /api/stop (the phone stop check,
 * src/worker/stop.ts), /api/push/… (the stop watcher that notifies you while you play,
 * src/worker/watch.ts — one Durable Object per phone), /api/account/… (Sign in with Lichess and
 * device sync, src/worker/account.ts — one Durable Object per account), /api/yt/… (Tabiya's shared YouTube
 * key, src/worker/ytProxy.ts — one Durable Object counts its budget); everything else is the app's files.
 */
import { handleStop } from '../src/worker/stop';
import { handlePush, PUSH_PATH, StopWatch } from '../src/worker/watch';
import { Account, ACCOUNT_PATH, accountStopRule, handleAccount, lichessVerifier } from '../src/worker/account';
import { handleYouTube } from '../src/worker/ytProxy';
import { YouTubeBudget } from '../src/worker/ytBudget';

export { StopWatch, Account, YouTubeBudget };

interface DurableObjectStub {
  fetch(request: Request): Promise<Response>;
}
interface DurableObjectNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): DurableObjectStub;
}
interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  STOP_WATCH: DurableObjectNamespace;
  ACCOUNT: DurableObjectNamespace;
  /** The shared YouTube key's daily budget (src/worker/ytBudget.ts). */
  YT_BUDGET?: DurableObjectNamespace;
  /** Worker secret: the YouTube Data API key behind /api/yt/… */
  YOUTUBE_API_KEY?: string;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/api/stop') return handleStop(url, Date.now(), fetch, request.headers, (ref) => accountStopRule(env.ACCOUNT, ref));
    const account = ACCOUNT_PATH.exec(url.pathname);
    if (account) return handleAccount(request, account[1], env.ACCOUNT, lichessVerifier());
    if (url.pathname.startsWith('/api/yt/')) return handleYouTube(request, env);
    const push = PUSH_PATH.exec(url.pathname);
    if (push) return handlePush(request, push[1], env.STOP_WATCH);
    return env.ASSETS.fetch(request);
  },
};
