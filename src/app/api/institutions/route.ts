import { NextResponse } from "next/server";
import { keyBag } from "@/lib/server/keys";
import { searchInstitutions } from "@/lib/server/openalex";
import { jsonError } from "@/lib/server/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const bag = keyBag(req);
    const url = new URL(req.url);
    const q = (url.searchParams.get("q") || "").trim();
    const institutions = await searchInstitutions(bag, q, 8);
    return NextResponse.json({ institutions });
  } catch (err) {
    return jsonError(err);
  }
}
