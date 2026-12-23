import { NextResponse } from "next/server";
import { keyBag } from "@/lib/server/keys";
import { getTaxonomy } from "@/lib/server/taxonomy";
import { jsonError } from "@/lib/server/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const bag = keyBag(req);
    const taxonomy = await getTaxonomy(bag);
    return NextResponse.json(taxonomy);
  } catch (err) {
    return jsonError(err);
  }
}
