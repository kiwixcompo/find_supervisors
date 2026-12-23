import { NextResponse } from "next/server";
import { findEmail, type EmailFindInput } from "@/lib/server/emailfinder";
import { keyBag } from "@/lib/server/keys";
import { jsonError, readJsonBody } from "@/lib/server/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const body = await readJsonBody<Partial<EmailFindInput>>(req);
    if (!body?.name) {
      return NextResponse.json({ error: "Missing professor name." }, { status: 400 });
    }
    const bag = keyBag(req);
    const finding = await findEmail(bag, {
      name: body.name,
      orcid: body.orcid || null,
      institution: body.institution || null,
      homepageUrl: body.homepageUrl || null,
      refresh: Boolean(body.refresh),
    });
    return NextResponse.json(finding);
  } catch (err) {
    return jsonError(err);
  }
}
