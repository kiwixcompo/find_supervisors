"use client";

import { useCallback, useEffect, useRef, useState } from "react";

const listeners = new Map<string, Set<() => void>>();

export function subscribeLocal(key: string, listener: () => void): () => void {
  let set = listeners.get(key);
  if (!set) {
    set = new Set();
    listeners.set(key, set);
  }
  set.add(listener);
  return () => {
    set?.delete(listener);
  };
}

export function emitLocal(key: string): void {
  listeners.get(key)?.forEach((fn) => fn());
}

export function readJson<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function writeJson<T>(key: string, value: T): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage is full or blocked */
  }
  emitLocal(key);
}

/** localStorage-backed state, synced across components on the same page. */
export function useStored<T>(key: string, fallback: T): readonly [T, (next: T | ((prev: T) => T)) => void] {
  const fallbackRef = useRef(fallback);
  const [value, setValue] = useState<T>(fallback);
  useEffect(() => {
    const sync = () => setValue(readJson<T>(key, fallbackRef.current));
    sync();
    return subscribeLocal(key, sync);
  }, [key]);
  const update = useCallback(
    (next: T | ((prev: T) => T)) => {
      const prev = readJson<T>(key, fallbackRef.current);
      const resolved = typeof next === "function" ? (next as (p: T) => T)(prev) : next;
      writeJson(key, resolved);
    },
    [key],
  );
  return [value, update] as const;
}

export const STORAGE_KEYS = {
  profile: "fs:profile:v1",
  settings: "fs:settings:v1",
  saved: "fs:saved:v1",
  drafts: "fs:drafts:v1",
  emailOverrides: "fs:email-overrides:v1",
  profileMeta: "fs:profile-meta:v1",
} as const;
