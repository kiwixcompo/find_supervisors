import { NextResponse } from "next/server";
import type { KeyTestResult, SourceKey } from "@/lib/types";
import { ALL_KEY_NAMES, keyBag } from "@/lib/server/keys";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TIMEOUT_MS = 25_000;
const LABELS: Record<SourceKey, string> = {
  openalex: "OpenAlex",
  semanticscholar: "Semantic Scholar",
  gemini: "Google Gemini",
  groq: "Groq",
  openrouter: "OpenRouter",
  exa: "Exa",
  jina: "Jina Reader",
  hunter: "Hunter.io",
  mailboxlayer: "Mailboxlayer",
};

async function timedFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal, cache: "no-store" });
  } finally {
    clearTimeout(timer);
  }
}

async function errorDetail(res: Response): Promise<string> {
  try {
    const text = await res.text();
    try {
      const j = JSON.parse(text) as { error?: { message?: string; info?: string } | string; message?: string; detail?: string };
      const msg =
        typeof j.error === "string"
          ? j.error
          : j.error?.message || j.error?.info || j.message || j.detail || "";
      return msg.replace(/\s+/g, " ").slice(0, 180);
    } catch {
      return text.replace(/\s+/g, " ").slice(0, 140);
    }
  } catch {
    return "";
  }
}

export async function POST(req: Request) {
  let body: { provider?: string; key?: string };
  try {
    body = (await req.json()) as { provider?: string; key?: string };
  } catch {
    return NextResponse.json({ ok: false, message: "Invalid request." } satisfies KeyTestResult, { status: 400 });
  }
  const provider = body.provider as SourceKey;
  if (!provider || !ALL_KEY_NAMES.includes(provider)) {
    return NextResponse.json({ ok: false, message: "Unknown provider." } satisfies KeyTestResult, { status: 400 });
  }
  const bag = keyBag(req);
  const key = (body.key || "").trim() || bag.get(provider) || "";
  if (!key) {
    return NextResponse.json({ ok: false, message: "Paste a key first, or set it as a server environment variable." } satisfies KeyTestResult);
  }

  const label = LABELS[provider];
  try {
    let res: Response;
    let okMessage = "Key works.";
    switch (provider) {
      case "openalex": {
        res = await timedFetch(`https://api.openalex.org/authors/A5023827743?select=id&api_key=${encodeURIComponent(key)}`);
        okMessage = "Key works. You have $1/day of OpenAlex use.";
        break;
      }
      case "gemini": {
        res = await timedFetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}&pageSize=200`);
        if (res.ok) {
          const data = (await res.json()) as { models?: unknown[] };
          okMessage = `Key works. ${data.models?.length || 0} models are available.`;
          return NextResponse.json({ ok: true, message: okMessage } satisfies KeyTestResult);
        }
        break;
      }
      case "groq": {
        res = await timedFetch("https://api.groq.com/openai/v1/models", { headers: { authorization: `Bearer ${key}` } });
        if (res.ok) {
          const data = (await res.json()) as { data?: unknown[] };
          okMessage = `Key works. ${data.data?.length || 0} models are available.`;
          return NextResponse.json({ ok: true, message: okMessage } satisfies KeyTestResult);
        }
        break;
      }
      case "openrouter": {
        res = await timedFetch("https://openrouter.ai/api/v1/key", { headers: { authorization: `Bearer ${key}` } });
        if (res.ok) {
          return NextResponse.json({ ok: true, message: "Key works." } satisfies KeyTestResult);
        }
        break;
      }
      case "semanticscholar": {
        res = await timedFetch("https://api.semanticscholar.org/graph/v1/paper/search?query=transformer&limit=1&fields=title", {
          headers: { "x-api-key": key },
        });
        if (res.ok) {
          return NextResponse.json({ ok: true, message: "Key works." } satisfies KeyTestResult);
        }
        break;
      }
      case "exa": {
        res = await timedFetch("https://api.exa.ai/search", {
          method: "POST",
          headers: { "content-type": "application/json", "x-api-key": key },
          body: JSON.stringify({ query: "OpenAlex scholarly data", numResults: 1 }),
        });
        if (res.ok) {
          return NextResponse.json({ ok: true, message: "Key works. This test used one small search credit." } satisfies KeyTestResult);
        }
        break;
      }
      case "jina": {
        res = await timedFetch("https://r.jina.ai/https://example.com", {
          headers: { authorization: `Bearer ${key}`, accept: "text/plain" },
        });
        if (res.ok) {
          return NextResponse.json({ ok: true, message: "Key works." } satisfies KeyTestResult);
        }
        break;
      }
      case "hunter": {
        res = await timedFetch(`https://api.hunter.io/v2/account?api_key=${encodeURIComponent(key)}`);
        if (res.ok) {
          const data = (await res.json()) as { data?: { plan_name?: string; plan?: { name?: string } | string } };
          const plan = data.data?.plan_name || (typeof data.data?.plan === "string" ? data.data.plan : data.data?.plan?.name);
          return NextResponse.json({
            ok: true,
            message: `Key works.${plan ? ` Plan: ${plan}.` : ""}`,
          } satisfies KeyTestResult);
        }
        break;
      }
      case "mailboxlayer": {
        res = await timedFetch(`https://apilayer.net/api/check?access_key=${encodeURIComponent(key)}&email=test@example.com`);
        if (res.ok) {
          const data = (await res.json()) as { success?: boolean; error?: { info?: string } };
          if (data.success === false || data.error) {
            return NextResponse.json({ ok: false, message: `Mailboxlayer rejected the key. ${data.error?.info || ""}`.trim() } satisfies KeyTestResult);
          }
          return NextResponse.json({ ok: true, message: "Key works. This test used one check." } satisfies KeyTestResult);
        }
        break;
      }
    }
    if (!res!) {
      return NextResponse.json({ ok: false, message: "The test did not run." } satisfies KeyTestResult);
    }
    if (res.status === 401 || res.status === 403 || res.status === 400 || res.status === 422) {
      const detail = await errorDetail(res);
      return NextResponse.json({
        ok: false,
        message: `${label} rejected the key (HTTP ${res.status}).${detail ? ` ${detail}` : ""}`,
      } satisfies KeyTestResult);
    }
    if (res.status === 429) {
      return NextResponse.json({ ok: true, message: `${label} accepted the key, but the rate limit is reached right now (HTTP 429).` } satisfies KeyTestResult);
    }
    const detail = await errorDetail(res);
    return NextResponse.json({
      ok: false,
      message: `${label} test failed (HTTP ${res.status}).${detail ? ` ${detail}` : ""}`,
    } satisfies KeyTestResult);
  } catch (err) {
    const timeout = err instanceof Error && err.name === "AbortError";
    return NextResponse.json({
      ok: false,
      message: timeout ? `${label} did not answer in ${TIMEOUT_MS / 1000} seconds. Check your connection and try again.` : `Could not reach ${label}. Check your connection.`,
    } satisfies KeyTestResult);
  }
}
