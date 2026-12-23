// AI providers with failover: Gemini -> Groq -> OpenRouter.

import { countCall } from "./budget";
import { sleep } from "./http";
import type { KeyBag, LlmConfig } from "./keys";

export class LlmNotConfiguredError extends Error {
  constructor() {
    super("No AI key is configured. Add a free Gemini, Groq, or OpenRouter key in Settings.");
    this.name = "LlmNotConfiguredError";
  }
}

export type LlmGenerateOptions = {
  prompt: string;
  system?: string;
  json?: boolean;
  temperature?: number;
  maxTokens?: number;
};

export type LlmResult = { text: string; provider: string };

type Provider = "gemini" | "groq" | "openrouter";
const ALL_PROVIDERS: Provider[] = ["gemini", "groq", "openrouter"];

function displayName(provider: Provider): string {
  if (provider === "gemini") return "Gemini";
  if (provider === "groq") return "Groq";
  return "OpenRouter";
}

function modelFor(cfg: LlmConfig, provider: Provider): string {
  return cfg.models[provider];
}

export async function llmGenerate(bag: KeyBag, cfg: LlmConfig, opts: LlmGenerateOptions): Promise<LlmResult> {
  const order: Provider[] =
    cfg.provider === "auto" ? ALL_PROVIDERS : [cfg.provider, ...ALL_PROVIDERS.filter((p) => p !== cfg.provider)];
  const available = order.filter((p) => bag.has(p));
  if (!available.length) throw new LlmNotConfiguredError();

  const failures: string[] = [];
  for (const provider of available) {
    try {
      const text = await callProvider(bag, cfg, provider, opts);
      if (text && text.trim()) {
        countCall(provider);
        return { text: text.trim(), provider: `${displayName(provider)} (${modelFor(cfg, provider)})` };
      }
      failures.push(`${displayName(provider)} returned an empty answer.`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      failures.push(`${displayName(provider)}: ${message}`);
    }
  }
  throw new Error(`All configured AI providers failed. ${failures.join(" | ")}`);
}

async function callProvider(bag: KeyBag, cfg: LlmConfig, provider: Provider, opts: LlmGenerateOptions): Promise<string> {
  const key = bag.get(provider)!;
  const model = modelFor(cfg, provider);
  if (provider === "gemini") {
    return callGemini(key, model, opts);
  }
  return callOpenAiCompatible(provider, key, model, opts);
}

async function callGemini(key: string, model: string, opts: LlmGenerateOptions): Promise<string> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
  const body: Record<string, unknown> = {
    contents: [{ role: "user", parts: [{ text: opts.prompt }] }],
    generationConfig: {
      temperature: opts.temperature ?? 0.6,
      maxOutputTokens: opts.maxTokens ?? 4096,
      ...(opts.json ? { responseMimeType: "application/json" } : {}),
    },
  };
  if (opts.system) body.systemInstruction = { parts: [{ text: opts.system }] };
  const res = await aiFetch<{
    candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
    promptFeedback?: { blockReason?: string };
  }>(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (res.promptFeedback?.blockReason) {
    throw new Error(`request blocked (${res.promptFeedback.blockReason})`);
  }
  const candidate = res.candidates?.[0];
  const text = (candidate?.content?.parts || []).map((p) => p.text || "").join("");
  if (!text) throw new Error(`empty response (finishReason: ${candidate?.finishReason || "unknown"})`);
  return text;
}

async function callOpenAiCompatible(
  provider: "groq" | "openrouter",
  key: string,
  model: string,
  opts: LlmGenerateOptions,
): Promise<string> {
  const url =
    provider === "groq"
      ? "https://api.groq.com/openai/v1/chat/completions"
      : "https://openrouter.ai/api/v1/chat/completions";
  const headers: Record<string, string> = {
    "content-type": "application/json",
    authorization: `Bearer ${key}`,
  };
  if (provider === "openrouter") {
    headers["HTTP-Referer"] = "http://localhost:3000";
    headers["X-Title"] = "FindSupervisors";
  }
  const messages: { role: string; content: string }[] = [];
  if (opts.system) messages.push({ role: "system", content: opts.system });
  messages.push({ role: "user", content: opts.prompt });

  const makeBody = (useJsonMode: boolean) => ({
    model,
    messages,
    temperature: opts.temperature ?? 0.6,
    max_tokens: opts.maxTokens ?? 2000,
    ...(useJsonMode ? { response_format: { type: "json_object" } } : {}),
  });

  const doCall = async (useJsonMode: boolean) => {
    const res = await aiFetch<{ choices?: { message?: { content?: string | null } }[] }>(url, {
      method: "POST",
      headers,
      body: JSON.stringify(makeBody(useJsonMode)),
    });
    const text = res.choices?.[0]?.message?.content || "";
    if (!text) throw new Error("empty response");
    return text;
  };

  try {
    return await doCall(Boolean(opts.json));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (opts.json && /response_format|json_object/i.test(message)) {
      return doCall(false);
    }
    throw err;
  }
}

class ProviderError extends Error {}

async function aiFetch<T>(url: string, init: RequestInit): Promise<T> {
  let response: Response | null = null;
  let lastText = "";
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 60_000);
    try {
      response = await fetch(url, { ...init, signal: controller.signal, cache: "no-store" });
      lastText = await response.text();
    } catch (err) {
      clearTimeout(timer);
      if (attempt === 0) {
        await sleep(600);
        continue;
      }
      throw new ProviderError(err instanceof Error && err.name === "AbortError" ? "timed out" : `network error: ${err instanceof Error ? err.message : "unknown"}`);
    }
    clearTimeout(timer);
    if ((response.status === 429 || response.status >= 500) && attempt === 0) {
      await sleep(1200);
      continue;
    }
    break;
  }
  if (!response) throw new ProviderError("no response");
  if (!response.ok) {
    throw new ProviderError(describeError(response.status, lastText));
  }
  try {
    return JSON.parse(lastText) as T;
  } catch {
    throw new ProviderError("provider returned a non-JSON answer");
  }
}

function describeError(status: number, text: string): string {
  let detail = "";
  try {
    const j = JSON.parse(text) as { error?: { message?: string } | string; message?: string };
    detail = typeof j.error === "string" ? j.error : j.error?.message || j.message || "";
  } catch {
    detail = "";
  }
  if (!detail) detail = text.replace(/\s+/g, " ").slice(0, 160);
  if (status === 429) return `rate limit or quota reached (${status}). ${detail}`.trim();
  if (status === 401 || status === 403) return `key rejected (${status}). ${detail}`.trim();
  if (status === 404) return `model not found (404). Check the model name in Settings. ${detail}`.trim();
  return `HTTP ${status}. ${detail}`.trim();
}

/** Pull the first JSON object from an LLM answer. */
export function parseJsonFromLlm<T>(text: string): T {
  const cleaned = text.replace(/```(?:json)?/gi, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error("The AI answer did not contain JSON.");
  }
  const slice = cleaned.slice(start, end + 1);
  try {
    return JSON.parse(slice) as T;
  } catch {
    // Sometimes models emit raw newlines inside strings. Try a light repair.
    const repaired = slice.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, " ").replace(/\\(?!["\\/bfnrtu])/g, "\\\\");
    try {
      return JSON.parse(repaired) as T;
    } catch {
      throw new Error("The AI answer was not valid JSON. Try again or switch the AI provider in Settings.");
    }
  }
}
