import { NextResponse } from "next/server";
import { keyBag } from "@/lib/server/keys";
import { getProfessorDetail } from "@/lib/server/professor";
import { jsonError } from "@/lib/server/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const id = url.searchParams.get("id");
    if (!id) return NextResponse.json({ error: "Missing author id." }, { status: 400 });
    const bag = keyBag(req);
    const detail = await getProfessorDetail(bag, id, { refresh: url.searchParams.get("refresh") === "1" });
    return NextResponse.json(detail);
  } catch (err) {
    return jsonError(err);
  }
}
