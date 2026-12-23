// Search orchestration: filters -> OpenAlex works -> authors -> scores.

import type {
  ActivitySignals,
  MatchReason,
  SearchFilters,
  SearchMeta,
  SearchResult,
} from "@/lib/types";
import { cacheGet, cacheSet } from "./cache";
import { countCall, openAlexBudget } from "./budget";
import type { KeyBag } from "./keys";
import {
  BudgetExceededError,
  getAuthor,
  listWorks,
  searchTopics,
  topInstitutionsForCountry,
  type OaAuthor,
  type OaWork,
} from "./openalex";
import { activityScore, fundingScore } from "./score";
import { clamp, daysSince, shortId, uniqueStrings } from "./util";

const SEARCH_TTL = 24 * 3600_000;

const STOPWORDS = new Set([
  "the", "and", "for", "with", "from", "that", "this", "using", "based", "study", "analysis", "research",
  "their", "have", "been", "into", "over", "under", "between", "through", "toward", "towards", "among",
  "after", "before", "during", "without", "within", "across", "about", "which", "were", "what", "when",
  "where", "will", "also", "more", "most", "such", "than", "then", "they", "them", "some", "many", "very",
  "best", "novel", "approach", "approaches", "method", "methods", "results", "paper", "review", "case",
  "new", "are", "was", "has", "its", "our", "your", "you", "can", "how", "why", "who", "not", "but",
  "all", "any", "may", "via", "use", "used", "uses", "two", "one", "three", "among", "other", "these",
  "those", "under", "well", "high", "low", "large", "data", "model", "models", "system", "systems",
  "of", "in", "on", "to", "or", "is", "at", "by", "as", "an", "be", "do", "it", "we", "my", "if", "so",
]);

const SHORT_KEEP = new Set(["ai", "ml", "nl", "cv", "vr", "ar", "hci", "rna", "dna", "gis", "iot", "5g", "6g"]);

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => (t.length >= 3 || SHORT_KEEP.has(t)) && !STOPWORDS.has(t) && !/^\d+$/.test(t));
}

type Agg = {
  id: string;
  name: string;
  orcid: string | null;
  institutionId: string | null;
  institution: string | null;
  country: string | null;
  lastDate: string | null;
  works12m: number;
  works24m: number;
  lastOrCorr: boolean;
  coauthors: Set<string>;
  fundedWorks: number;
  fundedWorks12m: number;
  fundedYears: Set<number>;
  funders: Set<string>;
  awards: Set<string>;
  leadOnFunded: boolean;
  preprints12m: number;
  titles: string[];
  topics: Map<string, number>;
  score: number;
};

function isoMonthsAgo(months: number): string {
  const d = new Date();
  d.setUTCMonth(d.getUTCMonth() - months);
  return d.toISOString().slice(0, 10);
}

function seniorityFor(
  author: OaAuthor | null,
  agg: Agg,
  currentYear: number,
): { label: SearchResult["seniority"]; firstYear: number | null } {
  let firstYear: number | null = null;
  if (author) {
    for (const c of author.counts_by_year || []) {
      if (c.year && (c.works_count || 0) > 0) firstYear = firstYear == null ? c.year : Math.min(firstYear, c.year);
    }
    for (const aff of author.affiliations || []) {
      for (const y of aff.years || []) {
        if (y) firstYear = firstYear == null ? y : Math.min(firstYear, y);
      }
    }
  }
  const worksCount = author?.works_count ?? agg.works24m;
  let label: SearchResult["seniority"] = "Unknown";
  if (firstYear != null) {
    const span = currentYear - firstYear;
    if (span <= 9 && worksCount < 60) label = "Early career";
    else if (span <= 22) label = "Established";
    else label = "Senior";
  } else if (worksCount > 0) {
    label = worksCount < 20 ? "Early career" : worksCount < 100 ? "Established" : "Senior";
  }
  return { label, firstYear };
}

type WeightedTokens = Map<string, number>;

function buildMatchTokens(match: NonNullable<SearchFilters["match"]>): WeightedTokens {
  const out: WeightedTokens = new Map();
  const add = (text: string | undefined, weight: number) => {
    if (!text) return;
    for (const tok of tokenize(text)) {
      out.set(tok, Math.max(out.get(tok) || 0, weight));
    }
  };
  for (const k of match.keywords || []) add(k, 3);
  for (const k of match.interests || []) add(k, 3);
  for (const k of match.methods || []) add(k, 2);
  for (const p of match.publications || []) add(p, 1);
  add(match.summary, 1);
  return out;
}

function buildMatchReasons(
  match: NonNullable<SearchFilters["match"]>,
  tokens: WeightedTokens,
  topics: { name: string }[],
  titles: string[],
): { score: number; reasons: MatchReason[] } {
  const reasons: MatchReason[] = [];
  let score = 0;

  // Shared topics
  for (const topic of topics) {
    const overlap = tokenize(topic.name).filter((t) => tokens.has(t));
    if (overlap.length) {
      score += overlap.reduce((s, t) => s + (tokens.get(t) || 0), 0);
      if (reasons.length < 2) {
        reasons.push({ label: "Shared topic", detail: `${topic.name} (${overlap.slice(0, 3).join(", ")})` });
      }
    }
  }

  // Shared keywords directly from the CV/profile
  const profTokens = new Set<string>();
  for (const topic of topics) tokenize(topic.name).forEach((t) => profTokens.add(t));
  for (const title of titles) tokenize(title).forEach((t) => profTokens.add(t));
  const keywordHits = uniqueStrings([...(match.keywords || []), ...(match.interests || [])])
    .map((k) => k.trim())
    .filter((k) => k.length >= 2 && k.toLowerCase().split(/\s+/).some((part) => profTokens.has(part) && tokens.has(part)));
  if (keywordHits.length) {
    reasons.push({ label: "Shared keyword", detail: keywordHits.slice(0, 4).join(", ") });
  }

  // Shared words in recent paper titles
  const titleHits = new Map<string, number>();
  for (const title of titles) {
    for (const tok of tokenize(title)) {
      const w = tokens.get(tok);
      if (w) {
        titleHits.set(tok, Math.max(titleHits.get(tok) || 0, w));
      }
    }
  }
  const topTitleHits = [...titleHits.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  if (topTitleHits.length) {
    score += topTitleHits.reduce((s, [, w]) => s + w, 0);
    reasons.push({ label: "Shared words in recent papers", detail: topTitleHits.map(([t]) => t).join(", ") });
  }

  if (!reasons.length) reasons.push({ label: "No strong overlap", detail: "Few shared words with your profile. Check the research fingerprint." });
  return { score, reasons: reasons.slice(0, 4) };
}

export type SearchOutcome = { results: SearchResult[]; meta: SearchMeta };

export async function runSearch(bag: KeyBag, rawFilters: SearchFilters): Promise<SearchOutcome> {
  const started = Date.now();
  const keyed = bag.has("openalex");
  const notes: string[] = [];

  const filters: SearchFilters = {
    keyword: (rawFilters.keyword || "").trim().replace(/[,:|]/g, " ").replace(/\s+/g, " ").slice(0, 160),
    institutionIds: uniqueStrings((rawFilters.institutionIds || []).map(shortId)).slice(0, 60),
    countryCodes: uniqueStrings((rawFilters.countryCodes || []).map((c) => c.toUpperCase())).slice(0, 6),
    domainIds: uniqueStrings((rawFilters.domainIds || []).map(shortId)).slice(0, 10),
    fieldIds: uniqueStrings((rawFilters.fieldIds || []).map(shortId)).slice(0, 20),
    subfieldIds: uniqueStrings((rawFilters.subfieldIds || []).map(shortId)).slice(0, 30),
    topicIds: uniqueStrings((rawFilters.topicIds || []).map(shortId)).slice(0, 20),
    recencyMonths: [0, 3, 6, 12, 24].includes(Number(rawFilters.recencyMonths))
      ? (Number(rawFilters.recencyMonths) as SearchFilters["recencyMonths"])
      : 0,
    seniority: rawFilters.seniority || "any",
    minHIndex: Math.max(0, Math.min(200, Number(rawFilters.minHIndex) || 0)),
    minCitations: Math.max(0, Number(rawFilters.minCitations) || 0),
    funding: rawFilters.funding || "any",
    sort: rawFilters.sort,
    limit: clamp(Math.round(Number(rawFilters.limit) || 24), 6, 50),
    match: rawFilters.match,
  };

  const hasMatch = Boolean(filters.match && (filters.match.keywords?.length || filters.match.interests?.length || filters.match.summary));
  const cacheKey = `search:v3:${JSON.stringify(filters)}`;
  const cachedHit = cacheGet<SearchOutcome>(cacheKey);
  if (cachedHit) {
    countCall("search-cache");
    return {
      results: cachedHit.results,
      meta: { ...cachedHit.meta, cached: true, budget: openAlexBudget(keyed) },
    };
  }

  const hasScope =
    Boolean(filters.keyword) ||
    (filters.institutionIds?.length || 0) > 0 ||
    (filters.countryCodes?.length || 0) > 0 ||
    (filters.domainIds?.length || 0) > 0 ||
    (filters.fieldIds?.length || 0) > 0 ||
    (filters.subfieldIds?.length || 0) > 0 ||
    (filters.topicIds?.length || 0) > 0;
  if (!hasScope) {
    throw new Error("Add a university, country, research area, topic, or keyword to start a search.");
  }

  // Resolve country codes to their largest institutions.
  const instIds: string[] = [...(filters.institutionIds || [])];
  for (const code of filters.countryCodes || []) {
    try {
      const ids = await topInstitutionsForCountry(bag, code, 25);
      instIds.push(...ids);
      if (!ids.length) notes.push(`No institutions found for country code ${code}.`);
    } catch (err) {
      if (err instanceof BudgetExceededError) throw err;
      notes.push(`Could not load institutions for ${code}.`);
    }
  }
  const institutionIds = uniqueStrings(instIds).slice(0, 160);

  // Build the works filter. 24 months is the base activity window.
  const filterParts: string[] = [`from_publication_date:${isoMonthsAgo(24)}`];
  if (institutionIds.length) filterParts.push(`institutions.id:${institutionIds.join("|")}`);
  if (filters.topicIds?.length) filterParts.push(`topics.id:${filters.topicIds.join("|")}`);
  else if (filters.subfieldIds?.length) filterParts.push(`topics.subfield.id:${filters.subfieldIds.join("|")}`);
  else if (filters.fieldIds?.length) filterParts.push(`topics.field.id:${filters.fieldIds.join("|")}`);
  else if (filters.domainIds?.length) filterParts.push(`topics.domain.id:${filters.domainIds.join("|")}`);
  if (filters.keyword) filterParts.push(`title_and_abstract.search:${filters.keyword}`);

  const strict =
    Boolean(filters.keyword) ||
    Boolean(filters.recencyMonths && filters.recencyMonths < 24) ||
    (filters.seniority && filters.seniority !== "any") ||
    Boolean(filters.minHIndex) ||
    Boolean(filters.minCitations) ||
    Boolean(filters.funding && filters.funding !== "any");
  const pages = strict ? 3 : 2;

  const worksMap = new Map<string, OaWork>();
  for (let page = 1; page <= pages; page += 1) {
    try {
      const { results } = await listWorks(bag, {
        filter: filterParts.join(","),
        sort: "publication_date:desc",
        per_page: 100,
        page,
      });
      for (const w of results) worksMap.set(w.id, w);
      if (results.length < 100) break;
    } catch (err) {
      if (err instanceof BudgetExceededError) {
        if (worksMap.size === 0) throw err;
        notes.push("OpenAlex budget cap hit while loading more pages. Results use pages already loaded.");
        break;
      }
      if (page === 1) throw err;
      notes.push("A later works page failed to load. Results use pages already loaded.");
      break;
    }
  }
  const works = [...worksMap.values()];
  if (!works.length) {
    const meta: SearchMeta = {
      budget: openAlexBudget(keyed),
      worksScanned: 0,
      authorsFound: 0,
      cached: false,
      durationMs: Date.now() - started,
      notes: [...notes, "No works matched these filters in the last 24 months. Try a wider area or remove the keyword."],
    };
    return { results: [], meta };
  }

  // Aggregate signals per author from the scanned works.
  const aggs = new Map<string, Agg>();
  for (const w of works) {
    const authorships = w.authorships || [];
    const pubDays = daysSince(w.publication_date);
    const year = w.publication_year || (w.publication_date ? Number(w.publication_date.slice(0, 4)) : null);
    const funderNames = uniqueStrings((w.funders || []).map((f) => f.display_name));
    const awardNames = uniqueStrings([
      ...(w.awards || []).map((a) => a.display_name),
      ...(w.awards || []).map((a) => a.funder_display_name),
    ]);
    const funded = funderNames.length > 0 || awardNames.length > 0;
    const title = w.title || w.display_name || "";
    const ids = authorships.map((a) => shortId(a.author?.id)).filter(Boolean);
    for (let i = 0; i < authorships.length; i += 1) {
      const a = authorships[i];
      const id = shortId(a.author?.id);
      if (!id) continue;
      let agg = aggs.get(id);
      if (!agg) {
        agg = {
          id,
          name: a.author?.display_name || "Unknown author",
          orcid: a.author?.orcid || null,
          institutionId: null,
          institution: null,
          country: null,
          lastDate: null,
          works12m: 0,
          works24m: 0,
          lastOrCorr: false,
          coauthors: new Set(),
          fundedWorks: 0,
          fundedWorks12m: 0,
          fundedYears: new Set(),
          funders: new Set(),
          awards: new Set(),
          leadOnFunded: false,
          preprints12m: 0,
          titles: [],
          topics: new Map(),
          score: 0,
        };
        aggs.set(id, agg);
      }
      if (a.author?.display_name) agg.name = a.author.display_name;
      if (!agg.orcid && a.author?.orcid) agg.orcid = a.author.orcid;
      const inst = a.institutions?.[0];
      if (!agg.institutionId && inst?.id) {
        agg.institutionId = shortId(inst.id);
        agg.institution = inst.display_name || null;
        agg.country = inst.country_code || null;
      }
      agg.works24m += 1;
      if (pubDays != null && pubDays <= 365) agg.works12m += 1;
      if (w.publication_date && (!agg.lastDate || w.publication_date > agg.lastDate)) agg.lastDate = w.publication_date;
      const isLast = a.author_position === "last" || i === authorships.length - 1;
      const isCorr = Boolean(a.is_corresponding);
      if (isLast || isCorr) agg.lastOrCorr = true;
      if (funded) {
        agg.fundedWorks += 1;
        funderNames.forEach((n) => agg.funders.add(n.toLowerCase()));
        awardNames.forEach((n) => agg.awards.add(n.toLowerCase()));
        if (year) agg.fundedYears.add(year);
        if (pubDays != null && pubDays <= 365) agg.fundedWorks12m += 1;
        if (isLast || isCorr) agg.leadOnFunded = true;
      }
      if (w.type === "preprint" && pubDays != null && pubDays <= 365) agg.preprints12m += 1;
      if (title && agg.titles.length < 20) agg.titles.push(title);
      for (const t of w.topics || []) {
        if (t.display_name) agg.topics.set(t.display_name, (agg.topics.get(t.display_name) || 0) + 1);
      }
      for (const otherId of ids) {
        if (otherId !== id) agg.coauthors.add(otherId);
      }
    }
  }

  const matchTokens = filters.match ? buildMatchTokens(filters.match) : null;
  // When the search is scoped to institutions (picked or from a country), keep only
  // authors whose work lists that institution. This removes co-authors from other places.
  const institutionSet = new Set(institutionIds);

  // Pre-rank candidates before fetching author records (single lookups are free).
  for (const agg of aggs.values()) {
    if (institutionSet.size > 0 && !(agg.institutionId && institutionSet.has(agg.institutionId))) continue;
    let pre = agg.works24m + agg.fundedWorks * 1.5 + (agg.lastOrCorr ? 2 : 0) + (agg.orcid ? 0.5 : 0);
    if (matchTokens) {
      const topicNames = [...agg.topics.keys()];
      let m = 0;
      for (const name of topicNames) for (const tok of tokenize(name)) if (matchTokens.has(tok)) m += matchTokens.get(tok) || 0;
      for (const title of agg.titles) for (const tok of tokenize(title)) if (matchTokens.has(tok)) m += (matchTokens.get(tok) || 0) * 0.5;
      agg.score = m;
      pre += m * 2;
    }
    agg.score = agg.score || pre;
    (agg as Agg & { pre?: number }).pre = pre;
  }

  const candidates = [...aggs.values()]
    .filter((agg) => !institutionSet.size || (agg.institutionId != null && institutionSet.has(agg.institutionId)))
    .sort((a, b) => (((b as Agg & { pre?: number }).pre || 0) - ((a as Agg & { pre?: number }).pre || 0)))
    .slice(0, clamp((filters.limit || 24) * 2, 30, 48));

  const currentYear = new Date().getFullYear();
  const recencyCutoff = filters.recencyMonths && filters.recencyMonths > 0 ? filters.recencyMonths * 30.44 : null;
  const results: SearchResult[] = [];

  // Fetch author records with small concurrency (single-entity lookups are free).
  const { mapLimit } = await import("./http");
  const authors = await mapLimit(candidates, 5, async (agg) => {
    try {
      return await getAuthor(bag, agg.id);
    } catch {
      return null;
    }
  });

  for (let i = 0; i < candidates.length; i += 1) {
    const agg = candidates[i];
    const author = authors[i];
    const { label: seniority, firstYear } = seniorityFor(author, agg, currentYear);

    const recentDays = daysSince(agg.lastDate);
    if (recencyCutoff != null && (recentDays == null || recentDays > recencyCutoff)) continue;
    if (filters.seniority && filters.seniority !== "any") {
      const want = filters.seniority === "early" ? "Early career" : filters.seniority === "established" ? "Established" : "Senior";
      if (seniority !== want) continue;
    }
    const hIndex = author?.summary_stats?.h_index || 0;
    const citedBy = author?.cited_by_count || 0;
    if (filters.minHIndex && hIndex < filters.minHIndex) continue;
    if (filters.minCitations && citedBy < filters.minCitations) continue;
    if (filters.funding === "funded" && agg.fundedWorks === 0) continue;
    if (filters.funding === "funded12m" && agg.fundedWorks12m === 0) continue;

    const inst = author?.last_known_institutions?.[0];
    const institution = inst?.display_name || agg.institution || null;
    const institutionId = shortId(inst?.id) || agg.institutionId || null;
    const country = inst?.country_code || agg.country || null;
    if (institutionSet.size > 0 && !(institutionId && institutionSet.has(institutionId))) continue;

    const authorTopics = [...(author?.topics || [])]
      .filter((t) => t.display_name)
      .sort((a, b) => (b.count || b.score || 0) - (a.count || a.score || 0))
      .slice(0, 3)
      .map((t) => ({ id: shortId(t.id), name: t.display_name || "", score: t.count }));
    const topics = authorTopics.length
      ? authorTopics
      : [...agg.topics.entries()]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 3)
          .map(([name, count]) => ({ id: "", name, score: count }));

    const signals: ActivitySignals = {
      lastPublicationDate: agg.lastDate,
      works12m: agg.works12m,
      works24m: agg.works24m,
      recentLastOrCorresponding: agg.lastOrCorr,
      newCoauthors24m: agg.coauthors.size,
      preprints12m: agg.preprints12m,
      sources: [],
    };
    const distinctFunders = agg.funders.size + agg.awards.size;
    const awardsCount = author?.awards_count || 0;
    const activity = activityScore(signals, [], agg.fundedWorks12m > 0, agg.fundedWorks > 0);
    const funding = fundingScore({
      fundedWorks5y: agg.fundedWorks,
      distinctFunders,
      fundedYears: agg.fundedYears.size,
      leadOnFunded: agg.leadOnFunded,
      awardsCount,
      grants: [],
    });

    let matchReasons: MatchReason[] | undefined;
    let matchScore = 0;
    if (filters.match && matchTokens) {
      const built = buildMatchReasons(filters.match, matchTokens, topics, agg.titles);
      matchReasons = built.reasons;
      matchScore = built.score;
    }

    const result: SearchResult & { matchScore?: number } = {
      id: agg.id,
      name: author?.display_name || agg.name,
      orcid: author?.orcid || agg.orcid || null,
      institution,
      institutionId,
      country,
      worksCount: author?.works_count || agg.works24m,
      citedBy,
      hIndex,
      seniority,
      firstYear,
      topics,
      lastPublicationDate: agg.lastDate,
      works12m: agg.works12m,
      works24m: agg.works24m,
      lastOrCorresponding: agg.lastOrCorr,
      fundedWorks: agg.fundedWorks,
      distinctFunders,
      awardsCount,
      activity,
      funding,
      matchReasons,
      matchScore,
    };
    results.push(result);
  }

  const sortKey = filters.sort || (hasMatch ? "match" : "activity");
  const byDate = (a: SearchResult, b: SearchResult) => (b.lastPublicationDate || "").localeCompare(a.lastPublicationDate || "");
  if (sortKey === "match") {
    results.sort((a, b) => ((b as SearchResult & { matchScore?: number }).matchScore || 0) - ((a as SearchResult & { matchScore?: number }).matchScore || 0) || b.activity.score - a.activity.score);
  } else if (sortKey === "funding") {
    results.sort((a, b) => b.funding.score - a.funding.score || b.activity.score - a.activity.score);
  } else if (sortKey === "citations") {
    results.sort((a, b) => b.citedBy - a.citedBy);
  } else if (sortKey === "newest") {
    results.sort(byDate);
  } else {
    results.sort((a, b) => b.activity.score - a.activity.score || b.funding.score - a.funding.score);
  }

  const trimmed = results.slice(0, filters.limit || 24).map((r) => {
    const copy = { ...r } as SearchResult & { matchScore?: number };
    delete copy.matchScore;
    return copy;
  });

  if (!trimmed.length) {
    notes.push("Authors were found, but none passed the extra filters. Try lower minimums or a wider recency window.");
  }

  const meta: SearchMeta = {
    budget: openAlexBudget(keyed),
    worksScanned: works.length,
    authorsFound: aggs.size,
    cached: false,
    durationMs: Date.now() - started,
    notes,
  };
  cacheSet(cacheKey, { results: trimmed, meta }, SEARCH_TTL);
  return { results: trimmed, meta };
}

export async function resolveMatchTopics(
  bag: KeyBag,
  match: NonNullable<SearchFilters["match"]>,
): Promise<{ topicIds: string[]; chosen: { id: string; name: string; keyword: string }[]; notes: string[] }> {
  const terms = uniqueStrings([...(match.keywords || []), ...(match.interests || [])]).slice(0, 5);
  const chosen: { id: string; name: string; keyword: string }[] = [];
  const notes: string[] = [];
  for (const term of terms) {
    try {
      const topics = await searchTopics(bag, term, 1);
      const t = topics[0];
      if (t && !chosen.some((c) => c.id === t.id)) {
        chosen.push({ id: t.id, name: t.name, keyword: term });
      }
    } catch (err) {
      if (err instanceof BudgetExceededError) {
        notes.push("OpenAlex budget cap hit while mapping CV keywords to topics.");
        break;
      }
      notes.push(`Topic lookup failed for "${term}".`);
    }
  }
  return { topicIds: chosen.map((c) => c.id), chosen, notes };
}

export function matchFromUserProfile(profile: {
  keywords?: string;
  statement?: string;
  cvSummary?: string;
  cvInterests?: string[];
  cvMethods?: string[];
  publications?: { title: string }[];
}): NonNullable<SearchFilters["match"]> {
  const split = (s?: string) =>
    (s || "")
      .split(/[;,•\n]+/)
      .map((x) => x.trim())
      .filter((x) => x.length >= 2)
      .slice(0, 8);
  return {
    keywords: split(profile.keywords),
    interests: (profile.cvInterests || []).slice(0, 8),
    methods: (profile.cvMethods || []).slice(0, 6),
    publications: (profile.publications || []).map((p) => p.title).filter(Boolean).slice(0, 5),
    summary: profile.cvSummary || profile.statement || "",
  };
}
