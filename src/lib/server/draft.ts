// Two-step, fact-grounded email drafting with strict checks.

import type {
  DraftCheckItem,
  DraftChecks,
  DraftRequest,
  DraftResponse,
  FollowupRequest,
  FollowupResponse,
  Tone,
} from "@/lib/types";
import type { KeyBag, LlmConfig } from "./keys";
import { llmGenerate, parseJsonFromLlm } from "./llm";
import { splitName, truncate, uniqueStrings } from "./util";

const BANNED: { label: string; re: RegExp }[] = [
  { label: "I hope this email finds you well", re: /i\s+hope\s+(?:this|my)\s+(?:email|message)\s+finds\s+you\s+well/i },
  { label: "hope this finds you well", re: /hope\s+this\s+finds\s+you\s+well/i },
  { label: "delve", re: /\bdelv(?:e|es|ed|ing)\b/i },
  { label: "esteemed", re: /\besteemed\b/i },
  { label: "cutting-edge", re: /\bcutting[\s-]edge\b/i },
  { label: "fascinating journey", re: /\bfascinating\s+journey\b/i },
  { label: "testament", re: /\btestament\b/i },
  { label: "keen interest", re: /\bkeen\s+interest\b/i },
  { label: "groundbreaking", re: /\bground[\s-]?breaking\b/i },
  { label: "tapestry", re: /\btapestry\b/i },
  { label: "utmost enthusiasm", re: /\butmost\s+enthusiasm\b/i },
  { label: "prestigious", re: /\bprestigious\b/i },
  { label: "reach out", re: /\breaching\s+out\b|\bi\s+am\s+reaching\s+out\b/i },
  { label: "aligns perfectly", re: /\baligns?\s+perfectly\b/i },
  { label: "wealth of experience", re: /\bwealth\s+of\s+experience\b/i },
  { label: "unwavering", re: /\bunwavering\b/i },
  { label: "spearheaded", re: /\bspearhead(?:ed|ing)?\b/i },
  { label: "leverage", re: /\bleverag(?:e|es|ed|ing)\b/i },
  { label: "synergy", re: /\bsynerg(?:y|ies|istic)\b/i },
  { label: "world-class", re: /\bworld[\s-]class\b/i },
  { label: "state-of-the-art", re: /\bstate[\s-]of[\s-]the[\s-]art\b/i },
  { label: "I am writing to express", re: /\bi\s+am\s+writing\s+to\s+(?:express|inquire)\b/i },
  { label: "It is with great pleasure", re: /\bit\s+is\s+with\s+great\s+pleasure\b/i },
  { label: "I would be honored", re: /\bi\s+would\s+be\s+honou?red\b/i },
  { label: "passionate about", re: /\bpassionate\s+about\b/i },
  { label: "game-changer", re: /\bgame[\s-]changer\b/i },
];

const TITLE_STOP = new Set([
  "with", "from", "that", "this", "using", "based", "study", "analysis", "research", "their", "have",
  "been", "into", "over", "under", "between", "through", "toward", "towards", "among", "after",
  "before", "during", "without", "within", "across", "about", "which", "were", "what", "when", "where",
  "will", "also", "more", "most", "such", "than", "then", "they", "them", "some", "many", "very", "best",
  "novel", "approach", "approaches", "method", "methods", "results", "paper", "review", "case", "data",
  "model", "models", "system", "systems", "large", "high", "low", "new",
]);

function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

function titleTokens(title: string): string[] {
  return title
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 4 && !TITLE_STOP.has(t));
}

function titleMentioned(body: string, title: string): boolean {
  const bodyNorm = body.toLowerCase().replace(/[^a-z0-9]+/g, " ");
  const titleNorm = title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  if (titleNorm.length >= 14 && bodyNorm.includes(titleNorm)) return true;
  const tokens = titleTokens(title);
  if (!tokens.length) return titleNorm.length > 0 && bodyNorm.includes(titleNorm);
  const bodySet = new Set(bodyNorm.split(" "));
  const hits = tokens.filter((t) => bodySet.has(t)).length;
  return hits / tokens.length >= 0.5;
}

export function findBannedPhrases(text: string): string[] {
  return BANNED.filter((b) => b.re.test(text)).map((b) => b.label);
}

export function validateDraft(subject: string, body: string, input: DraftRequest): DraftChecks {
  const items: DraftCheckItem[] = [];
  const words = countWords(body);
  items.push({
    id: "words",
    label: "Length 140–230 words",
    ok: words >= 140 && words <= 230,
    detail: `${words} words.`,
  });

  const works = (input.professor.recentWorks || []).filter((w) => w.title?.trim());
  const profHit = works.find((w) => titleMentioned(body, w.title));
  items.push({
    id: "profPaper",
    label: "Cites a selected professor paper",
    ok: Boolean(profHit),
    detail: profHit
      ? `Mentions: ${profHit.title.slice(0, 90)}`
      : works.length
        ? "No selected paper is clearly named or paraphrased."
        : "No professor paper was selected.",
  });

  const pubs = (input.user.publications || []).filter((p) => p.title?.trim());
  if (pubs.length) {
    const pubHit = pubs.find((p) => titleMentioned(body, p.title));
    items.push({
      id: "yourPub",
      label: "Cites your publication",
      ok: Boolean(pubHit),
      detail: pubHit ? `Mentions: ${pubHit.title.slice(0, 90)}` : "Your publication is not clearly referenced.",
    });
  } else {
    items.push({
      id: "yourPub",
      label: "Cites your publication",
      ok: true,
      detail: "Skipped: no publication on your profile. Add one in Settings to cite your work.",
    });
  }

  const phd = /(ph\.?d\.?|doctoral|doctorate)/i.test(body);
  const ask = /(fund|funding|funded|sponsor|scholarship|studentship|assistantship|financial support|grant|position|opening|vacancy|place)/i.test(body);
  items.push({
    id: "ask",
    label: "Asks about a funded PhD position",
    ok: phd && ask,
    detail: phd && ask ? "Names a PhD and a funding or opening ask." : !phd ? "Does not say PhD or doctoral." : "Does not mention funding, sponsorship, or an opening.",
  });

  const bannedHits = findBannedPhrases(`${subject}\n${body}`);
  items.push({
    id: "banned",
    label: "No AI clichés",
    ok: bannedHits.length === 0,
    detail: bannedHits.length ? `Remove: ${bannedHits.slice(0, 5).join("; ")}` : "No banned phrases found.",
  });

  const questions = (body.match(/\?/g) || []).length;
  items.push({
    id: "question",
    label: "One clear question",
    ok: questions >= 1,
    detail: questions === 1 ? "One question mark." : questions === 0 ? "Add one clear question." : `${questions} question marks. One is best.`,
  });

  const subjectOk = subject.trim().length >= 8 && subject.trim().length <= 140;
  items.push({
    id: "subject",
    label: "Subject line",
    ok: subjectOk,
    detail: subjectOk ? "Subject length is fine." : "Keep the subject between 8 and 140 characters.",
  });

  return { pass: items.every((i) => i.ok), wordCount: words, items };
}

const TONE_TEXT: Record<Tone, string> = {
  direct: "Direct and concise. Friendly, no small talk.",
  warm: "Warm and conversational, still short and specific.",
  technical: "Technical peer-to-peer. Show that you read the method and understand the field.",
};

function buildSystemPrompt(tone: Tone): string {
  return `You write short, personal PhD inquiry emails for a real researcher. You sound like a thoughtful human, not a template. You use only facts from the EVIDENCE packet. You never invent publications, grants, results, people, or personal details.

STYLE RULES
- First person, plain English, short sentences (average under 22 words).
- Body length: 150 to 210 words. Hard limits: 140 to 230.
- Exactly one question in the email. Use one question mark in the whole body.
- No bullet points, no bold, no placeholders like [Name] or [University]. Use the real details in the evidence.
- Never use these words or phrases: "I hope this email finds you well", "delve", "esteemed", "cutting-edge", "fascinating journey", "testament", "keen interest", "groundbreaking", "tapestry", "utmost enthusiasm", "prestigious", "reach out", "aligns perfectly", "wealth of experience", "unwavering", "spearheaded", "leverage", "synergy", "world-class", "state-of-the-art", "I am writing to express", "It is with great pleasure", "I would be honored", "passionate about", "game-changer".
- Do not flatter. Name one specific idea, method, or finding from their work and say why it connects to your work.
- Say clearly that you are looking for a funded PhD position under their supervision.
- Mention your own publication or thesis result if the evidence includes one. If it does not, do not invent one.
- Mention recruiting language or a grant only if it is in the evidence. Do not assume a funded seat exists.
- Close with a low-friction next step: a short call or applying through the formal portal.
- Greeting: "Dear Prof. <lastName>," and a simple sign-off with the applicant's first name.

TONE: ${TONE_TEXT[tone]}

Return only valid JSON: {"subject": "...", "body": "..."}`;
}

function buildDraftPrompt(input: DraftRequest): string {
  const profLast = splitName(input.professor.name).last;
  const selected = (input.professor.recentWorks || []).slice(0, 3).map((w) => ({
    title: w.title,
    year: w.year ?? null,
    venue: w.venue ?? null,
    keyDetail: w.finding ? truncate(w.finding.replace(/\s+/g, " "), 380) : null,
    link: w.url ?? null,
  }));
  const userPubs = (input.user.publications || [])
    .filter((p) => p.title?.trim())
    .slice(0, 4)
    .map((p) => ({
      title: p.title,
      year: p.year || null,
      venue: p.venue || null,
      summary: p.summary ? truncate(p.summary.replace(/\s+/g, " "), 240) : null,
    }));
  const evidence = {
    professor: {
      name: input.professor.name,
      lastName: profLast,
      institution: input.professor.institution || null,
      researchTopics: (input.professor.topics || []).slice(0, 6),
      selectedPapers: selected,
      recruitingNote: input.professor.recruitingNote || null,
      grants: (input.professor.grants || []).slice(0, 4),
      partnerships: (input.professor.partnerships || []).slice(0, 4),
    },
    you: {
      fullName: input.user.fullName,
      firstName: splitName(input.user.fullName).first,
      department: input.user.department,
      university: input.user.university || null,
      degree: input.user.degree || null,
      targetStart: input.user.targetStart || null,
      background: input.user.cvSummary || input.user.statement || null,
      publications: userPubs,
    },
  };
  return `EVIDENCE:
${JSON.stringify(evidence, null, 2)}

${input.customNote?.trim() ? `A point the applicant wants you to include: "${truncate(input.customNote.trim(), 400)}"` : ""}

Write the email now and follow the style rules.
Requirements:
- Start the body with "Dear Prof. ${profLast},".
- Reference ${selected.length === 1 ? "the selected paper" : "one or two of the selected papers"} by title or a specific detail from keyDetail. Do not cite a paper that is not in selectedPapers.
- Connect that work to the applicant's background${userPubs.length ? " or one of their publications" : ""} in one or two sentences.
- State that the applicant is looking for a funded PhD position under their supervision${input.user.targetStart ? ` starting ${input.user.targetStart}` : ""}.
- Ask one clear question.
- Keep the body between 150 and 210 words. Use one question mark in the body.
- Do not invent facts. If a field is null, leave it out.
Return only JSON: {"subject": "...", "body": "..."}`;
}

function cleanSubject(value: unknown): string {
  return String(value || "")
    .replace(/```/g, "")
    .replace(/^\s*subject\s*:\s*/i, "")
    .replace(/[\r\n]+/g, " ")
    .replace(/^["'“”]+|["'“”]+$/g, "")
    .trim()
    .slice(0, 180);
}

function cleanBody(value: unknown): string {
  let body = String(value || "")
    .replace(/```(?:json)?/gi, "")
    .replace(/^\s*subject\s*:.*\n+/i, "")
    .replace(/\*\*/g, "")
    .replace(/^\s*body\s*:\s*/i, "")
    .replace(/\r\n/g, "\n")
    .trim();
  // If a model wrapped the whole JSON in "body", strip braces.
  if (body.startsWith("{") && body.endsWith("}")) {
    try {
      const parsed = JSON.parse(body) as { subject?: string; body?: string };
      if (parsed.body) body = String(parsed.body).trim();
    } catch {
      /* keep as-is */
    }
  }
  return body.slice(0, 6000);
}

function sanitizeDraft(parsed: { subject?: unknown; body?: unknown }): { subject: string; body: string } {
  return { subject: cleanSubject(parsed.subject), body: cleanBody(parsed.body) };
}

function buildSources(input: DraftRequest): { label: string; url?: string | null }[] {
  const sources: { label: string; url?: string | null }[] = [];
  for (const w of (input.professor.recentWorks || []).slice(0, 3)) {
    sources.push({ label: `Paper: ${truncate(w.title, 90)}${w.year ? ` (${w.year})` : ""}`, url: w.url || null });
  }
  for (const g of (input.professor.grants || []).slice(0, 2)) {
    if (g) sources.push({ label: `Grant/funding: ${truncate(g, 90)}`, url: null });
  }
  if (input.professor.recruitingNote) {
    sources.push({ label: `Recruiting text: ${truncate(input.professor.recruitingNote, 90)}`, url: null });
  }
  sources.push({ label: `Professor profile (OpenAlex): ${input.professor.name}`, url: `https://openalex.org/${input.professor.id}` });
  return sources;
}

export async function generateDraft(bag: KeyBag, cfg: LlmConfig, input: DraftRequest): Promise<DraftResponse> {
  if (!input.user.fullName?.trim() || !input.user.department?.trim()) {
    throw new Error("Add your full name and department in the profile bar first.");
  }
  if (!input.professor?.name?.trim()) {
    throw new Error("Professor details are missing.");
  }
  if (!input.professor.recentWorks?.length) {
    throw new Error("Select at least one of the professor's papers to cite.");
  }

  const system = buildSystemPrompt(input.tone || cfg.tone);
  const basePrompt = buildDraftPrompt(input);
  const sources = buildSources(input);

  let last: { subject: string; body: string; provider: string } | null = null;
  let checks: DraftChecks | null = null;
  let regenerated = false;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    let prompt = basePrompt;
    if (attempt > 0 && checks) {
      const failed = checks.items.filter((i) => !i.ok).map((i) => `- ${i.label}: ${i.detail}`).join("\n");
      prompt = `${basePrompt}\n\nYour previous draft failed these checks:\n${failed}\nRewrite the full email and fix every failed check. Keep all facts from the evidence. Return only JSON.`;
    }
    const res = await llmGenerate(bag, cfg, {
      prompt,
      system,
      json: true,
      temperature: attempt === 0 ? 0.65 : 0.45,
      maxTokens: 4096,
    });
    const parsed = parseJsonFromLlm<{ subject?: unknown; body?: unknown }>(res.text);
    const clean = sanitizeDraft(parsed);
    if (!clean.body) throw new Error("The AI answer did not include an email body. Try again.");
    last = { ...clean, provider: res.provider };
    checks = validateDraft(clean.subject, clean.body, input);
    if (checks.pass) break;
    if (attempt === 0) regenerated = true;
  }

  return {
    subject: last!.subject,
    body: last!.body,
    provider: last!.provider,
    checks: checks!,
    sources,
    regenerated,
  };
}

export async function generateFollowup(bag: KeyBag, cfg: LlmConfig, req: FollowupRequest): Promise<FollowupResponse> {
  if (!req.originalBody?.trim() || !req.professorName) {
    throw new Error("Original draft and professor name are needed for a follow-up.");
  }
  const firstName = splitName(req.user.fullName || "The applicant").first || "The applicant";
  const profLast = splitName(req.professorName).last;
  const system = `You write short, polite follow-up emails for PhD inquiries. Plain English, first person, no clichés. Never use these phrases: "I hope this email finds you well", "delve", "esteemed", "cutting-edge", "fascinating journey", "testament", "keen interest", "groundbreaking", "tapestry", "utmost enthusiasm", "prestigious", "reach out", "aligns perfectly", "wealth of experience". Do not pressure the reader. Return only valid JSON: {"subject": "...", "body": "..."}`;
  const prompt = `Write a 3-sentence follow-up email (45 to 80 words) from ${req.user.fullName} (${req.user.department}) to Prof. ${profLast}.
Context:
- If DAYS SINCE SENT is given, refer to the timing lightly (for example "about two weeks ago"). Do not say "I hope this email finds you well".
- Repeat the ask in one line: a funded PhD position and whether they expect openings.
- End with one easy next step or question.
- Greeting: "Dear Prof. ${profLast}," and sign with "${firstName}".
- Subject: reply to the same thread. Start with "Re: " and reuse the original subject.

ORIGINAL SUBJECT: ${req.originalSubject}
ORIGINAL EMAIL:
${req.originalBody.slice(0, 2400)}
${req.daysSince != null ? `DAYS SINCE SENT: ${req.daysSince}` : ""}

Return only JSON: {"subject": "...", "body": "..."}`;

  const res = await llmGenerate(bag, cfg, { prompt, system, json: true, temperature: 0.5, maxTokens: 1200 });
  const parsed = parseJsonFromLlm<{ subject?: unknown; body?: unknown }>(res.text);
  const clean = sanitizeDraft(parsed);
  if (!clean.body) throw new Error("The AI answer did not include a follow-up body.");
  let subject = clean.subject || req.originalSubject;
  if (!/^re\s*:/i.test(subject)) subject = `Re: ${subject.replace(/^re\s*:\s*/i, "")}`;
  return { subject, body: clean.body, provider: res.provider };
}

/** Keyword fallback when no AI key is set. Not a replacement for the AI draft. */
export function templateDraft(input: DraftRequest): DraftResponse {
  const profLast = splitName(input.professor.name).last;
  const firstName = splitName(input.user.fullName).first;
  const paper = input.professor.recentWorks[0];
  const pub = (input.user.publications || [])[0];
  const topic = (input.professor.topics || [])[0];
  // Clip at a word boundary so the template stays inside the 140-230 word check.
  const clip = (text: string, max: number) => {
    const s = text.replace(/\s+/g, " ").trim();
    if (s.length <= max) return s;
    const cut = s.slice(0, max);
    const lastSpace = cut.lastIndexOf(" ");
    return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).replace(/[,.;:]+$/, "")}…`;
  };
  const paperTitle = clip(paper.title, 150);
  const finding = paper.finding ? clip(paper.finding, 90) : "";
  const paragraphs = [
    `Dear Prof. ${profLast},`,
    [
      `I read your recent paper "${paperTitle}"${paper.year ? ` (${paper.year})` : ""} with real interest.`,
      finding,
      `It connects closely with my own work${topic ? ` in ${topic}` : ""}, and I would like to build on that direction in a PhD.`,
    ]
      .filter(Boolean)
      .join(" "),
    [
      `I am ${input.user.fullName}, a researcher in ${input.user.department}${input.user.university ? ` at ${input.user.university}` : ""}.`,
      pub
        ? `My recent paper, "${clip(pub.title, 130)}"${pub.venue ? ` (${pub.venue})` : ""}, ${pub.summary ? clip(pub.summary, 70) : "sits close to this area"}.`
        : "",
      "A funded PhD with your group would let me turn this background into focused research.",
      input.customNote?.trim() ? clip(input.customNote, 80) : "",
    ]
      .filter(Boolean)
      .join(" "),
    `I am looking for a funded PhD position under your supervision${input.user.targetStart ? ` starting ${input.user.targetStart}` : ""}. Do you expect funded PhD openings in your group for that term?`,
    "I have attached my CV. I would be glad to share more details, or to apply through your formal portal if that is the better route.",
    `Best regards,\n${firstName}`,
  ];
  const body = paragraphs.join("\n\n");
  const subject = `Prospective PhD${input.user.targetStart ? ` (${input.user.targetStart})` : ""} — ${topic || "your research"} / ${input.user.fullName}`;
  const checks = validateDraft(subject, body, input);
  return {
    subject,
    body,
    provider: "Template (no AI key)",
    checks,
    sources: buildSources(input),
    regenerated: false,
    error: "No AI key is set, so this is a basic template. Add a free AI key in Settings for a better draft, or edit this one.",
  };
}

export function evidenceTopics(topics: (string | null | undefined)[]): string[] {
  return uniqueStrings(topics).slice(0, 6);
}
