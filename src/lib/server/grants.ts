// External grant verification: NIH RePORTER, NSF, UKRI GtR v3, CORDIS.

import type { GrantRecord } from "@/lib/types";
import { cacheGet, cacheSet, TTL } from "./cache";
import { countCall } from "./budget";
import { fetchJson, paced } from "./http";
import { monthsUntil, splitName, uniqueStrings } from "./util";

const EU_COUNTRIES = new Set([
  "AT", "BE", "BG", "CY", "CZ", "DE", "DK", "EE", "ES", "FI", "FR", "GR", "HR", "HU", "IE", "IT",
  "LT", "LU", "LV", "MT", "NL", "PL", "PT", "RO", "SE", "SI", "SK", "NO", "CH", "IL", "TR", "RS",
]);

const ORG_STOP = new Set([
  "university", "universite", "universitat", "universita", "universidad", "universiteit", "college",
  "institute", "institution", "national", "school", "department", "faculty", "research", "science",
  "sciences", "technology", "technical", "polytechnic", "hospital", "center", "centre", "academy",
  "of", "the", "and", "for", "at", "in", "de", "la", "del", "und",
]);

function orgTokens(name: string): string[] {
  return name
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3 && !ORG_STOP.has(t));
}

export function orgMatches(orgName: string | null | undefined, institution: string | null | undefined): boolean {
  if (!orgName || !institution) return false;
  const a = orgTokens(orgName);
  const b = orgTokens(institution);
  const setA = new Set(a);
  if (b.some((t) => setA.has(t))) return true;
  const aj = orgName.toLowerCase().replace(/[^a-z]/g, "");
  const bj = institution.toLowerCase().replace(/[^a-z]/g, "");
  if (!aj || !bj) return false;
  return aj.includes(bj) || bj.includes(aj);
}

function piMatches(first: string, last: string, piFirst?: string | null, piLast?: string | null): boolean {
  if (!piLast) return true;
  if (piLast.trim().toLowerCase() !== last.toLowerCase()) return false;
  if (!first) return true;
  if (!piFirst) return true;
  const pf = piFirst.trim().toLowerCase();
  const f = first.trim().toLowerCase();
  return pf === f || pf[0] === f[0];
}

function normDate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const iso = value.match(/^(\d{4}-\d{2}-\d{2})/);
  if (iso) return iso[1];
  const us = value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (us) {
    return `${us[3]}-${us[1].padStart(2, "0")}-${us[2].padStart(2, "0")}`;
  }
  return null;
}

export function grantStatus(start: string | null, end: string | null): { status: GrantRecord["status"]; runwayMonths: number | null } {
  const endMonths = monthsUntil(end);
  if (endMonths != null) {
    if (endMonths > 0) return { status: "active", runwayMonths: endMonths };
    if (-endMonths <= 24) return { status: "recent", runwayMonths: endMonths };
    return { status: "ended", runwayMonths: endMonths };
  }
  const startMonths = monthsUntil(start);
  if (startMonths != null && startMonths > -24) return { status: "recent", runwayMonths: null };
  return { status: "unknown", runwayMonths: null };
}

function makeGrant(input: Omit<GrantRecord, "status" | "runwayMonths"> & { status?: GrantRecord["status"] }): GrantRecord {
  const computed = grantStatus(input.start || null, input.end || null);
  let status = input.status || computed.status;
  if (input.status === "active" && computed.status !== "active") {
    // Respect a stated active status only when the end date agrees or is missing.
    status = computed.status === "unknown" ? "active" : computed.status;
  }
  return { ...input, status, runwayMonths: input.status === "active" && input.end == null ? null : computed.runwayMonths };
}

type NihResult = {
  project_num?: string;
  core_project_num?: string;
  project_title?: string;
  award_amount?: number | null;
  project_start_date?: string;
  project_end_date?: string;
  fiscal_year?: number;
  agency_ic_admin?: { ic_name?: string; name?: string; abbreviation?: string } | string | null;
  organization?: { org_name?: string } | null;
  project_detail_url?: string | null;
  principal_investigators?: { first_name?: string; last_name?: string; is_contact_pi?: boolean }[];
};

async function lookupNih(first: string, last: string, institution: string): Promise<GrantRecord[]> {
  const body = {
    criteria: { pi_names: [{ last_name: last, first_name: first }] },
    offset: 0,
    limit: 50,
    sort_field: "project_end_date",
    sort_order: "desc",
  };
  const data = await paced("nih", 1100, () =>
    fetchJson<{ results?: NihResult[] }>("https://api.reporter.nih.gov/v2/projects/search", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(body),
      timeoutMs: 25_000,
    }),
  );
  countCall("nih");
  const seen = new Map<string, GrantRecord>();
  for (const r of data.results || []) {
    const org = r.organization?.org_name || "";
    if (!orgMatches(org, institution)) continue;
    // The target person can be any listed PI, not only the contact PI.
    const pis = r.principal_investigators || [];
    if (pis.length && !pis.some((pi) => piMatches(first, last, pi.first_name, pi.last_name))) continue;
    const funderRaw = r.agency_ic_admin;
    const funder =
      typeof funderRaw === "string"
        ? funderRaw
        : funderRaw?.ic_name || funderRaw?.name || funderRaw?.abbreviation || "NIH";
    const start = normDate(r.project_start_date);
    const end = normDate(r.project_end_date);
    const computed = grantStatus(start, end);
    const key = r.core_project_num || r.project_num || `${r.project_title}`;
    const amount = typeof r.award_amount === "number" && Number.isFinite(r.award_amount) ? r.award_amount : null;
    const record = makeGrant({
      source: "NIH",
      id: r.project_num || null,
      title: r.project_title || "NIH project",
      funder: `NIH / ${funder}`,
      amount,
      currency: "USD",
      start,
      end,
      status: computed.status,
      role: "PI",
      org,
      url: r.project_detail_url ? r.project_detail_url.replace(/^https:\//, "https://") : null,
    });
    const existing = seen.get(key);
    if (!existing || (record.end || "") > (existing.end || "")) seen.set(key, record);
  }
  return [...seen.values()];
}

type NsfAward = {
  id?: string;
  title?: string;
  awardeeName?: string;
  piFirstName?: string;
  piLastName?: string;
  dateStart?: string;
  dateExpires?: string;
  startDate?: string;
  expDate?: string;
  estimatedTotalAmt?: string | number;
  fundsObligatedAmt?: string | number;
  fundProgramName?: string;
  agency?: string;
};

function num(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

async function lookupNsf(first: string, last: string, institution: string): Promise<GrantRecord[]> {
  const qs = new URLSearchParams({
    piLastName: last,
    piFirstName: first,
    rpp: "25",
  });
  const data = await paced("nsf", 1100, () =>
    fetchJson<{ response?: { award?: NsfAward[] } }>(`https://api.nsf.gov/services/v1/awards.json?${qs.toString()}`, {
      timeoutMs: 25_000,
    }),
  );
  countCall("nsf");
  const awards = data.response?.award || [];
  const out: GrantRecord[] = [];
  for (const a of awards) {
    if (!orgMatches(a.awardeeName, institution)) continue;
    if (a.piLastName && !piMatches(first, last, a.piFirstName, a.piLastName)) continue;
    const start = normDate(a.dateStart || a.startDate);
    const end = normDate(a.dateExpires || a.expDate);
    out.push(
      makeGrant({
        source: "NSF",
        id: a.id || null,
        title: a.title || "NSF award",
        funder: a.agency || (a.fundProgramName ? `NSF (${a.fundProgramName})` : "U.S. National Science Foundation"),
        amount: num(a.fundsObligatedAmt) ?? num(a.estimatedTotalAmt),
        currency: "USD",
        start,
        end,
        role: "PI",
        org: a.awardeeName || null,
        url: a.id ? `https://www.nsf.gov/awardsearch/showAward?AWD_ID=${encodeURIComponent(a.id)}` : null,
      }),
    );
  }
  return out;
}

type GtrItem = {
  id?: string;
  projectTitle?: string;
  fundingOrgName?: string;
  fundingOrgLongName?: string;
  leadOrgName?: string;
  totalGrantValue?: number | null;
  startDate?: string;
  endDate?: string;
  projectStatus?: string;
  grantRefNumber?: string;
  uiPath?: string;
};

async function lookupUkri(first: string, last: string, institution: string): Promise<GrantRecord[]> {
  const qs = new URLSearchParams({ query: `${first} ${last}`, pageSize: "30" });
  const data = await paced("ukri", 600, () =>
    fetchJson<{ awardList?: { awardListItem?: GtrItem }[] }>(`https://gtr.ukri.org/api/v3/awards?${qs.toString()}`, {
      timeoutMs: 25_000,
    }),
  );
  countCall("ukri");
  const out: GrantRecord[] = [];
  for (const wrapped of data.awardList || []) {
    const it = wrapped.awardListItem;
    if (!it || !it.projectTitle) continue;
    if (it.leadOrgName && !orgMatches(it.leadOrgName, institution)) continue;
    const start = normDate(it.startDate);
    const end = normDate(it.endDate);
    const computed = grantStatus(start, end);
    const isActive = (it.projectStatus || "").toLowerCase() === "active" && computed.status !== "ended";
    out.push(
      makeGrant({
        source: "UKRI",
        id: it.grantRefNumber || it.id || null,
        title: it.projectTitle,
        funder: it.fundingOrgName || it.fundingOrgLongName || "UKRI",
        amount: typeof it.totalGrantValue === "number" ? it.totalGrantValue : null,
        currency: "GBP",
        start,
        end,
        status: isActive ? "active" : computed.status,
        role: "PI / lead organisation",
        org: it.leadOrgName || null,
        url: it.uiPath ? `https://gtr.ukri.org${it.uiPath}` : it.id ? `https://gtr.ukri.org/find-research-and-innovation/project/${it.id}` : null,
      }),
    );
  }
  return out;
}

async function lookupCordis(first: string, last: string, institution: string): Promise<GrantRecord[]> {
  const instWord = orgTokens(institution)[0] || "";
  const terms = [`"${last}"`, instWord ? `"${instWord}"` : ""].filter(Boolean);
  // Avoid overly broad queries (common names) and keep the request small.
  if (!terms.length || last.length < 3) return [];
  const q = `contenttype='project' AND ${terms.join(" AND ")}`;
  const url = `https://cordis.europa.eu/search?format=json&contenttype=project&q=${encodeURIComponent(q)}&num=10`;
  const data = await paced("cordis", 900, () =>
    fetchJson<{ content?: { hits?: { source?: Record<string, unknown> }[] } }>(url, {
      headers: { "user-agent": "Mozilla/5.0 (compatible; FindSupervisors/0.1)", accept: "application/json" },
      timeoutMs: 25_000,
    }),
  );
  countCall("cordis");
  const hits = data.content?.hits || [];
  const out: GrantRecord[] = [];
  const seen = new Set<string>();
  for (const hit of hits) {
    const s = hit.source || {};
    const rcn = s.rcn ? String(s.rcn) : "";
    if (!rcn || seen.has(rcn)) continue;
    seen.add(rcn);
    const title = typeof s.title === "string" ? s.title : typeof s.acronym === "string" ? s.acronym : "";
    if (!title) continue;
    const start = normDate(s.startDate);
    const end = normDate(s.endDate);
    const computed = grantStatus(start, end);
    const amountRaw = s.ecMaxContribution ?? s.totalCost;
    const amount = typeof amountRaw === "number" ? amountRaw : num(amountRaw);
    out.push(
      makeGrant({
        source: "CORDIS",
        id: rcn,
        title,
        funder: "European Commission (CORDIS)",
        amount,
        currency: "EUR",
        start,
        end,
        status: computed.status,
        role: "Project participant (name match)",
        org: null,
        url: `https://cordis.europa.eu/project/id/${rcn}`,
      }),
    );
    if (out.length >= 5) break;
  }
  return out;
}

export type GrantsResult = { grants: GrantRecord[]; notes: string[] };

export async function findGrants(
  input: { name: string; institution?: string | null; countryCode?: string | null },
  opts?: { skipCache?: boolean },
): Promise<GrantsResult> {
  const name = (input.name || "").trim();
  const institution = (input.institution || "").trim();
  const country = (input.countryCode || "").toUpperCase();
  const notes: string[] = [];
  if (!name || name.split(" ").length < 2) {
    return { grants: [], notes: ["Grant check needs a full name."] };
  }
  if (!institution) {
    return { grants: [], notes: ["Grant check skipped: institution is unknown, so name matches cannot be verified."] };
  }

  const cacheKey = `grants:v2:${name.toLowerCase()}|${institution.toLowerCase()}|${country}`;
  if (!opts?.skipCache) {
    const hit = cacheGet<GrantsResult>(cacheKey);
    if (hit) return hit;
  }

  const { first, last } = splitName(name);
  const jobs: { label: string; run: () => Promise<GrantRecord[]> }[] = [];
  if (country === "US") {
    jobs.push({ label: "NIH", run: () => lookupNih(first, last, institution) });
    jobs.push({ label: "NSF", run: () => lookupNsf(first, last, institution) });
  } else if (country === "GB") {
    jobs.push({ label: "UKRI", run: () => lookupUkri(first, last, institution) });
  } else if (EU_COUNTRIES.has(country)) {
    jobs.push({ label: "CORDIS", run: () => lookupCordis(first, last, institution) });
  } else {
    notes.push(
      country
        ? `No public grant API is wired for ${country}. OpenAlex paper funding and funder names are still shown. Check the university's grant pages manually.`
        : "Country unknown, so external grant checks were skipped.",
    );
  }

  const settled = await Promise.allSettled(jobs.map((j) => j.run()));
  const all: GrantRecord[] = [];
  settled.forEach((res, i) => {
    if (res.status === "fulfilled") {
      all.push(...res.value);
    } else {
      const msg = res.reason instanceof Error ? res.reason.message : "lookup failed";
      notes.push(`${jobs[i].label} lookup failed: ${msg}`);
    }
  });

  // Prefer grants for the right person; drop "unknown" endings only if there are better records.
  const order: Record<GrantRecord["status"], number> = { active: 0, recent: 1, unknown: 2, ended: 3 };
  const deduped = new Map<string, GrantRecord>();
  for (const g of all) {
    const key = `${g.source}:${(g.id || g.title).toLowerCase()}`;
    const existing = deduped.get(key);
    if (!existing || order[g.status] < order[existing.status]) deduped.set(key, g);
  }
  let grants = [...deduped.values()].sort((a, b) => {
    const s = order[a.status] - order[b.status];
    if (s !== 0) return s;
    return (b.end || "").localeCompare(a.end || "");
  });

  // Cap the list, but keep all active and recent ones.
  const important = grants.filter((g) => g.status === "active" || g.status === "recent");
  if (important.length > 12) grants = important.slice(0, 12);
  else grants = [...important, ...grants.filter((g) => g.status !== "active" && g.status !== "recent")].slice(0, 15);

  const result: GrantsResult = { grants: uniqueGrants(grants), notes };
  cacheSet(cacheKey, result, TTL.grants);
  return result;
}

function uniqueGrants(grants: GrantRecord[]): GrantRecord[] {
  return uniqueStrings(grants.map((g) => g.title)).map((title) => grants.find((g) => g.title === title)!).filter(Boolean);
}
