import type { ApiKeys, LlmProviderChoice, SourceKey, Tone } from "@/lib/types";

const HEADER: Record<SourceKey, string> = {
  openalex: "x-fs-key-openalex",
  semanticscholar: "x-fs-key-semanticscholar",
  gemini: "x-fs-key-gemini",
  groq: "x-fs-key-groq",
  openrouter: "x-fs-key-openrouter",
  exa: "x-fs-key-exa",
  jina: "x-fs-key-jina",
  hunter: "x-fs-key-hunter",
  mailboxlayer: "x-fs-key-mailboxlayer",
};

const ENV: Record<SourceKey, string> = {
  openalex: "OPENALEX_API_KEY",
  semanticscholar: "SEMANTIC_SCHOLAR_API_KEY",
  gemini: "GEMINI_API_KEY",
  groq: "GROQ_API_KEY",
  openrouter: "OPENROUTER_API_KEY",
  exa: "EXA_API_KEY",
  jina: "JINA_API_KEY",
  hunter: "HUNTER_API_KEY",
  mailboxlayer: "MAILBOXLAYER_API_KEY",
};

export const ALL_KEY_NAMES = Object.keys(HEADER) as SourceKey[];

export type KeyBag = {
  keys: ApiKeys;
  has: (key: SourceKey) => boolean;
  get: (key: SourceKey) => string | undefined;
  fromEnv: SourceKey[];
};

/** Keys come from request headers (Settings page, stored in this browser) or server env vars. */
export function keyBag(req: Request): KeyBag {
  const keys: ApiKeys = {};
  const fromEnv: SourceKey[] = [];
  for (const name of ALL_KEY_NAMES) {
    const headerValue = req.headers.get(HEADER[name])?.trim();
    const envValue = process.env[ENV[name]]?.trim();
    if (headerValue) {
      keys[name] = headerValue;
    } else if (envValue) {
      keys[name] = envValue;
      fromEnv.push(name);
    }
  }
  return {
    keys,
    has: (name) => Boolean(keys[name]),
    get: (name) => keys[name],
    fromEnv,
  };
}

export function envKeyStatus(): Record<SourceKey, boolean> {
  const out = {} as Record<SourceKey, boolean>;
  for (const name of ALL_KEY_NAMES) out[name] = Boolean(process.env[ENV[name]]?.trim());
  return out;
}

export type LlmConfig = {
  provider: LlmProviderChoice;
  models: { gemini: string; groq: string; openrouter: string };
  tone: Tone;
};

const DEFAULT_MODELS = {
  gemini: "gemini-2.5-flash",
  groq: "llama-3.3-70b-versatile",
  openrouter: "openrouter/free",
};

export function llmConfig(req: Request): LlmConfig {
  const rawProvider = req.headers.get("x-fs-llm-provider");
  const provider: LlmProviderChoice =
    rawProvider === "gemini" || rawProvider === "groq" || rawProvider === "openrouter"
      ? rawProvider
      : "auto";
  const clean = (value: string | null, fallback: string) => {
    const v = value?.trim();
    return v ? v.slice(0, 120) : fallback;
  };
  const rawTone = req.headers.get("x-fs-tone");
  const tone: Tone = rawTone === "warm" || rawTone === "technical" ? rawTone : "direct";
  return {
    provider,
    tone,
    models: {
      gemini: clean(req.headers.get("x-fs-model-gemini"), DEFAULT_MODELS.gemini),
      groq: clean(req.headers.get("x-fs-model-groq"), DEFAULT_MODELS.groq),
      openrouter: clean(req.headers.get("x-fs-model-openrouter"), DEFAULT_MODELS.openrouter),
    },
  };
}
