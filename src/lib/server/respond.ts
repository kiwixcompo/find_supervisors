import { NextResponse } from "next/server";
import { HttpError } from "./http";
import { LlmNotConfiguredError } from "./llm";
import { BudgetExceededError } from "./openalex";

/** One place for API errors so the browser always gets { error, code? }. */
export function jsonError(err: unknown, fallbackStatus = 500) {
  const message = err instanceof Error ? err.message : "Something went wrong.";
  if (err instanceof BudgetExceededError) {
    return NextResponse.json({ error: message, code: "openalex_budget" }, { status: 429 });
  }
  if (err instanceof LlmNotConfiguredError) {
    return NextResponse.json({ error: message, code: "llm_not_configured" }, { status: 400 });
  }
  if (err instanceof HttpError) {
    return NextResponse.json({ error: message, code: "upstream_http" }, { status: err.status === 429 ? 429 : 502 });
  }
  const isInputError = /not found|invalid|add a|first|select at least|missing|need|paste|give/i.test(message);
  return NextResponse.json({ error: message }, { status: isInputError ? 400 : fallbackStatus });
}

export async function readJsonBody<T>(req: Request): Promise<T | null> {
  try {
    return (await req.json()) as T;
  } catch {
    return null;
  }
}
