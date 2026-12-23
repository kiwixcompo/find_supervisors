// Professor deep dive: works, topics, grants, activity, scores.

import type { ActivitySignals, Coauthor, ProfessorDetail, WorkLite } from "@/lib/types";
import { cacheGet, cacheSet } from "./cache";
import { openAlexBudget } from "./budget";
import { collectActivity } from "./activity";
import { findGrants } from "./grants";
import type { KeyBag } from "./keys";
import { BudgetExceededError, getAuthor, getInstitution, listWorks, toWorkLite, type OaAuthor, type OaWork } from "./openalex";
import { activityScore, fundingBadge, fundingScore } from "./score";
import { enrichTldrs, fallbackWorksFromS2 } from "./semantic";
import { daysSince, shortId, uniqueStrings } from "./util";

const PROF_TTL = 12 * 3600_000;

function isoMonthsAgo(months: number): string {
  const d = new Date();
  d.setUTCMonth(d.getUTCMonth() - months);
  return d.toISOString().slice(0, 10);
}

function latestOf(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  return a > b ? a : b;
}

function computeSeniority(author: OaAuthor): { label: ProfessorDetail["seniority"]; firstYear: number | null } {
  let firstYear: number | null = null;
  for (const c of author.counts_by_year || []) {
    if (c.year && (c.works_count || 0) > 0) firstYear = firstYear == null ? c.year : Math.min(firstYear, c.year);
  }
  for (const aff of author.affiliations || []) {
    for (const y of aff.years || []) {
      if (y) firstYear = firstYear == null ? y : Math.min(firstYear, y);
    }
  }
  const worksCount = author.works_count || 0;
  let label: ProfessorDetail["seniority"] = "Unknown";
  if (firstYear != null) {
    const span = new Date().getFullYear() - firstYear;
    if (span <= 9 && worksCount < 60) label = "Early career";
    else if (span <= 22) label = "Established";
    else label = "Senior";
  } else if (worksCount > 0) {
    label = worksCount < 20 ? "Early career" : worksCount < 100 ? "Established" : "Senior";
  }
  return { label, firstYear };
}

export async function getProfessorDetail(bag: KeyBag, rawId: string, opts?: { refresh?: boolean }): Promise<ProfessorDetail> {
  const keyed = bag.has("openalex");
  const id = shortId(rawId);
  if (!/^A\d+$/.test(id)) throw new Error("Invalid OpenAlex author ID.");
  const cacheKey = `prof:v2:${id}`;
  if (!opts?.refresh) {
    const hit = cacheGet<ProfessorDetail>(cacheKey);
    if (hit) return { ...hit, budget: openAlexBudget(keyed), cached: true };
  }

  const notes: string[] = [];
  const author = await getAuthor(bag, id);
  if (!author) throw new Error("Author not found in OpenAlex. The ID may be wrong or removed.");

  const inst = author.last_known_institutions?.[0];
  const instId = shortId(inst?.id);
  const institution = inst?.display_name || null;
  const country = inst?.country_code || null;
  const instEntity = instId ? await getInstitution(bag, instId) : null;
  const homepageUrl = instEntity?.homepage_url || null;
  const institutionRor = inst?.ror || instEntity?.ror || null;

  // ---- recent works (last 5 years) ----
  let rawWorks: OaWork[] = [];
  let source: "openalex" | "s2" | "none" = "none";
  try {
    const res = await listWorks(bag, {
      filter: `author.id:${id},from_publication_date:${isoMonthsAgo(60)}`,
      sort: "publication_date:desc",
      per_page: 50,
    });
    rawWorks = res.results;
    source = "openalex";
  } catch (err) {
    if (err instanceof BudgetExceededError) {
      notes.push("OpenAlex daily budget cap reached, so recent papers came from Semantic Scholar.");
    } else {
      notes.push(`OpenAlex works failed: ${err instanceof Error ? err.message : "unknown error"}`);
    }
  }

  let works: WorkLite[] = rawWorks.map((w) => toWorkLite(w, id));
  if (!works.length) {
    const fb = await fallbackWorksFromS2(bag, author.display_name, institution);
    if (fb.length) {
      works = fb;
      source = "s2";
      notes.push("Recent papers loaded from Semantic Scholar (fallback). Last/corresponding author badges are not available there.");
    }
  }
  await enrichTldrs(bag, works);

  // ---- aggregate signals ----
  let lastDate: string | null = null;
  let works12m = 0;
  let works24m = 0;
  let preprints12m = 0;
  let fundedWorks5y = 0;
  let fundedWorks12m = 0;
  let recentLastOrCorr = false;
  let leadOnFunded = false;
  const fundedYears = new Set<number>();
  const funderSet = new Set<string>();
  const awardSet = new Set<string>();
  const recentCoauthors = new Map<string, { name: string; institution: string | null }>();
  const olderCoauthors = new Set<string>();
  const allCoauthors = new Map<string, Coauthor>();

  for (const w of rawWorks) {
    const d = daysSince(w.publication_date);
    if (w.publication_date) lastDate = latestOf(lastDate, w.publication_date);
    if (d != null && d <= 730) works24m += 1;
    if (d != null && d <= 365) works12m += 1;
    if (w.type === "preprint" && d != null && d <= 365) preprints12m += 1;

    const fNames = uniqueStrings((w.funders || []).map((f) => f.display_name));
    const aNames = uniqueStrings([
      ...(w.awards || []).map((a) => a.display_name),
      ...(w.awards || []).map((a) => a.funder_display_name),
    ]);
    const funded = fNames.length > 0 || aNames.length > 0;
    const authorships = w.authorships || [];
    const mineIdx = authorships.findIndex((a) => shortId(a.author?.id) === id);
    const mine = mineIdx >= 0 ? authorships[mineIdx] : undefined;
    const isLast = mine?.author_position === "last" || (mineIdx >= 0 && mineIdx === authorships.length - 1);
    const isCorr = Boolean(mine?.is_corresponding);
    if (d != null && d <= 730 && (isLast || isCorr)) recentLastOrCorr = true;
    if (funded) {
      fundedWorks5y += 1;
      if (d != null && d <= 365) fundedWorks12m += 1;
      fNames.forEach((n) => funderSet.add(n));
      aNames.forEach((n) => awardSet.add(n));
      const year = w.publication_year || (w.publication_date ? Number(w.publication_date.slice(0, 4)) : 0);
      if (year) fundedYears.add(year);
      if (isLast || isCorr) leadOnFunded = true;
    }
    for (const a of authorships) {
      const aid = shortId(a.author?.id);
      if (!aid || aid === id) continue;
      const name = a.author?.display_name || "";
      const instName = a.institutions?.[0]?.display_name || null;
      const entry = allCoauthors.get(aid) || { id: aid, name, institution: instName, works: 0 };
      entry.works += 1;
      if (!entry.institution && instName) entry.institution = instName;
      allCoauthors.set(aid, entry);
      if (d != null && d <= 730) {
        if (!recentCoauthors.has(aid)) recentCoauthors.set(aid, { name, institution: instName });
      } else {
        olderCoauthors.add(aid);
      }
    }
  }

  if (source === "s2") {
    for (const w of works) {
      const d = daysSince(w.date);
      if (w.date) lastDate = latestOf(lastDate, w.date);
      if (d != null && d <= 730) works24m += 1;
      if (d != null && d <= 365) works12m += 1;
      if (w.funders.length) {
        fundedWorks5y += 1;
        if (d != null && d <= 365) fundedWorks12m += 1;
        w.funders.forEach((n) => funderSet.add(n));
        if (w.year) fundedYears.add(w.year);
      }
    }
  }

  const newCoauthors24m = [...recentCoauthors.keys()].filter((cid) => !olderCoauthors.has(cid)).length;

  // ---- external grants and activity (parallel, non-fatal) ----
  const [grantsRes, activityRes] = await Promise.all([
    findGrants({ name: author.display_name, institution, countryCode: country }).catch((err) => ({
      grants: [],
      notes: [`Grant lookup failed: ${err instanceof Error ? err.message : "unknown error"}`],
    })),
    collectActivity(bag, { name: author.display_name, institution }).catch((err) => {
      const emptyActivity: ActivitySignals = {
        lastPublicationDate: null, works12m: 0, works24m: 0, recentLastOrCorresponding: false,
        newCoauthors24m: 0, preprints12m: 0, arxiv: null, bluesky: null, github: null, labPage: null, sources: [],
      };
      return { signals: emptyActivity, notes: [`Activity lookup failed: ${err instanceof Error ? err.message : "unknown error"}`] };
    }),
  ]);
  const grants = grantsRes.grants;
  notes.push(...grantsRes.notes, ...activityRes.notes);

  const signals: ActivitySignals = {
    ...activityRes.signals,
    lastPublicationDate: latestOf(lastDate, activityRes.signals.arxiv?.latest || null),
    works12m,
    works24m,
    recentLastOrCorresponding: recentLastOrCorr,
    newCoauthors24m,
    preprints12m,
  };

  const activity = activityScore(signals, grants, fundedWorks12m > 0, fundedWorks5y > 0);
  const funding = fundingScore({
    fundedWorks5y,
    distinctFunders: funderSet.size + awardSet.size,
    fundedYears: fundedYears.size,
    leadOnFunded,
    awardsCount: author.awards_count || 0,
    grants,
  });
  const badge = fundingBadge({ grants, fundedWorks5y, openAlexAwards: [...awardSet] });

  const topics = [...(author.topics || [])]
    .filter((t) => t.display_name)
    .sort((a, b) => (b.count || b.score || 0) - (a.count || a.score || 0))
    .slice(0, 8)
    .map((t) => ({
      id: shortId(t.id),
      name: t.display_name || "",
      score: t.count,
      subfield: t.subfield?.display_name || null,
      field: t.field?.display_name || null,
    }));

  const institutionNames = uniqueStrings([
    ...(author.last_known_institutions || []).map((i) => i.display_name),
    ...(author.affiliations || []).map((a) => a.institution?.display_name),
  ]);

  const coauthors = [...allCoauthors.values()].sort((a, b) => b.works - a.works).slice(0, 8);
  const { label: seniority, firstYear } = computeSeniority(author);

  const detail: ProfessorDetail = {
    id,
    name: author.display_name,
    orcid: author.orcid || null,
    institution,
    institutions: institutionNames,
    institutionId: instId || null,
    institutionRor,
    country,
    homepageUrl,
    openAlexUrl: author.id,
    worksCount: author.works_count || 0,
    citedBy: author.cited_by_count || 0,
    hIndex: author.summary_stats?.h_index || 0,
    seniority,
    firstYear,
    topics,
    works,
    coauthors,
    signals,
    activity,
    funding,
    grants,
    fundingBadge: badge,
    openAlexFunders: [...funderSet],
    openAlexAwards: [...awardSet],
    notes,
    budget: openAlexBudget(keyed),
    cached: false,
  };
  cacheSet(cacheKey, detail, PROF_TTL);
  return detail;
}
