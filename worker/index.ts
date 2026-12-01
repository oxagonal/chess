/**
 * The Cloudflare Worker in front of the static site: /api/stop (the phone stop check,
 * src/worker/stop.ts), /api/push/… (the stop watcher that notifies you while you play,
 * src/worker/watch.ts — one Durable Object per phone); everything else is the app's files.
 */
import { handleStop } from '../src/worker/stop';
import { StopWatch } from '../src/worker/watch';

export { StopWatch };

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
}

const PUSH = /^\/api\/push\/(key|watch|stop|test|message|status)$/;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/api/stop') return handleStop(url, Date.now(), fetch, request.headers);
    const push = PUSH.exec(url.pathname);
    if (push) {
      // A watcher's id: random, made by the phone (it's the only key to it).
      const id = url.searchParams.get('id') ?? '';
      if (!/^[A-Za-z0-9-]{20,64}$/.test(id)) return new Response('bad id', { status: 400 });
      const stub = env.STOP_WATCH.get(env.STOP_WATCH.idFromName(id));
      return stub.fetch(new Request(`https://watch/${push[1]}`, { method: request.method, headers: request.headers, body: request.method === 'GET' ? undefined : await request.text() }));
    }
    return env.ASSETS.fetch(request);
  },
};
