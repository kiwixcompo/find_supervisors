// Semantic Scholar Graph API: TLDR summaries and a fallback paper list.

import type { WorkLite } from "@/lib/types";
import { cacheGet, cacheSet, TTL } from "./cache";
import { countCall } from "./budget";
import { fetchJson, paced } from "./http";
import type { KeyBag } from "./keys";
import { doiUrl, splitName, truncate } from "./util";

const S2 = "https://api.semanticscholar.org/graph/v1";

function s2Headers(bag: KeyBag): Record<string, string> {
  return bag.has("semanticscholar") ? { "x-api-key": bag.get("semanticscholar")! } : {};
}

type S2Paper = {
  paperId?: string;
  title?: string;
  year?: number | null;
  abstract?: string | null;
  tldr?: { text?: string | null } | null;
  venue?: string | null;
  citationCount?: number | null;
  publicationDate?: string | null;
  externalIds?: { DOI?: string | null } | null;
  openAccessPdf?: { url?: string | null } | null;
  authors?: { name?: string }[];
};

/** Add TLDRs/abstracts to works that have a DOI. One batch call. Never throws. */
export async function enrichTldrs(bag: KeyBag, works: WorkLite[]): Promise<void> {
  const targets = works.filter((w) => w.doi && !w.tldr).slice(0, 12);
  if (!targets.length) return;
  const ids = targets.map((w) => `DOI:${(w.doi || "").replace(/^https?:\/\/(dx\.)?doi\.org\//i, "")}`);
  const cacheKey = `s2:batch:${ids.join("|")}`;
  let data = cacheGet<(S2Paper | null)[]>(cacheKey);
  if (!data) {
    try {
      const fetched = await paced("s2", 1100, () =>
        fetchJson<(S2Paper | null)[]>(`${S2}/paper/batch?fields=title,tldr,abstract`, {
          method: "POST",
          headers: { "content-type": "application/json", ...s2Headers(bag) },
          body: JSON.stringify({ ids }),
          timeoutMs: 20_000,
        }),
      );
      countCall("semanticscholar");
      data = Array.isArray(fetched) ? fetched : [];
      cacheSet(cacheKey, data, TTL.single);
    } catch {
      return;
    }
  }
  targets.forEach((work, i) => {
    const item = data?.[i];
    if (!item) return;
    if (item.tldr?.text) work.tldr = item.tldr.text;
    if (item.abstract) work.abstract = truncate(item.abstract, 600);
  });
}

/** Fallback recent paper list when OpenAlex works are not available. */
export async function fallbackWorksFromS2(
  bag: KeyBag,
  name: string,
  institution?: string | null,
): Promise<WorkLite[]> {
  const cacheKey = `s2:fallback:v1:${name.toLowerCase()}|${(institution || "").toLowerCase()}`;
  const hit = cacheGet<WorkLite[]>(cacheKey);
  if (hit) return hit;
  const headers = s2Headers(bag);
  try {
    const query = `${name} ${institution || ""}`.trim();
    const search = await paced("s2", 1100, () =>
      fetchJson<{ data?: { authorId?: string; name?: string }[] }>(
        `${S2}/author/search?query=${encodeURIComponent(query)}&limit=5&fields=name,paperCount`,
        { headers, timeoutMs: 20_000 },
      ),
    );
    const lastLower = splitName(name).last.toLowerCase();
    const candidates = search.data || [];
    const pick = candidates.find((a) => (a.name || "").toLowerCase().includes(lastLower)) || candidates[0];
    if (!pick?.authorId) return [];
    const papers = await paced("s2", 1100, () =>
      fetchJson<{ data?: S2Paper[] }>(
        `${S2}/author/${encodeURIComponent(pick.authorId!)}/papers?fields=title,year,abstract,tldr,externalIds,venue,citationCount,openAccessPdf,publicationDate,authors&limit=30`,
        { headers, timeoutMs: 20_000 },
      ),
    );
    countCall("semanticscholar");
    const works: WorkLite[] = (papers.data || [])
      .filter((p) => p.title)
      .map((p) => ({
        id: p.paperId ? `https://www.semanticscholar.org/paper/${p.paperId}` : `s2:${p.title}`,
        title: p.title || "Untitled work",
        date: p.publicationDate || (p.year ? `${p.year}-01-01` : null),
        year: p.year || null,
        venue: p.venue || null,
        type: null,
        citedBy: p.citationCount || 0,
        doi: doiUrl(p.externalIds?.DOI),
        url: doiUrl(p.externalIds?.DOI) || (p.paperId ? `https://www.semanticscholar.org/paper/${p.paperId}` : null),
        oaUrl: p.openAccessPdf?.url || null,
        isLastAuthor: false,
        isCorresponding: false,
        funders: [],
        awards: [],
        tldr: p.tldr?.text || null,
        abstract: p.abstract ? truncate(p.abstract, 600) : null,
        authors: (p.authors || []).map((a) => a.name || "").filter(Boolean),
      }))
      .sort((a, b) => (b.date || "").localeCompare(a.date || ""));
    cacheSet(cacheKey, works, TTL.single);
    return works;
  } catch {
    return [];
  }
}
