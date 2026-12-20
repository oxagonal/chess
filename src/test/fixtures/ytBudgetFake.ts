import { YouTubeBudget, type BudgetStorage } from '../../worker/ytBudget';

/** A Durable Object's storage, in memory. */
export function memoryStorage(): BudgetStorage & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>();
  return {
    data,
    get: async <T,>(k: string) => structuredClone(data.get(k)) as T | undefined,
    put: async (entries: Record<string, unknown>) => {
      for (const [k, v] of Object.entries(entries)) data.set(k, structuredClone(v));
    },
    delete: async (keys: string[]) => keys.filter((k) => data.delete(k)).length,
    list: async <T,>({ prefix }: { prefix: string }) => new Map([...data].filter(([k]) => k.startsWith(prefix)) as [string, T][]),
  };
}

/** The budget's Durable Object namespace, with one object in memory. */
export function budgetNamespace(now: () => number = Date.now) {
  const storage = memoryStorage();
  const obj = new YouTubeBudget({ storage }, undefined, now);
  return { storage, ns: { idFromName: (n: string) => n, get: () => ({ fetch: (r: Request) => obj.fetch(r) }) } };
}
