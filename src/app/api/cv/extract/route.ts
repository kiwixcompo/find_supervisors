import { NextResponse } from "next/server";
import { keyBag, llmConfig } from "@/lib/server/keys";
import { extractCv } from "@/lib/server/cv";
import { jsonError, readJsonBody } from "@/lib/server/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const body = await readJsonBody<{ text?: string }>(req);
    const text = (body?.text || "").trim();
    if (text.length < 40) {
      return NextResponse.json({ error: "The CV text is too short. Upload a PDF, DOCX, or TXT file with more text." }, { status: 400 });
    }
    if (text.length > 60_000) {
      return NextResponse.json({ error: "The CV text is too long. Use a CV under 60,000 characters." }, { status: 400 });
    }
    const bag = keyBag(req);
    const cfg = llmConfig(req);
    const result = await extractCv(bag, cfg, text);
    return NextResponse.json(result);
  } catch (err) {
    return jsonError(err);
  }
}
