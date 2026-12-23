import { NextResponse } from "next/server";
import { cacheStats } from "@/lib/server/cache";
import { envKeyStatus } from "@/lib/server/keys";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({ ok: true, envKeys: envKeyStatus(), cache: cacheStats() });
}
