// PubMed E-utilities: public affiliation emails on recent papers.

import { cacheGet, cacheSet, TTL } from "./cache";
import { countCall } from "./budget";
import { fetchJson, fetchText, paced } from "./http";
import { decodeEntities, extractEmails, splitName, uniqueStrings } from "./util";

export type PubMedMatch = { email: string; pmid: string };

export type PubMedResult = { matches: PubMedMatch[]; note: string | null };

function instKeyword(institution: string): string {
  const generic = new Set([
    "university", "college", "institute", "technology", "national", "school", "research",
    "centre", "center", "science", "sciences", "faculty", "department", "of", "the", "and",
  ]);
  const words = institution
    .split(/[^A-Za-z0-9]+/)
    .filter((w) => w.length >= 3 && !generic.has(w.toLowerCase()));
  return words[0] || institution.split(/\s+/)[0] || "";
}

export async function findPaperEmails(name: string, institution: string | null | undefined): Promise<PubMedResult> {
  if (!name || !institution) return { matches: [], note: null };
  const { first, last } = splitName(name);
  if (!first || !last) return { matches: [], note: null };
  const keyword = instKeyword(institution);
  const term = `${last} ${first[0]}[Author] AND ${keyword}[Affiliation]`;
  const cacheKey = `pubmed:v1:${term.toLowerCase()}`;
  const hit = cacheGet<PubMedResult>(cacheKey);
  if (hit) return hit;

  try {
    const searchUrl = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&retmode=json&retmax=8&sort=date&term=${encodeURIComponent(term)}`;
    const search = await paced("pubmed", 400, () =>
      fetchJson<{ esearchresult?: { idlist?: string[] } }>(searchUrl, { timeoutMs: 15_000 }),
    );
    countCall("pubmed");
    const ids = uniqueStrings(search.esearchresult?.idlist || []).slice(0, 8);
    if (!ids.length) {
      const empty: PubMedResult = { matches: [], note: null };
      cacheSet(cacheKey, empty, TTL.grants);
      return empty;
    }

    const fetchUrl = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pubmed&retmode=xml&id=${ids.join(",")}`;
    const xml = await paced("pubmed", 400, () => fetchText(fetchUrl, { timeoutMs: 20_000 }));
    countCall("pubmed");

    const lastKey = last.toLowerCase().replace(/[^a-z]/g, "");
    const firstKey = first.toLowerCase().replace(/[^a-z]/g, "");
    const matches: PubMedMatch[] = [];
    const seen = new Set<string>();

    for (const article of xml.split(/<PubmedArticle[\s>]/).slice(1)) {
      const pmidMatch = article.match(/<PMID[^>]*>(\d+)<\/PMID>/);
      const pmid = pmidMatch ? pmidMatch[1] : "";
      const affiliations: string[] = [];
      const affRe = /<Affiliation[^>]*>([\s\S]*?)<\/Affiliation>/g;
      let m: RegExpExecArray | null;
      while ((m = affRe.exec(article))) {
        affiliations.push(decodeEntities(m[1]));
      }
      if (!affiliations.length) continue;
      const emails = extractEmails(affiliations.join(" "), { institutionalOnly: true });
      for (const email of emails) {
        if (seen.has(email)) continue;
        const local = email.split("@")[0].replace(/[^a-z]/g, "");
        const looksLikeAuthor =
          local.includes(lastKey) ||
          (firstKey.length > 0 && local.includes(firstKey[0] + lastKey)) ||
          local.includes(lastKey.slice(0, 6));
        if (looksLikeAuthor) {
          seen.add(email);
          matches.push({ email, pmid });
        }
      }
    }

    const result: PubMedResult = { matches, note: null };
    cacheSet(cacheKey, result, TTL.grants);
    return result;
  } catch (err) {
    return { matches: [], note: `PubMed lookup failed: ${err instanceof Error ? err.message : "unknown error"}` };
  }
}
