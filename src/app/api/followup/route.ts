import { NextResponse } from "next/server";
import type { FollowupRequest } from "@/lib/types";
import { keyBag, llmConfig } from "@/lib/server/keys";
import { generateFollowup } from "@/lib/server/draft";
import { jsonError, readJsonBody } from "@/lib/server/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const body = await readJsonBody<Partial<FollowupRequest>>(req);
    if (!body?.originalBody || !body.professorName || !body.user) {
      return NextResponse.json({ error: "Missing original draft or professor name." }, { status: 400 });
    }
    const bag = keyBag(req);
    const cfg = llmConfig(req);
    const result = await generateFollowup(bag, cfg, {
      professorName: body.professorName,
      user: body.user,
      originalSubject: body.originalSubject || "",
      originalBody: body.originalBody,
      daysSince: body.daysSince ?? null,
      tone: body.tone || cfg.tone,
    });
    return NextResponse.json(result);
  } catch (err) {
    return jsonError(err);
  }
}
