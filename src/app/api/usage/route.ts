import { NextResponse } from "next/server";
import { cacheStats } from "@/lib/server/cache";
import { envKeyStatus, keyBag } from "@/lib/server/keys";
import { usageSnapshot } from "@/lib/server/budget";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const bag = keyBag(req);
  return NextResponse.json({
    ...usageSnapshot(bag.has("openalex")),
    cache: cacheStats(),
    envKeys: envKeyStatus(),
  });
}
