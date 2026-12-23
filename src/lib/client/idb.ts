"use client";

import type { Tone } from "@/lib/types";
import { apiFetch } from "./api";

const DB_NAME = "findsupervisors";
const STORE = "cache";

type CacheRow = { value: unknown; expires: number };

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB is not available."));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("IndexedDB failed to open."));
  });
}

async function idbGet<T>(key: string): Promise<{ value: T; expires: number } | undefined> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).get(key);
    req.onsuccess = () => resolve(req.result as { value: T; expires: number } | undefined);
    req.onerror = () => reject(req.error);
    tx.oncomplete = () => db.close();
  });
}

async function idbSet(key: string, value: unknown, ttlMs: number): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    const row: CacheRow = { value, expires: Date.now() + ttlMs };
    tx.objectStore(STORE).put(row, key);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => reject(tx.error);
  });
}

/** Cache API answers in IndexedDB so reloads and repeat searches do not spend quota. */
export async function cachedApi<T>(
  url: string,
  body: unknown,
  ttlMs: number,
  opts?: { method?: string; bypass?: boolean; tone?: Tone },
): Promise<{ data: T; fromCache: boolean }> {
  const method = opts?.method || (body !== undefined ? "POST" : "GET");
  const key = `${method} ${url} ${JSON.stringify(body ?? null)} ${opts?.tone || ""}`;
  if (!opts?.bypass) {
    try {
      const hit = await idbGet<T>(key);
      if (hit && hit.expires > Date.now()) return { data: hit.value, fromCache: true };
    } catch {
      /* cache is optional */
    }
  }
  const data = await apiFetch<T>(url, { method, body, tone: opts?.tone });
  try {
    await idbSet(key, data, ttlMs);
  } catch {
    /* cache is optional */
  }
  return { data, fromCache: false };
}

export async function clearApiCache(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    /* nothing to clear */
  }
}

export const CACHE_TTL = {
  taxonomy: 30 * 24 * 3600_000,
  search: 24 * 3600_000,
  professor: 12 * 3600_000,
  email: 30 * 24 * 3600_000,
  institutions: 7 * 24 * 3600_000,
  topics: 30 * 24 * 3600_000,
};
