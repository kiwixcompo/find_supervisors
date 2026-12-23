import { NextResponse } from "next/server";
import type { DraftRequest } from "@/lib/types";
import { keyBag, llmConfig } from "@/lib/server/keys";
import { generateDraft, templateDraft } from "@/lib/server/draft";
import { LlmNotConfiguredError } from "@/lib/server/llm";
import { jsonError, readJsonBody } from "@/lib/server/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const body = await readJsonBody<Partial<DraftRequest>>(req);
    if (!body?.professor || !body.user) {
      return NextResponse.json({ error: "Missing professor or user profile data." }, { status: 400 });
    }
    const input: DraftRequest = {
      professor: body.professor,
      user: body.user,
      tone: body.tone || "direct",
      customNote: body.customNote || "",
    };
    const bag = keyBag(req);
    const cfg = llmConfig(req);
    try {
      const draft = await generateDraft(bag, cfg, input);
      return NextResponse.json(draft);
    } catch (err) {
      if (err instanceof LlmNotConfiguredError) {
        // No AI key yet: give the user a clean editable template instead of an error.
        return NextResponse.json(templateDraft(input));
      }
      throw err;
    }
  } catch (err) {
    return jsonError(err);
  }
}
