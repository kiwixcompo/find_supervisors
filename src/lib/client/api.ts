"use client";

import type { Tone } from "@/lib/types";
import { buildKeyHeaders, loadSettings } from "./keys";

export type ApiInit = {
  method?: string;
  body?: unknown;
  tone?: Tone;
  signal?: AbortSignal;
};

/** fetch wrapper that adds this browser's API keys and AI settings as headers. */
export async function apiFetch<T>(url: string, init?: ApiInit): Promise<T> {
  const settings = loadSettings();
  const headers = buildKeyHeaders(settings, init?.tone);
  if (init?.body !== undefined) headers["content-type"] = "application/json";
  const method = init?.method || (init?.body !== undefined ? "POST" : "GET");
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers,
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: init?.signal,
      cache: "no-store",
    });
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") throw err;
    throw new Error("Could not reach the app server. Check that the app is running, then try again.");
  }
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!res.ok) {
    let message = `Request failed (HTTP ${res.status}).`;
    if (data && typeof data === "object" && "error" in data) {
      const errValue = (data as { error?: unknown }).error;
      if (typeof errValue === "string" && errValue) message = errValue;
    } else if (res.status === 504) {
      message = "The server took too long to answer. Try again, or narrow the search.";
    }
    throw new Error(message);
  }
  return data as T;
}

export function apiErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return "Something went wrong.";
}
