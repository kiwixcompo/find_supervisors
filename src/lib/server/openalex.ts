// OpenAlex API client with daily budget guard and cache.

import type { InstitutionLite, TopicNode, WorkLite } from "@/lib/types";
import { cacheGet, cacheSet, TTL } from "./cache";
import { canSpend, countCall, recordSpend } from "./budget";
import { fetchJson } from "./http";
import type { KeyBag } from "./keys";
import { doiUrl, shortId } from "./util";

const BASE = "https://api.openalex.org";

export class BudgetExceededError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BudgetExceededError";
  }
}

export type OaAuthorship = {
  author_position?: string;
  author?: { id?: string; display_name?: string; orcid?: string | null };
  institutions?: { id?: string; display_name?: string; country_code?: string | null }[];
  is_corresponding?: boolean;
};

export type OaWork = {
  id: string;
  doi?: string | null;
  title?: string | null;
  display_name?: string | null;
  publication_date?: string | null;
  publication_year?: number | null;
  type?: string | null;
  cited_by_count?: number;
  primary_location?: {
    source?: { display_name?: string | null } | null;
    landing_page_url?: string | null;
    pdf_url?: string | null;
  } | null;
  open_access?: { oa_url?: string | null } | null;
  authorships?: OaAuthorship[];
  topics?: { id?: string; display_name?: string; score?: number }[];
  funders?: { id?: string; display_name?: string }[];
  awards?: { id?: string; display_name?: string; funder_display_name?: string }[];
};

export type OaAuthor = {
  id: string;
  display_name: string;
  orcid?: string | null;
  works_count?: number;
  cited_by_count?: number;
  awards_count?: number | null;
  summary_stats?: { h_index?: number; i10_index?: number };
  last_known_institutions?: {
    id?: string;
    ror?: string;
    display_name?: string;
    country_code?: string | null;
  }[];
  affiliations?: {
    institution?: { id?: string; ror?: string; display_name?: string; country_code?: string | null };
    years?: number[];
  }[];
  topics?: {
    id?: string;
    display_name?: string;
    count?: number;
    score?: number;
    subfield?: { display_name?: string };
    field?: { display_name?: string };
    domain?: { display_name?: string };
  }[];
  counts_by_year?: { year?: number; works_count?: number; cited_by_count?: number }[];
  created_date?: string | null;
};

export type OaInstitution = {
  id: string;
  display_name: string;
  country_code?: string | null;
  ror?: string | null;
  homepage_url?: string | null;
  works_count?: number;
};

type Params = Record<string, string | number | undefined>;
type OaKind = "search" | "list" | "single";

export async function oaGet<T>(
  bag: KeyBag,
  path: string,
  params: Params,
  kind: OaKind,
  ttlMs: number,
): Promise<{ data: T; cached: boolean }> {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === "") continue;
    qs.set(k, String(v));
  }
  const cacheKey = `oa:${path}?${qs.toString()}`;
  const hit = cacheGet<T>(cacheKey);
  if (hit !== undefined) return { data: hit, cached: true };

  const keyed = bag.has("openalex");
  if (kind !== "single" && !canSpend(kind, keyed)) {
    throw new BudgetExceededError(
      keyed
        ? "The OpenAlex daily budget cap is reached. Cached data still works. Raise OPENALEX_DAILY_CAP_USD or try again tomorrow (UTC)."
        : "The shared OpenAlex free budget is reached. Add your own free OpenAlex key in Settings for $1/day.",
    );
  }
  if (keyed) qs.set("api_key", bag.get("openalex")!);
  const url = `${BASE}${path}?${qs.toString()}`;
  const data = await fetchJson<T>(url, { timeoutMs: 25_000 });
  recordSpend(kind, keyed);
  countCall("openalex");
  cacheSet(cacheKey, data, ttlMs);
  return { data, cached: false };
}

// ---------- institutions ----------

export async function searchInstitutions(bag: KeyBag, query: string, limit = 8): Promise<InstitutionLite[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const { data } = await oaGet<{
    results?: { id: string; display_name: string; country_code?: string | null; ror?: string | null; works_count?: number }[];
  }>(
    bag,
    "/institutions",
    {
      filter: `display_name.search:${q}`,
      sort: "works_count:desc",
      per_page: limit,
      select: "id,display_name,country_code,ror,works_count",
    },
    "list",
    TTL.query,
  );
  return (data.results || []).map((r) => ({
    id: shortId(r.id),
    name: r.display_name,
    country: r.country_code || null,
    ror: r.ror || null,
    worksCount: r.works_count || 0,
  }));
}

export async function getInstitution(bag: KeyBag, id: string): Promise<OaInstitution | null> {
  try {
    const { data } = await oaGet<OaInstitution>(bag, `/institutions/${shortId(id)}`, {}, "single", TTL.single);
    return data || null;
  } catch {
    return null;
  }
}

export async function topInstitutionsForCountry(bag: KeyBag, countryCode: string, limit = 25): Promise<string[]> {
  const { data } = await oaGet<{ results?: { id: string }[] }>(
    bag,
    "/institutions",
    {
      filter: `country_code:${countryCode}`,
      sort: "works_count:desc",
      per_page: limit,
      select: "id",
    },
    "list",
    TTL.query,
  );
  return (data.results || []).map((r) => shortId(r.id));
}

// ---------- authors ----------

export async function getAuthor(bag: KeyBag, id: string): Promise<OaAuthor | null> {
  try {
    const { data } = await oaGet<OaAuthor>(bag, `/authors/${shortId(id)}`, {}, "single", TTL.single);
    return data || null;
  } catch {
    return null;
  }
}

// ---------- works ----------

const WORK_SELECT =
  "id,doi,title,display_name,publication_date,publication_year,type,primary_location,open_access,cited_by_count,authorships,topics,funders,awards";

export async function listWorks(
  bag: KeyBag,
  params: Params,
  ttlMs: number = TTL.single,
): Promise<{ results: OaWork[]; count: number; cached: boolean }> {
  const { data, cached } = await oaGet<{ meta?: { count?: number }; results?: OaWork[] }>(
    bag,
    "/works",
    { ...params, select: WORK_SELECT },
    "list",
    ttlMs,
  );
  return { results: data.results || [], count: data.meta?.count || 0, cached };
}

export function toWorkLite(work: OaWork, authorId?: string): WorkLite {
  const authorships = work.authorships || [];
  const mine = authorId ? authorships.find((a) => shortId(a.author?.id) === shortId(authorId)) : undefined;
  const isLast =
    mine?.author_position === "last" ||
    (Boolean(authorId) && authorships.length > 0 && shortId(authorships[authorships.length - 1]?.author?.id) === shortId(authorId));
  const isCorresponding = Boolean(mine?.is_corresponding);
  const title = work.title || work.display_name || "Untitled work";
  const doi = doiUrl(work.doi);
  const venue = work.primary_location?.source?.display_name || null;
  return {
    id: work.id,
    title,
    date: work.publication_date || null,
    year: work.publication_year || (work.publication_date ? Number(work.publication_date.slice(0, 4)) : null),
    venue,
    type: work.type || null,
    citedBy: work.cited_by_count || 0,
    doi,
    url: doi || work.primary_location?.landing_page_url || work.id,
    oaUrl: work.open_access?.oa_url || work.primary_location?.pdf_url || null,
    isLastAuthor: isLast,
    isCorresponding,
    funders: (work.funders || []).map((f) => f.display_name || "").filter(Boolean),
    awards: (work.awards || [])
      .map((a) => a.display_name || a.funder_display_name || "")
      .filter(Boolean),
  };
}

// ---------- topics ----------

function mapTopic(t: {
  id: string;
  display_name?: string;
  subfield?: { id?: string; display_name?: string } | null;
  field?: { id?: string; display_name?: string } | null;
  domain?: { id?: string; display_name?: string } | null;
}): TopicNode {
  return {
    id: shortId(t.id),
    name: t.display_name || "Topic",
    subfieldId: shortId(t.subfield?.id),
    subfieldName: t.subfield?.display_name,
    fieldId: shortId(t.field?.id),
    fieldName: t.field?.display_name,
    domainId: shortId(t.domain?.id),
    domainName: t.domain?.display_name,
  };
}

export async function getTopicsBySubfield(bag: KeyBag, subfieldId: string): Promise<TopicNode[]> {
  const { data } = await oaGet<{ results?: Parameters<typeof mapTopic>[0][] }>(
    bag,
    "/topics",
    {
      filter: `subfield.id:${shortId(subfieldId)}`,
      per_page: 200,
      select: "id,display_name,subfield,field,domain",
    },
    "list",
    TTL.taxonomy,
  );
  return (data.results || []).map(mapTopic).sort((a, b) => a.name.localeCompare(b.name));
}

export async function searchTopics(bag: KeyBag, text: string, limit = 3): Promise<TopicNode[]> {
  const clean = text.trim();
  if (clean.length < 2) return [];
  const { data } = await oaGet<{ results?: Parameters<typeof mapTopic>[0][] }>(
    bag,
    "/topics",
    {
      filter: `display_name.search:${clean}`,
      per_page: limit,
      select: "id,display_name,subfield,field,domain",
    },
    "list",
    TTL.query,
  );
  return (data.results || []).map(mapTopic);
}
