// In-memory TTL cache for the thin proxy. Keeps OpenAlex spend and slow API calls low.

type Entry = { value: unknown; expires: number };

const store = new Map<string, Entry>();
const MAX_ENTRIES = 800;
let hits = 0;
let misses = 0;

export function cacheGet<T>(key: string): T | undefined {
  const entry = store.get(key);
  if (!entry) {
    misses += 1;
    return undefined;
  }
  if (entry.expires <= Date.now()) {
    store.delete(key);
    misses += 1;
    return undefined;
  }
  hits += 1;
  store.delete(key);
  store.set(key, entry);
  return entry.value as T;
}

export function cacheSet(key: string, value: unknown, ttlMs: number): void {
  if (ttlMs <= 0) return;
  if (store.has(key)) store.delete(key);
  store.set(key, { value, expires: Date.now() + ttlMs });
  while (store.size > MAX_ENTRIES) {
    const oldest = store.keys().next().value;
    if (oldest === undefined) break;
    store.delete(oldest);
  }
}

export async function cached<T>(
  key: string,
  ttlMs: number,
  loader: () => Promise<T>,
): Promise<{ value: T; cached: boolean }> {
  const hit = cacheGet<T>(key);
  if (hit !== undefined) return { value: hit, cached: true };
  const value = await loader();
  cacheSet(key, value, ttlMs);
  return { value, cached: false };
}

export function cacheStats(): { size: number; hits: number; misses: number } {
  return { size: store.size, hits, misses };
}

export const TTL = {
  taxonomy: 30 * 24 * 3600_000,
  query: 7 * 24 * 3600_000,
  single: 24 * 3600_000,
  grants: 24 * 3600_000,
  activity: 12 * 3600_000,
  email: 30 * 24 * 3600_000,
};
