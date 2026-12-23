// CV text -> structured profile (AI, with a keyword fallback).

import type { CvExtraction, UserPublication } from "@/lib/types";
import type { KeyBag, LlmConfig } from "./keys";
import { llmGenerate, LlmNotConfiguredError, parseJsonFromLlm } from "./llm";
import { truncate } from "./util";

export type CvExtractResult = { extraction: CvExtraction; provider: string; note: string | null };

function toStr(value: unknown, max = 300): string | undefined {
  if (typeof value !== "string") return undefined;
  const clean = value.trim();
  return clean ? clean.slice(0, max) : undefined;
}

function toStrArray(value: unknown, max = 10, each = 90): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string") continue;
    const clean = item.trim().slice(0, each);
    if (!clean || seen.has(clean.toLowerCase())) continue;
    seen.add(clean.toLowerCase());
    out.push(clean);
    if (out.length >= max) break;
  }
  return out;
}

function toPublications(value: unknown): UserPublication[] {
  if (!Array.isArray(value)) return [];
  const out: UserPublication[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    let title = "";
    let venue: string | undefined;
    let year: string | undefined;
    let summary: string | undefined;
    if (typeof item === "string") {
      title = item;
    } else if (item && typeof item === "object") {
      const pub = item as Record<string, unknown>;
      title = typeof pub.title === "string" ? pub.title : "";
      venue = toStr(pub.venue, 120);
      year = pub.year != null ? String(pub.year).trim().slice(0, 12) : undefined;
      summary = toStr(pub.summary, 300);
    }
    title = title.trim().slice(0, 320);
    if (!title || seen.has(title.toLowerCase())) continue;
    seen.add(title.toLowerCase());
    out.push({ title, ...(venue ? { venue } : {}), ...(year ? { year } : {}), ...(summary ? { summary } : {}) });
    if (out.length >= 8) break;
  }
  return out;
}

export function normalizeExtraction(raw: unknown): CvExtraction {
  const obj = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    name: toStr(obj.name, 120),
    department: toStr(obj.department, 120),
    degree: toStr(obj.degree, 80),
    targetStart: toStr(obj.targetStart, 60),
    summary: toStr(obj.summary, 600),
    researchInterests: toStrArray(obj.researchInterests, 8),
    methods: toStrArray(obj.methods, 8),
    keywords: toStrArray(obj.keywords, 14, 60),
    publications: toPublications(obj.publications),
  };
}

const SIGNAL_WORDS = new Set([
  "university", "department", "school", "faculty", "research", "present", "education", "experience",
  "publications", "publication", "skills", "projects", "project", "awards", "award", "contact", "email",
  "phone", "address", "references", "profile", "summary", "objective", "curriculum", "vitae",
  "bachelor", "master", "doctor", "thesis", "supervisor", "supervisors", "college", "institute",
  "data", "using", "based", "study", "paper", "papers", "work", "works", "interest", "interests",
  "method", "methods", "technique", "techniques", "tool", "tools",
]);

const METHODS = [
  "machine learning", "deep learning", "natural language processing", "computer vision",
  "reinforcement learning", "statistics", "statistical modelling", "statistical modeling",
  "bayesian", "simulation", "finite element", "computational fluid dynamics", "qualitative interviews",
  "ethnography", "survey", "randomized controlled trial", "fieldwork", "microscopy", "spectroscopy",
  "genomics", "bioinformatics", "econometrics", "causal inference", "optimization", "control theory",
  "remote sensing", "gis", "signal processing", "python", "matlab", "pytorch", "tensorflow",
];

function fallbackExtraction(text: string): CvExtraction {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean);

  let name: string | undefined;
  for (const line of lines.slice(0, 8)) {
    if (
      /^[A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){1,3}$/.test(line) &&
      !/university|curriculum|vitae|resume|department|school/i.test(line)
    ) {
      name = line;
      break;
    }
  }

  const depMatch = text.match(/(?:department|school|faculty|division)\s+of\s+([A-Za-z &-]{3,60})/i);
  const inMatch = text.match(/\b(?:b\.?sc\.?|m\.?sc\.?|b\.?s\.?|m\.?s\.?|ph\.?d\.?|master|bachelor)[^\n]{0,50}?\bin\s+([A-Z][A-Za-z &-]{2,50})/i);
  const department = depMatch ? depMatch[1].trim() : inMatch ? inMatch[1].trim() : undefined;

  const degreeMatch = text.match(/\b(Ph\.?\s?D\.?|M\.?\s?Sc\.?|M\.?\s?S\.?|B\.?\s?Sc\.?|B\.?\s?S\.?|M\.?\s?A\.?|B\.?\s?A\.?|M\.?\s?Eng\.?|B\.?\s?Eng\.?)\b/);
  const degree = degreeMatch
    ? degreeMatch[1].replace(/\s+/g, "").replace(/\.Sc?/i, (m) => m)
    : undefined;

  const startMatch =
    text.match(/\b(?:starting|start|entry|intake)\b[^\n]{0,20}?\b(20\d{2})\b/i) ||
    text.match(/\b(20\d{2})\b[^\n]{0,12}?\b(?:intake|entry|start)\b/i);
  const seasonMatch = text.match(/\b(Fall|Spring|Summer|Autumn|Winter)\s+(20\d{2})\b/i);
  const targetStart = seasonMatch ? `${seasonMatch[1]} ${seasonMatch[2]}` : startMatch ? startMatch[1] : undefined;

  const lower = text.toLowerCase();
  const methods = METHODS.filter((m) => lower.includes(m));

  // Words from the applicant's own name, department, and university are not research keywords.
  const skipWords = new Set((name || "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
  for (const w of (department || "").toLowerCase().split(/[^a-z0-9]+/)) if (w) skipWords.add(w);
  const uniMatch = text.match(
    /\b(?:University|Universite|Universitat|Universita|Universidad|Universiteit)\s+(?:of\s+|di\s+|de\s+|del\s+|des\s+)?([A-Z][A-Za-z'-]+(?:\s+[A-Z][A-Za-z'-]+)?)/,
  );
  if (uniMatch?.[1]) {
    for (const w of uniMatch[1].toLowerCase().split(/[^a-z0-9]+/)) if (w) skipWords.add(w);
  }

  // A line that looks like a citation (venues, co-authors, years) is not a keyword source.
  const isPubLine = (line: string): boolean => {
    if (line.length < 35 || line.length > 320) return false;
    if (/@|https?:\/\//.test(line)) return false;
    if (!/\b(19|20)\d{2}\b/.test(line)) return false;
    if (/(et al|doi|journal|conference|proceedings|transactions|published|paper|thesis)/i.test(line) || /[A-Z][a-z]+ et al/.test(line)) {
      return true;
    }
    return /\(\d{4}\)|\b(19|20)\d{2}\b\s*[.,)]?\s*$/.test(line);
  };

  const counts = new Map<string, number>();
  for (const line of lines) {
    if (isPubLine(line)) continue;
    for (const word of line.toLowerCase().split(/[^a-z0-9+#-]+/)) {
      if (word.length < 4 || SIGNAL_WORDS.has(word) || /^\d+$/.test(word)) continue;
      if (skipWords.has(word)) continue;
      counts.set(word, (counts.get(word) || 0) + 1);
    }
  }
  const keywords = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([word]) => word)
    .slice(0, 12);

  const publications: UserPublication[] = [];
  for (const line of lines) {
    if (publications.length >= 5) break;
    if (!isPubLine(line)) continue;
    const yearMatch = line.match(/\b(19|20)\d{2}\b/);
    if (!yearMatch) continue;
    const title = line.replace(/^[\s•\-*\d.)]+/, "").replace(/\.$/, "").slice(0, 300);
    if (title) publications.push({ title, year: yearMatch[0] });
  }

  return {
    name,
    department,
    degree,
    targetStart,
    researchInterests: keywords.slice(0, 5),
    methods,
    keywords,
    publications,
    summary: undefined,
  };
}

export async function extractCv(bag: KeyBag, cfg: LlmConfig, rawText: string): Promise<CvExtractResult> {
  const text = truncate(rawText.replace(/\r\n/g, "\n").trim(), 14_000);
  const hasLlm = bag.has("gemini") || bag.has("groq") || bag.has("openrouter");
  if (!hasLlm) {
    return {
      extraction: fallbackExtraction(text),
      provider: "Keyword scan (no AI key)",
      note: "No AI key is set, so these fields come from a keyword scan. Review and edit them before searching.",
    };
  }

  const system = `You read CV text and return one JSON object with the applicant's details. Use only facts from the text. Do not invent publications, degrees, or names. If a field is not in the text, use null or an empty list.

Return this JSON shape:
{
  "name": string or null,
  "department": string or null,
  "degree": string or null,
  "targetStart": string or null,
  "summary": string or null,
  "researchInterests": string[],
  "methods": string[],
  "keywords": string[],
  "publications": [{"title": string, "venue": string or null, "year": string or null, "summary": string or null}]
}

Rules:
- "department" is the applicant's current department or field, for example "Computer Science" or "Marine Biology".
- "researchInterests": 3 to 6 short topic phrases taken from the CV.
- "methods": 3 to 8 methods or tools the applicant actually used.
- "keywords": 6 to 12 single words or short phrases useful for searching supervisors.
- "publications": up to 6 papers or theses listed in the CV. "summary" is one short sentence on what the work found, only if the CV says it.
- "summary": 1 or 2 short sentences about the applicant's research focus.
- Keep each phrase short. Plain text only. No markdown.`;

  const prompt = `CV TEXT:\n"""\n${text}\n"""\n\nReturn only the JSON object.`;
  try {
    const res = await llmGenerate(bag, cfg, { prompt, system, json: true, temperature: 0.2, maxTokens: 3000 });
    const extraction = normalizeExtraction(parseJsonFromLlm<unknown>(res.text));
    if (!extraction.name && !extraction.keywords?.length && !extraction.publications?.length) {
      throw new Error("empty extraction");
    }
    return { extraction, provider: res.provider, note: null };
  } catch (err) {
    if (err instanceof LlmNotConfiguredError) {
      return {
        extraction: fallbackExtraction(text),
        provider: "Keyword scan (no AI key)",
        note: "No AI key is set, so these fields come from a keyword scan.",
      };
    }
    const message = err instanceof Error ? err.message : "unknown error";
    return {
      extraction: fallbackExtraction(text),
      provider: "Keyword scan (AI fallback)",
      note: `AI extraction failed (${truncate(message, 160)}). These fields come from a keyword scan. Review and edit them.`,
    };
  }
}
