// Fetch helpers with timeouts, gentle retry, and per-host pacing.

export class HttpError extends Error {
  status: number;
  body: string;
  constructor(status: number, message: string, body = "") {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.body = body;
  }
}

type FetchOpts = RequestInit & { timeoutMs?: number; retries?: number };

export async function fetchJson<T = unknown>(url: string, init: FetchOpts = {}): Promise<T> {
  const text = await fetchRaw(url, init, "json");
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`Expected JSON from ${host(url)} but got a different response.`);
  }
}

export async function fetchText(url: string, init: FetchOpts = {}): Promise<string> {
  return fetchRaw(url, init, "text");
}

async function fetchRaw(url: string, init: FetchOpts, kind: "json" | "text"): Promise<string> {
  const { timeoutMs = 20_000, retries = 1, ...rest } = init;
  const headers = new Headers(rest.headers);
  if (!headers.has("user-agent")) {
    headers.set("user-agent", "FindSupervisors/0.1 (personal PhD supervisor search tool)");
  }
  if (kind === "json" && !headers.has("accept")) headers.set("accept", "application/json");

  let attempt = 0;
  let rateTries = 0;
  while (true) {
    attempt += 1;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { ...rest, headers, signal: controller.signal, cache: "no-store" });
      const text = await res.text();
      if (!res.ok) {
        const message = describeHttpError(res.status, text, url);
        // Rate limits get up to 2 extra tries. Honour Retry-After, or a hint like
        // "retry in 31s" in the body. Very long waits are skipped so the page stays usable.
        if (res.status === 429 && rateTries < 2) {
          const waitMs =
            retryAfterMs(res.headers.get("retry-after")) ??
            retryHintMs(text) ??
            1500 * (rateTries + 1);
          if (waitMs <= 45_000) {
            rateTries += 1;
            attempt -= 1;
            await sleep(waitMs);
            continue;
          }
        }
        if (res.status >= 500 && attempt <= retries) {
          await sleep(900 * attempt);
          continue;
        }
        throw new HttpError(res.status, message, text.slice(0, 500));
      }
      return text;
    } catch (err) {
      if (err instanceof HttpError) throw err;
      const aborted = err instanceof Error && err.name === "AbortError";
      if (attempt <= retries) {
        await sleep(600 * attempt);
        continue;
      }
      throw new Error(
        aborted
          ? `Request timed out after ${timeoutMs / 1000}s (${host(url)}).`
          : `Request failed (${host(url)}). ${err instanceof Error ? err.message : ""}`,
      );
    } finally {
      clearTimeout(timer);
    }
  }
}

function retryHintMs(body: string): number | null {
  const m = body.match(/retry in\s+(\d+)\s*s/i);
  if (!m) return null;
  const seconds = Number(m[1]);
  return Number.isFinite(seconds) && seconds >= 0 ? Math.min(seconds + 1, 45) * 1000 : null;
}

function retryAfterMs(value: string | null): number | null {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds, 10) * 1000;
  const when = Date.parse(value);
  if (Number.isFinite(when)) return Math.min(Math.max(when - Date.now(), 0), 10_000);
  return null;
}

function describeHttpError(status: number, text: string, url: string): string {
  if (status === 429) {
    return `Rate limit reached at ${host(url)}. Wait about 30 seconds and try again. A free API key in Settings raises these limits.`;
  }
  if (status === 401 || status === 403) {
    const hint = /api[_ ]?key|unauthori[sz]ed|forbidden/i.test(text) ? " Check the API key in Settings." : "";
    return `Access denied (${status}) at ${host(url)}.${hint}`;
  }
  if (status === 404) return `Not found (404) at ${host(url)}.`;
  return `Request failed (${status}) at ${host(url)}.`;
}

export function host(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url.slice(0, 40);
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Simple per-host queue so we never exceed a "one call every N ms" limit.
const chains = new Map<string, Promise<unknown>>();

export function paced<T>(hostKey: string, minIntervalMs: number, task: () => Promise<T>): Promise<T> {
  const previous = chains.get(hostKey) || Promise.resolve();
  const run = previous.catch(() => undefined).then(async () => {
    const started = Date.now();
    try {
      return await task();
    } finally {
      const elapsed = Date.now() - started;
      if (elapsed < minIntervalMs) await sleep(minIntervalMs - elapsed);
    }
  });
  chains.set(hostKey, run);
  if (chains.size > 40) {
    const firstKey = chains.keys().next().value;
    if (firstKey) chains.delete(firstKey);
  }
  return run;
}

export async function mapLimit<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(Math.max(limit, 1), items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await worker(items[index], index);
    }
  });
  await Promise.all(runners);
  return results;
}
