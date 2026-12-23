// Faculty/lab page discovery (Exa) and reading (Jina Reader or direct fetch).

import { cacheGet, cacheSet, TTL } from "./cache";
import { countCall } from "./budget";
import { fetchJson, fetchText, paced } from "./http";
import type { KeyBag } from "./keys";
import { extractEmails, shortId, splitName, stripHtml, truncate } from "./util";

const SKIP_HOSTS = [
  "linkedin.com", "researchgate.net", "google.com", "twitter.com", "x.com", "facebook.com",
  "youtube.com", "wikipedia.org", "semanticscholar.org", "openalex.org", "orcid.org",
  "ratemyprofessors.com", "indeed.com", "glassdoor.com", "academia.edu", "scopus.com",
  "webofscience.com", "dblp.org", "scholar.archive.org", "loop.frontiersin.org", "mendeley.com",
];

export type ExaResult = { title: string | null; url: string };

export async function exaSearch(bag: KeyBag, query: string, numResults = 6): Promise<ExaResult[] | null> {
  const key = bag.get("exa");
  if (!key) return null;
  const cacheKey = `exa:v1:${query}|${numResults}`;
  const hit = cacheGet<ExaResult[]>(cacheKey);
  if (hit) return hit;
  try {
    const data = await paced("exa", 500, () =>
      fetchJson<{ results?: { title?: string | null; url?: string }[] }>("https://api.exa.ai/search", {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": key },
        body: JSON.stringify({ query, numResults, type: "auto" }),
        timeoutMs: 20_000,
      }),
    );
    countCall("exa");
    const results = (data.results || [])
      .filter((r) => typeof r.url === "string" && /^https?:\/\//.test(r.url!))
      .map((r) => ({ title: r.title || null, url: r.url! }));
    cacheSet(cacheKey, results, TTL.activity);
    return results;
  } catch {
    return null;
  }
}

type PageText = { url: string; text: string };

async function readPage(bag: KeyBag, url: string): Promise<PageText | null> {
  if (!/^https?:\/\//i.test(url)) return null;
  const cacheKey = `page:v1:${url}`;
  const hit = cacheGet<PageText>(cacheKey);
  if (hit) return hit;
  try {
    let text = "";
    const jinaKey = bag.get("jina");
    if (jinaKey) {
      const raw = await paced("jina", 3200, () =>
        fetchText(`https://r.jina.ai/${url}`, {
          headers: { authorization: `Bearer ${jinaKey}`, accept: "text/plain" },
          timeoutMs: 28_000,
        }),
      );
      countCall("jina");
      text = raw;
    } else {
      const html = await paced("web", 400, () =>
        fetchText(url, { headers: { accept: "text/html,application/xhtml+xml" }, timeoutMs: 12_000 }),
      );
      countCall("web");
      text = stripHtml(html);
    }
    if (!text || text.length < 40) return null;
    if (/<\?xml|<rss|<feed/i.test(text.slice(0, 200))) {
      text = stripHtml(text);
    }
    const page: PageText = { url, text: truncate(text, 200_000) };
    cacheSet(cacheKey, page, TTL.activity);
    return page;
  } catch {
    return null;
  }
}

export function institutionTokens(institution: string): string[] {
  const generic = new Set([
    "university", "universite", "universitat", "universita", "universidad", "college", "institute",
    "institution", "national", "school", "department", "faculty", "research", "science", "sciences",
    "technology", "technical", "polytechnic", "hospital", "center", "centre", "academy", "higher",
  ]);
  return institution
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3 && !generic.has(t));
}

export async function findFacultyPageUrls(bag: KeyBag, name: string, institution: string): Promise<{ urls: string[]; note: string | null }> {
  const query = `"${name}" "${institution}" faculty PhD lab group`;
  const results = await exaSearch(bag, query, 6);
  if (!results) {
    return {
      urls: [],
      note: bag.has("exa") ? "Faculty page search failed or is rate limited." : "Add an Exa key in Settings to find faculty and lab pages automatically.",
    };
  }
  const instToks = institutionTokens(institution);
  const lastLower = splitName(name).last.toLowerCase();
  const scored = results
    .filter((r) => !SKIP_HOSTS.some((h) => r.url.toLowerCase().includes(h)) && !/\.pdf($|\?)/i.test(r.url))
    .map((r) => {
      let score = 0;
      let host = "";
      try {
        host = new URL(r.url).hostname.toLowerCase();
      } catch {
        /* ignore */
      }
      const path = r.url.toLowerCase();
      if (instToks.some((t) => host.includes(t) || path.includes(t))) score += 4;
      if (/\.(edu|ac\.uk|edu\.au|ac\.jp|ac\.cn|ac\.in|edu\.sg|ac\.nz|uni-|edu\.hk)(\/|$)/.test(host) || /\.edu\//.test(r.url)) score += 2;
      if ((r.title || "").toLowerCase().includes(lastLower)) score += 2;
      if (/(faculty|people|staff|profile|directory|~|lab|group|team|personal|home)/.test(path)) score += 1;
      return { url: r.url, score };
    })
    .filter((r) => r.score >= 2)
    .sort((a, b) => b.score - a.score);
  return { urls: scored.slice(0, 3).map((s) => s.url), note: null };
}

const RECRUITING: { label: string; re: RegExp }[] = [
  { label: "prospective students", re: /prospective\s+(?:ph\.?d\.?|graduate|doctoral)?\s*students?/i },
  { label: "open funded positions", re: /(?:open|available|funded|vacant)\s+(?:ph\.?d\.?|graduate|doctoral|postgraduate)?\s*(?:positions?|openings?|vacanc(?:y|ies)|studentships?|fellowships?)/i },
  { label: "join our lab/group", re: /join\s+(?:our|the|my)\s+(?:lab|group|team|research group)/i },
  { label: "recruiting students", re: /(?:we are|i am|is)\s+(?:now\s+)?(?:hiring|recruiting|accepting|looking for)\s+(?:new\s+)?(?:motivated\s+|talented\s+|prospective\s+)?(?:ph\.?d\.?|graduate|doctoral)?\s*students?/i },
  { label: "PhD positions/opportunities", re: /(?:ph\.?d\.?|doctoral|graduate)\s+(?:positions?|openings?|opportunities|studentships?)/i },
  { label: "looking for motivated students", re: /looking for\s+(?:highly\s+)?(?:motivated|talented|enthusiastic|curious)\s+(?:students?|candidates?|researchers?)/i },
  { label: "students interested in joining", re: /students?\s+interested\s+in\s+(?:joining|working)/i },
  { label: "apply now/here", re: /apply\s+(?:now|here|to\s+(?:our|the)\s+(?:lab|group|graduate program))/i },
];

const NEGATIVE: { label: string; re: RegExp }[] = [
  { label: "not accepting students", re: /not\s+(?:currently\s+)?(?:accepting|taking|recruiting|looking\s+for)\s+(?:any\s+)?(?:new\s+)?(?:ph\.?d\.?|graduate|doctoral)?\s*students?/i },
  { label: "no open positions", re: /no\s+(?:open|available|funded|current)\s+(?:ph\.?d\.?|graduate|doctoral)?\s*(?:positions?|openings?|vacanc(?:y|ies)|studentships?)/i },
  { label: "not recruiting", re: /not\s+(?:currently\s+)?recruiting/i },
  { label: "on sabbatical", re: /on\s+sabbatical/i },
  { label: "on leave of absence", re: /(?:on|taking)\s+(?:a\s+)?(?:research\s+)?leave\s+of\s+absence/i },
  { label: "professor emeritus/retired", re: /\b(?:professor\s+emerit(?:us|a)|emeritus\s+professor|now\s+retired)\b/i },
];

export type PageScan = {
  url: string | null;
  urlsChecked: string[];
  fetched: boolean;
  recruiting: boolean;
  negative: boolean;
  signals: string[];
  snippet: string | null;
  emails: string[];
  note: string | null;
};

function snippetAround(text: string, index: number): string {
  const start = Math.max(0, index - 90);
  const end = Math.min(text.length, index + 190);
  return `${start > 0 ? "…" : ""}${text.slice(start, end).replace(/\s+/g, " ").trim()}${end < text.length ? "…" : ""}`;
}

export async function scanFacultyPages(bag: KeyBag, name: string, institution: string): Promise<PageScan> {
  const empty: PageScan = {
    url: null, urlsChecked: [], fetched: false, recruiting: false, negative: false,
    signals: [], snippet: null, emails: [], note: null,
  };
  if (!institution) return { ...empty, note: "Institution unknown, so no faculty page search." };
  const { urls, note } = await findFacultyPageUrls(bag, name, institution);
  if (!urls.length) return { ...empty, note };
  const cacheKey = `pagescan:v1:${name}|${institution}`;
  const hit = cacheGet<PageScan>(cacheKey);
  if (hit) return hit;

  type Scored = PageScan & { priority: number };
  const scans: Scored[] = [];
  for (const url of urls) {
    const page = await readPage(bag, url);
    if (!page) continue;
    const text = page.text;
    const instEmails = extractEmails(text, { institutionalOnly: true });
    const signals: string[] = [];
    let firstNeg: RegExpExecArray | null = null;
    for (const p of NEGATIVE) {
      const m = p.re.exec(text);
      if (m) {
        signals.push(p.label);
        if (!firstNeg || m.index < firstNeg.index) firstNeg = m;
      }
    }
    let firstRec: RegExpExecArray | null = null;
    for (const p of RECRUITING) {
      const m = p.re.exec(text);
      if (m) {
        signals.push(p.label);
        if (!firstRec || m.index < firstRec.index) firstRec = m;
      }
    }
    const negative = Boolean(firstNeg);
    const recruiting = Boolean(firstRec) && !negative;
    const snippet = firstNeg ? snippetAround(text, firstNeg.index) : firstRec ? snippetAround(text, firstRec.index) : null;
    scans.push({
      url,
      urlsChecked: [url],
      fetched: true,
      recruiting,
      negative,
      signals: [...new Set(signals)],
      snippet,
      emails: instEmails,
      note: null,
      priority: recruiting ? 3 : negative ? 2 : instEmails.length ? 1 : 0,
    });
  }

  if (!scans.length) {
    const failed: PageScan = { ...empty, note: "Faculty pages were found but could not be read.", urlsChecked: urls };
    return failed;
  }
  scans.sort((a, b) => b.priority - a.priority);
  const primary = scans[0];
  const emails = [...new Set(scans.flatMap((s) => s.emails))];
  const result: PageScan = {
    url: primary.url,
    urlsChecked: urls,
    fetched: true,
    recruiting: primary.recruiting,
    negative: primary.negative,
    signals: primary.signals,
    snippet: primary.snippet,
    emails,
    note: null,
  };
  cacheSet(cacheKey, result, TTL.activity);
  return result;
}

export function pageScanToLabPage(scan: PageScan) {
  return {
    url: scan.url,
    fetched: scan.fetched,
    recruiting: scan.recruiting,
    negative: scan.negative,
    fresh: null as boolean | null,
    snippet: scan.snippet,
    signals: scan.signals,
  };
}

// Re-export for routes that want a quick institution domain.
export function _unused(id: string): string {
  return shortId(id);
}
