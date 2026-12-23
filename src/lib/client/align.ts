import type { MatchReason, UserProfile } from "@/lib/types";

const STOP = new Set([
  "the", "and", "for", "with", "from", "that", "this", "using", "based", "study", "analysis", "research",
  "their", "have", "been", "into", "over", "under", "between", "through", "toward", "towards", "among",
  "after", "before", "during", "without", "within", "across", "about", "which", "were", "what", "when",
  "where", "will", "also", "more", "most", "such", "than", "then", "they", "them", "some", "many", "very",
  "best", "novel", "approach", "approaches", "method", "methods", "results", "paper", "review", "case",
  "new", "are", "was", "has", "its", "our", "your", "you", "can", "how", "why", "who", "not", "but",
  "all", "any", "may", "via", "use", "used", "uses", "two", "one", "three", "other", "these", "those",
  "well", "high", "low", "large", "data", "model", "models", "system", "systems", "of", "in", "on", "to",
  "or", "is", "at", "by", "as", "an", "be", "do", "it", "we", "my", "if", "so",
]);

const SHORT_KEEP = new Set(["ai", "ml", "nl", "cv", "vr", "ar", "hci", "rna", "dna", "gis", "iot", "5g", "6g"]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => (t.length >= 3 || SHORT_KEEP.has(t)) && !STOP.has(t) && !/^\d+$/.test(t));
}

function splitList(value?: string): string[] {
  return (value || "")
    .split(/[;,•\n]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2)
    .slice(0, 8);
}

/** Mirror of the server's match builder (used to check readiness on the client). */
export function matchFromProfile(profile: UserProfile) {
  return {
    keywords: splitList(profile.keywords),
    interests: (profile.cvInterests || []).slice(0, 8),
    methods: (profile.cvMethods || []).slice(0, 6),
    publications: (profile.publications || []).map((p) => p.title).filter(Boolean).slice(0, 5),
    summary: profile.cvSummary || profile.statement || "",
  };
}

export function hasMatchSignal(profile: UserProfile): boolean {
  const match = matchFromProfile(profile);
  return Boolean(match.keywords.length || match.interests.length || match.summary || match.publications.length);
}

/** "Why you match" reasons: profile keywords, interests, methods, publications vs professor topics and papers. */
export function profileAlignment(
  profile: UserProfile,
  detail: { topics: { name: string }[]; works: { title: string }[] },
): MatchReason[] {
  const match = matchFromProfile(profile);
  const weighted = new Map<string, number>();
  const add = (text: string | undefined, weight: number) => {
    for (const tok of tokenize(text || "")) weighted.set(tok, Math.max(weighted.get(tok) || 0, weight));
  };
  for (const k of match.keywords) add(k, 3);
  for (const k of match.interests) add(k, 3);
  for (const k of match.methods) add(k, 2);
  for (const p of match.publications) add(p, 1);
  add(match.summary, 1);
  if (!weighted.size) return [];

  const reasons: MatchReason[] = [];
  let score = 0;

  for (const topic of detail.topics) {
    const overlap = tokenize(topic.name).filter((t) => weighted.has(t));
    if (overlap.length) {
      score += overlap.reduce((s, t) => s + (weighted.get(t) || 0), 0);
      if (reasons.filter((r) => r.label === "Shared topic").length < 2) {
        reasons.push({ label: "Shared topic", detail: `${topic.name} (${overlap.slice(0, 3).join(", ")})` });
      }
    }
  }

  const profTokens = new Set<string>();
  for (const topic of detail.topics) tokenize(topic.name).forEach((t) => profTokens.add(t));
  for (const work of detail.works) tokenize(work.title).forEach((t) => profTokens.add(t));

  const keywordHits = [...match.keywords, ...match.interests, ...match.methods].filter((k) => {
    const parts = k.toLowerCase().split(/\s+/);
    return parts.some((part) => weighted.has(part) && profTokens.has(part));
  });
  if (keywordHits.length) {
    reasons.push({ label: "Shared keyword", detail: [...new Set(keywordHits)].slice(0, 5).join(", ") });
  }

  const workHits = new Map<string, number>();
  for (const work of detail.works) {
    for (const tok of tokenize(work.title)) {
      const w = weighted.get(tok);
      if (w) workHits.set(tok, Math.max(workHits.get(tok) || 0, w));
    }
  }
  const topWorkHits = [...workHits.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  if (topWorkHits.length) {
    score += topWorkHits.reduce((s, [, w]) => s + w, 0);
    reasons.push({ label: "Shared words in recent papers", detail: topWorkHits.map(([t]) => t).join(", ") });
  }

  if (score < 3) {
    return reasons.length ? reasons : [];
  }
  return reasons.slice(0, 4);
}
