// Online activity: arXiv preprints, Bluesky posts, GitHub events, lab page scan.

import type { ActivitySignals, SocialPost } from "@/lib/types";
import { cacheGet, cacheSet, TTL } from "./cache";
import { countCall } from "./budget";
import { fetchJson, fetchText, paced } from "./http";
import type { KeyBag } from "./keys";
import { daysSince, splitName, truncate } from "./util";
import { institutionTokens, pageScanToLabPage, scanFacultyPages } from "./websearch";

export type ActivityResult = { signals: ActivitySignals; notes: string[] };

type ArxivData = NonNullable<ActivitySignals["arxiv"]>;
type BskyData = NonNullable<ActivitySignals["bluesky"]>;
type GhData = NonNullable<ActivitySignals["github"]>;

function instMatches(text: string, institution: string): boolean {
  if (!text || !institution) return false;
  const lower = text.toLowerCase();
  return institutionTokens(institution).some((t) => t.length >= 4 && lower.includes(t));
}

async function fetchArxiv(name: string): Promise<ArxivData | null> {
  const cacheKey = `arxiv:v1:${name.toLowerCase()}`;
  const hit = cacheGet<ArxivData>(cacheKey);
  if (hit) return hit;
  const { first, last } = splitName(name);
  const query = `au:"${name}"`;
  const url = `https://export.arxiv.org/api/query?search_query=${encodeURIComponent(query)}&sortBy=submittedDate&sortOrder=descending&max_results=15`;
  const xml = await paced("arxiv", 3000, () => fetchText(url, { timeoutMs: 20_000 }));
  countCall("arxiv");

  const entries = xml.split(/<entry>/).slice(1);
  type Paper = { title: string; date: string; url: string };
  const papers: Paper[] = [];
  for (const raw of entries) {
    const entry = raw.split("</entry>")[0] || raw;
    const idMatch = entry.match(/<id>([^<]+)<\/id>/);
    const titleMatch = entry.match(/<title>([\s\S]*?)<\/title>/);
    const dateMatch = entry.match(/<published>([^<]+)<\/published>/);
    if (!idMatch || !titleMatch || !dateMatch) continue;
    const authors: string[] = [];
    const authorRe = /<author>[\s\S]*?<name>([^<]+)<\/name>[\s\S]*?<\/author>/g;
    let am: RegExpExecArray | null;
    while ((am = authorRe.exec(entry))) authors.push(am[1]);
    const match = authors.some((a) => {
      const lower = a.toLowerCase();
      return lower.includes(last.toLowerCase()) && (!first || lower.startsWith(first[0].toLowerCase()));
    });
    if (!match) continue;
    papers.push({
      title: titleMatch[1].replace(/\s+/g, " ").trim(),
      date: dateMatch[1].slice(0, 10),
      url: idMatch[1].replace(/v\d+$/, ""),
    });
  }
  const count12m = papers.filter((p) => {
    const d = daysSince(p.date);
    return d != null && d <= 365;
  }).length;
  const result: ArxivData = {
    count12m,
    latest: papers[0]?.date || null,
    papers: papers.slice(0, 4),
  };
  cacheSet(cacheKey, result, TTL.activity);
  return result;
}

type BskyActor = { did?: string; handle?: string; displayName?: string; description?: string };

async function fetchBluesky(name: string, institution: string): Promise<BskyData | null> {
  const cacheKey = `bsky:v1:${name.toLowerCase()}|${institution.toLowerCase()}`;
  const hit = cacheGet<BskyData | null>(cacheKey);
  if (hit !== undefined) return hit;

  const search = await paced("bluesky", 400, () =>
    fetchJson<{ actors?: BskyActor[] }>(
      `https://public.api.bsky.app/xrpc/app.bsky.actor.searchActors?q=${encodeURIComponent(name)}&limit=10`,
      { timeoutMs: 15_000 },
    ),
  );
  countCall("bluesky");
  const { last } = splitName(name);
  const lastLower = last.toLowerCase();
  let best: { actor: BskyActor; score: number } | null = null;
  for (const actor of search.actors || []) {
    if (!actor.handle) continue;
    const display = (actor.displayName || "").toLowerCase();
    const handle = actor.handle.toLowerCase();
    const desc = actor.description || "";
    const nameMatch = display.includes(lastLower) || handle.includes(lastLower);
    if (!nameMatch) continue;
    const exact = display === name.toLowerCase();
    const inst = instMatches(desc, institution) || instMatches(handle, institution);
    if (!exact && !inst) continue;
    const score = (exact ? 2 : 0) + (inst ? 3 : 0) + (display.includes(lastLower) ? 1 : 0);
    if (!best || score > best.score) best = { actor, score };
  }
  if (!best?.actor.handle) {
    cacheSet(cacheKey, null, TTL.activity);
    return null;
  }
  const handle = best.actor.handle;
  try {
    const feed = await paced("bluesky", 400, () =>
      fetchJson<{
        feed?: {
          reason?: unknown;
          post?: { uri?: string; record?: { createdAt?: string; text?: string }; author?: { handle?: string } };
        }[];
      }>(
        `https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=${encodeURIComponent(handle)}&limit=30&filter=posts_no_replies`,
        { timeoutMs: 15_000 },
      ),
    );
    countCall("bluesky");
    const all: SocialPost[] = [];
    for (const item of feed.feed || []) {
      const post = item.post;
      const text = post?.record?.text || "";
      const date = post?.record?.createdAt || "";
      if (!text || !date) continue;
      const rkey = post?.uri?.split("/").pop() || "";
      all.push({
        text: truncate(text.replace(/\s+/g, " ").trim(), 280),
        date,
        url: rkey ? `https://bsky.app/profile/${handle}/post/${rkey}` : null,
      });
    }
    all.sort((a, b) => b.date.localeCompare(a.date));
    const recent = all.filter((p) => {
      const d = daysSince(p.date);
      return d != null && d <= 90;
    });
    const result: BskyData = {
      handle,
      lastPost: all[0]?.date || null,
      posts90d: recent.length,
      posts: (recent.length ? recent : all).slice(0, 5),
    };
    cacheSet(cacheKey, result, TTL.activity);
    return result;
  } catch {
    const minimal: BskyData = { handle, lastPost: null, posts90d: 0, posts: [] };
    cacheSet(cacheKey, minimal, TTL.activity);
    return minimal;
  }
}

async function fetchGithub(bag: KeyBag, name: string, institution: string): Promise<GhData | null> {
  const cacheKey = `gh:v1:${name.toLowerCase()}|${institution.toLowerCase()}`;
  const hit = cacheGet<GhData | null>(cacheKey);
  if (hit !== undefined) return hit;
  const headers: Record<string, string> = { accept: "application/vnd.github+json" };
  const search = await paced("github", 700, () =>
    fetchJson<{ items?: { login?: string }[] }>(
      `https://api.github.com/search/users?q=${encodeURIComponent(`${name} type:user`)}&per_page=6`,
      { headers, timeoutMs: 15_000 },
    ),
  );
  countCall("github");
  const { last } = splitName(name);
  const lastLower = last.toLowerCase();
  const academic = /professor|ph\.?d|postdoc|researcher|university|institute|lab\b|lecturer|scientist|faculty/i;
  for (const item of (search.items || []).slice(0, 4)) {
    if (!item.login) continue;
    try {
      const user = await paced("github", 700, () =>
        fetchJson<{ login?: string; name?: string; bio?: string | null; company?: string | null; blog?: string | null; html_url?: string }>(
          `https://api.github.com/users/${encodeURIComponent(item.login!)}`,
          { headers, timeoutMs: 15_000 },
        ),
      );
      countCall("github");
      const ghName = (user.name || "").toLowerCase();
      if (!ghName || !ghName.includes(lastLower)) continue;
      const blob = `${user.bio || ""} ${user.blog || ""}`;
      const inst = instMatches(blob, institution) || instMatches(ghName, institution) || (user.company ? instMatches(user.company, institution) : false);
      if (!inst && !academic.test(blob)) continue;
      const events = await paced("github", 700, () =>
        fetchJson<{ created_at?: string }[]>(`https://api.github.com/users/${encodeURIComponent(item.login!)}/events/public?per_page=30`, {
          headers,
          timeoutMs: 15_000,
        }),
      );
      countCall("github");
      const dates = (Array.isArray(events) ? events : []).map((e) => e.created_at || "").filter(Boolean).sort().reverse();
      const events90d = dates.filter((d) => {
        const age = daysSince(d);
        return age != null && age <= 90;
      }).length;
      const result: GhData = {
        login: user.login || item.login,
        htmlUrl: user.html_url || `https://github.com/${item.login}`,
        lastEvent: dates[0] || null,
        events90d,
      };
      cacheSet(cacheKey, result, TTL.activity);
      return result;
    } catch {
      // Try the next candidate; do not fail the whole activity scan.
    }
  }
  cacheSet(cacheKey, null, TTL.activity);
  return null;
}

export async function collectActivity(
  bag: KeyBag,
  input: { name: string; institution?: string | null },
): Promise<ActivityResult> {
  const name = input.name;
  const institution = input.institution || "";
  const notes: string[] = [];

  const [arxivRes, bskyRes, ghRes, pageRes] = await Promise.allSettled([
    fetchArxiv(name),
    fetchBluesky(name, institution),
    fetchGithub(bag, name, institution),
    scanFacultyPages(bag, name, institution),
  ]);

  const pick = <T,>(res: PromiseSettledResult<T | null>, label: string): T | null => {
    if (res.status === "fulfilled") return res.value;
    notes.push(`${label} lookup failed: ${res.reason instanceof Error ? res.reason.message : "unknown error"}`);
    return null;
  };

  const arxiv = pick(arxivRes, "arXiv");
  const bluesky = pick(bskyRes, "Bluesky");
  const github = pick(ghRes, "GitHub");
  const page = pageRes.status === "fulfilled" ? pageRes.value : null;
  if (pageRes.status === "rejected") notes.push("Faculty page scan failed.");
  if (page?.note) notes.push(page.note);

  const signals: ActivitySignals = {
    lastPublicationDate: null,
    works12m: 0,
    works24m: 0,
    recentLastOrCorresponding: false,
    newCoauthors24m: 0,
    preprints12m: 0,
    arxiv,
    bluesky,
    github,
    labPage: page ? pageScanToLabPage(page) : null,
    sources: [],
  };
  return { signals, notes };
}
