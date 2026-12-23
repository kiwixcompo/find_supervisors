"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AppSettings, SourceKey, Tone } from "@/lib/types";
import { readJson, subscribeLocal, writeJson } from "./store";

export const SETTINGS_KEY = "fs:settings:v1";

export const KEY_META: {
  key: SourceKey;
  label: string;
  header: string;
  env: string;
  free: string;
  url: string;
  note: string;
}[] = [
  {
    key: "openalex",
    label: "OpenAlex",
    header: "x-fs-key-openalex",
    env: "OPENALEX_API_KEY",
    free: "Free key: $1 of API use per day (about 1,000 searches or 10,000 list calls).",
    url: "https://openalex.org/settings/api",
    note: "Main source for professors, papers, topics, and funders. Without a key you share $0.10/day per network.",
  },
  {
    key: "gemini",
    label: "Google Gemini",
    header: "x-fs-key-gemini",
    env: "GEMINI_API_KEY",
    free: "Free tier with per-model daily caps. No card.",
    url: "https://aistudio.google.com/apikey",
    note: "Default AI for CV parsing and emails. Outside the EEA, UK, and CH, Google may use free-tier inputs to improve its models. Use Groq for private CV parsing.",
  },
  {
    key: "groq",
    label: "Groq",
    header: "x-fs-key-groq",
    env: "GROQ_API_KEY",
    free: "Free tier: about 100 requests/day, 10 requests/min.",
    url: "https://console.groq.com/keys",
    note: "Fast, private option. Used as failover, or pick it first in the provider list below.",
  },
  {
    key: "openrouter",
    label: "OpenRouter",
    header: "x-fs-key-openrouter",
    env: "OPENROUTER_API_KEY",
    free: "Free models: about 50 requests/day.",
    url: "https://openrouter.ai/keys",
    note: "Second failover. Set a model name ending in :free, or keep openrouter/free.",
  },
  {
    key: "semanticscholar",
    label: "Semantic Scholar",
    header: "x-fs-key-semanticscholar",
    env: "SEMANTIC_SCHOLAR_API_KEY",
    free: "Free personal key, about 1 request/second.",
    url: "https://www.semanticscholar.org/product/api",
    note: "Adds TLDR summaries to papers and supplies a fallback paper list.",
  },
  {
    key: "exa",
    label: "Exa",
    header: "x-fs-key-exa",
    env: "EXA_API_KEY",
    free: "$10/month of free credit. No card.",
    url: "https://exa.ai",
    note: "Finds faculty and lab pages (for recruiting text and emails). Each search uses a small part of the credit.",
  },
  {
    key: "jina",
    label: "Jina Reader",
    header: "x-fs-key-jina",
    env: "JINA_API_KEY",
    free: "Keyless works at 20 requests/min. A free key raises limits.",
    url: "https://jina.ai/reader",
    note: "Turns faculty pages into clean text. The app works without it by fetching pages directly.",
  },
  {
    key: "hunter",
    label: "Hunter.io",
    header: "x-fs-key-hunter",
    env: "HUNTER_API_KEY",
    free: "50 credits/month.",
    url: "https://hunter.io",
    note: "Email finder by name + university domain. Used only after free sources and cached 30 days.",
  },
  {
    key: "mailboxlayer",
    label: "Mailboxlayer",
    header: "x-fs-key-mailboxlayer",
    env: "MAILBOXLAYER_API_KEY",
    free: "100 checks/month.",
    url: "https://mailboxlayer.com",
    note: "Checks guessed email patterns (up to 3 per professor). Guesses stay labelled 'Guessed'.",
  },
];

export const DEFAULT_SETTINGS: AppSettings = {
  keys: {},
  provider: "auto",
  tone: "direct",
  models: {
    gemini: "gemini-2.5-flash",
    groq: "llama-3.3-70b-versatile",
    openrouter: "openrouter/free",
  },
};

export function normalizeSettings(raw: unknown): AppSettings {
  const obj = (raw && typeof raw === "object" ? raw : {}) as Partial<AppSettings> & { keys?: Record<string, unknown> };
  const keys: Partial<Record<SourceKey, string>> = {};
  for (const meta of KEY_META) {
    const value = obj.keys?.[meta.key];
    if (typeof value === "string" && value.trim()) keys[meta.key] = value.trim();
  }
  const provider = obj.provider === "gemini" || obj.provider === "groq" || obj.provider === "openrouter" ? obj.provider : "auto";
  const tone: Tone = obj.tone === "warm" || obj.tone === "technical" ? obj.tone : "direct";
  return {
    keys,
    provider,
    tone,
    models: {
      gemini: obj.models?.gemini?.trim() || DEFAULT_SETTINGS.models.gemini,
      groq: obj.models?.groq?.trim() || DEFAULT_SETTINGS.models.groq,
      openrouter: obj.models?.openrouter?.trim() || DEFAULT_SETTINGS.models.openrouter,
    },
  };
}

export function loadSettings(): AppSettings {
  return normalizeSettings(readJson<unknown>(SETTINGS_KEY, null));
}

export function saveSettings(settings: AppSettings): void {
  writeJson(SETTINGS_KEY, normalizeSettings(settings));
}

export function buildKeyHeaders(settings: AppSettings, tone?: Tone): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const meta of KEY_META) {
    const value = settings.keys[meta.key];
    if (value) headers[meta.header] = value;
  }
  headers["x-fs-llm-provider"] = settings.provider;
  headers["x-fs-model-gemini"] = settings.models.gemini;
  headers["x-fs-model-groq"] = settings.models.groq;
  headers["x-fs-model-openrouter"] = settings.models.openrouter;
  headers["x-fs-tone"] = tone || settings.tone;
  return headers;
}

export function useSettings(): readonly [AppSettings, (updater: (prev: AppSettings) => AppSettings) => void] {
  const fallbackRef = useRef(DEFAULT_SETTINGS);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  useEffect(() => {
    const sync = () => setSettings(loadSettings());
    sync();
    return subscribeLocal(SETTINGS_KEY, sync);
  }, []);
  const update = useCallback((updater: (prev: AppSettings) => AppSettings) => {
    saveSettings(updater(loadSettings()));
  }, []);
  void fallbackRef;
  return [settings, update] as const;
}
