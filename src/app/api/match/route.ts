import { NextResponse } from "next/server";
import type { SearchFilters, UserProfile } from "@/lib/types";
import { keyBag } from "@/lib/server/keys";
import { jsonError, readJsonBody } from "@/lib/server/respond";
import { matchFromUserProfile, resolveMatchTopics, runSearch } from "@/lib/server/search";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Body = { profile?: UserProfile; filters?: SearchFilters };

export async function POST(req: Request) {
  try {
    const body = await readJsonBody<Body>(req);
    if (!body?.profile) {
      return NextResponse.json({ error: "Send a profile object (from your profile bar or CV)." }, { status: 400 });
    }
    const match = matchFromUserProfile(body.profile);
    const hasMatch = Boolean(match.keywords?.length || match.interests?.length || match.summary);
    if (!hasMatch) {
      return NextResponse.json(
        { error: "Add keywords in Settings or upload a CV first, so the app can match your field." },
        { status: 400 },
      );
    }

    const bag = keyBag(req);
    const base: SearchFilters = { ...(body.filters || {}), match };
    const hasManualTopic = Boolean(
      base.topicIds?.length || base.subfieldIds?.length || base.fieldIds?.length || base.domainIds?.length,
    );
    const resolved = await resolveMatchTopics(bag, match);
    if (!hasManualTopic && resolved.topicIds.length) {
      base.topicIds = resolved.topicIds;
    }

    const outcome = await runSearch(bag, base);
    outcome.meta.notes.push(...resolved.notes);
    outcome.meta.chosenTopics = resolved.chosen;
    if (!resolved.topicIds.length && !hasManualTopic) {
      outcome.meta.notes.push("No OpenAlex topics matched your CV keywords. Add a university, country, or keyword filter to search.");
      if (!base.institutionIds?.length && !base.countryCodes?.length && !base.keyword) {
        return NextResponse.json(
          {
            error: "Could not map your CV keywords to OpenAlex topics. Add your keywords in Settings, or pick a university or area and search normally.",
          },
          { status: 400 },
        );
      }
    }
    return NextResponse.json(outcome);
  } catch (err) {
    return jsonError(err);
  }
}
