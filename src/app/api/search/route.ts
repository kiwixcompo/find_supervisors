import { NextResponse } from "next/server";
import type { SearchFilters } from "@/lib/types";
import { keyBag } from "@/lib/server/keys";
import { jsonError, readJsonBody } from "@/lib/server/respond";
import { resolveMatchTopics, runSearch } from "@/lib/server/search";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Body = { filters?: SearchFilters; autoTopics?: boolean };

export async function POST(req: Request) {
  try {
    const body = await readJsonBody<Body>(req);
    if (!body || typeof body.filters !== "object" || body.filters === null) {
      return NextResponse.json({ error: "Send a JSON body with a filters object." }, { status: 400 });
    }
    const bag = keyBag(req);
    let filters: SearchFilters = { ...body.filters };
    const extraNotes: string[] = [];
    let chosenTopics: { id: string; name: string; keyword: string }[] | undefined;

    if (body.autoTopics && filters.match) {
      const resolved = await resolveMatchTopics(bag, filters.match);
      extraNotes.push(...resolved.notes);
      chosenTopics = resolved.chosen;
      if (
        resolved.topicIds.length &&
        !(filters.topicIds?.length) &&
        !(filters.subfieldIds?.length) &&
        !(filters.fieldIds?.length) &&
        !(filters.domainIds?.length)
      ) {
        filters = { ...filters, topicIds: resolved.topicIds };
      }
    }

    const outcome = await runSearch(bag, filters);
    outcome.meta.notes.push(...extraNotes);
    if (chosenTopics) outcome.meta.chosenTopics = chosenTopics;
    return NextResponse.json(outcome);
  } catch (err) {
    return jsonError(err);
  }
}
