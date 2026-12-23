import { NextResponse } from "next/server";
import { keyBag } from "@/lib/server/keys";
import { getTopicsBySubfield, searchTopics } from "@/lib/server/openalex";
import { jsonError } from "@/lib/server/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const bag = keyBag(req);
    const url = new URL(req.url);
    const subfield = url.searchParams.get("subfield");
    const q = url.searchParams.get("q");
    if (subfield) {
      const topics = await getTopicsBySubfield(bag, subfield);
      return NextResponse.json({ topics });
    }
    if (q) {
      const topics = await searchTopics(bag, q, 6);
      return NextResponse.json({ topics });
    }
    return NextResponse.json({ topics: [] });
  } catch (err) {
    return jsonError(err);
  }
}
