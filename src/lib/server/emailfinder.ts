// Email waterfall: ORCID -> faculty page -> PubMed papers -> Hunter -> pattern guess.

import { promises as dns } from "node:dns";
import type { EmailCandidate, EmailFinding, EmailStep } from "@/lib/types";
import { cacheGet, cacheSet, TTL } from "./cache";
import { countCall } from "./budget";
import { fetchJson, paced } from "./http";
import type { KeyBag } from "./keys";
import { orcidPublicEmail } from "./orcid";
import { findPaperEmails } from "./pubmed";
import { scanFacultyPages } from "./websearch";
import { FREE_MAIL_DOMAINS, domainFromUrl, errorMessage, splitName, uniqueStrings } from "./util";

export type EmailFindInput = {
  name: string;
  orcid?: string | null;
  institution?: string | null;
  homepageUrl?: string | null;
  refresh?: boolean;
};

const SUBDOMAINS = new Set(["www", "www2", "www3", "web", "portal", "home", "sites", "site", "people", "faculty", "staff", "directory", "info"]);

function stripSubdomains(domain: string): string {
  let parts = domain.split(".");
  while (parts.length > 2 && SUBDOMAINS.has(parts[0])) parts = parts.slice(1);
  return parts.join(".");
}

function cleanNamePart(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z]/g, "");
}

function nameMatchesEmail(email: string, name: string): boolean {
  const local = cleanNamePart(email.split("@")[0] || "");
  const { first, last } = splitName(name);
  const f = cleanNamePart(first);
  const l = cleanNamePart(last);
  if (!l || l.length < 3) return false;
  if (local.includes(l)) return true;
  if (l.length >= 6 && local.includes(l.slice(0, 6))) return true;
  if (f && local === `${f[0]}${l[0]}`) return true;
  if (f && l && local === `${f}${l}`) return true;
  return false;
}

function patternCandidates(name: string, domain: string, mx: boolean | null): EmailCandidate[] {
  const { first, last } = splitName(name);
  const f = cleanNamePart(first);
  const l = cleanNamePart(last);
  if (!f || !l) return [];
  const list: [string, string][] = [
    ["first.last", `${f}.${l}`],
    ["flast", `${f[0]}${l}`],
    ["firstl", `${f}${l[0]}`],
    ["firstlast", `${f}${l}`],
    ["first_last", `${f}_${l}`],
    ["first", f],
  ];
  const seen = new Set<string>();
  const out: EmailCandidate[] = [];
  for (const [pattern, local] of list) {
    const email = `${local}@${domain}`;
    if (seen.has(email)) continue;
    seen.add(email);
    out.push({ email, pattern, mx, score: null });
  }
  return out;
}

async function hasMx(domain: string): Promise<boolean | null> {
  try {
    const records = await dns.resolveMx(domain);
    return Array.isArray(records) && records.length > 0;
  } catch {
    return null;
  }
}

type MailboxlayerResult = { score: number | null; formatValid: boolean; mxFound: boolean; smtp: boolean | null };

async function mailboxlayerCheck(bag: KeyBag, email: string): Promise<MailboxlayerResult | null> {
  const key = bag.get("mailboxlayer");
  if (!key) return null;
  try {
    const url = `https://apilayer.net/api/check?access_key=${encodeURIComponent(key)}&email=${encodeURIComponent(email)}&format=1&smtp=1`;
    const data = await paced("mailboxlayer", 300, () =>
      fetchJson<{
        success?: boolean;
        format_valid?: boolean;
        mx_found?: boolean;
        smtp_check?: boolean;
        score?: number;
        error?: { info?: string };
      }>(url, { timeoutMs: 15_000 }),
    );
    countCall("mailboxlayer");
    if (data.success === false || data.error) return null;
    return {
      score: typeof data.score === "number" ? data.score : null,
      formatValid: Boolean(data.format_valid),
      mxFound: Boolean(data.mx_found),
      smtp: typeof data.smtp_check === "boolean" ? data.smtp_check : null,
    };
  } catch {
    return null;
  }
}

type HunterData = { email?: string | null; score?: number; verification?: { status?: string | null } | null };

async function hunterFind(bag: KeyBag, domain: string, name: string): Promise<{ email: string | null; score: number | null; verification: string | null }> {
  const key = bag.get("hunter");
  if (!key) return { email: null, score: null, verification: null };
  try {
    const url = `https://api.hunter.io/v2/email-finder?domain=${encodeURIComponent(domain)}&full_name=${encodeURIComponent(name)}&api_key=${encodeURIComponent(key)}`;
    const data = await paced("hunter", 300, () => fetchJson<{ data?: HunterData }>(url, { timeoutMs: 15_000 }));
    countCall("hunter");
    return {
      email: data.data?.email ? data.data.email.toLowerCase() : null,
      score: typeof data.data?.score === "number" ? data.data.score : null,
      verification: data.data?.verification?.status || null,
    };
  } catch (err) {
    throw new Error(errorMessage(err));
  }
}

export async function findEmail(bag: KeyBag, input: EmailFindInput): Promise<EmailFinding> {
  const name = input.name || "";
  const institution = input.institution || "";
  const checkKey = `email:v2:${name.toLowerCase()}|${institution.toLowerCase()}|${input.orcid || ""}`;
  if (!input.refresh) {
    const hit = cacheGet<EmailFinding>(checkKey);
    if (hit) return hit;
  }

  const steps: EmailStep[] = [];
  const notes: string[] = [];
  const checkedAt = new Date().toISOString();
  let domain: string | null = domainFromUrl(input.homepageUrl);
  if (domain) domain = stripSubdomains(domain);
  let pageUrl: string | null = null;
  let pageEmails: string[] = [];
  let mx: boolean | null = null;

  const finalize = (
    partial: Pick<EmailFinding, "email" | "confidence" | "label" | "source" | "sourceUrl">,
    candidates: EmailCandidate[] = [],
  ): EmailFinding => {
    const result: EmailFinding = {
      ...partial,
      domain,
      mx,
      verifiedBy: partial.source === "Pattern guess" ? (bag.has("mailboxlayer") ? "Mailboxlayer check" : null) : null,
      candidates,
      steps,
      notes,
      directoryUrl: input.homepageUrl || (input.orcid ? `https://orcid.org/${input.orcid.replace(/^https?:\/\/orcid\.org\//i, "")}` : null),
      checkedAt,
    };
    cacheSet(checkKey, result, TTL.email);
    return result;
  };

  // 1. ORCID public record
  const orcidEmail = await orcidPublicEmail(input.orcid);
  if (orcidEmail) {
    steps.push({ step: "ORCID public record", status: "found", detail: orcidEmail });
    return finalize({
      email: orcidEmail,
      confidence: "verified",
      label: "Verified",
      source: "ORCID public record",
      sourceUrl: `https://orcid.org/${(input.orcid || "").replace(/^https?:\/\/orcid\.org\//i, "")}`,
    });
  }
  steps.push({
    step: "ORCID public record",
    status: input.orcid ? "empty" : "skipped",
    detail: input.orcid ? "No public email on the ORCID record." : "No ORCID iD on this author.",
  });

  // 2. Faculty / lab page (Exa + Jina or direct fetch)
  if (institution) {
    try {
      const scan = await scanFacultyPages(bag, name, institution);
      pageUrl = scan.url;
      pageEmails = scan.emails || [];
      if (scan.note) notes.push(scan.note);
      const matched = pageEmails.filter((e) => nameMatchesEmail(e, name));
      if (matched.length) {
        steps.push({ step: "Faculty / lab page", status: "found", detail: matched[0] });
        if (!domain) {
          const d = domainFromUrl(scan.url);
          if (d) domain = stripSubdomains(d);
        }
        return finalize({
          email: matched[0],
          confidence: "verified",
          label: "Verified",
          source: "Faculty / lab page",
          sourceUrl: scan.url,
        });
      }
      steps.push({
        step: "Faculty / lab page",
        status: scan.fetched ? "empty" : "skipped",
        detail: scan.fetched
          ? pageEmails.length
            ? "Email addresses on the page do not match this name."
            : "Page read, but no email address is shown."
          : scan.note || "No faculty page found.",
      });
    } catch (err) {
      steps.push({ step: "Faculty / lab page", status: "error", detail: errorMessage(err) });
    }
  } else {
    steps.push({ step: "Faculty / lab page", status: "skipped", detail: "Institution unknown." });
  }

  // 3. PubMed paper affiliations
  if (institution) {
    const paper = await findPaperEmails(name, institution);
    if (paper.note) notes.push(paper.note);
    if (paper.matches.length) {
      steps.push({ step: "Paper affiliation (PubMed)", status: "found", detail: paper.matches[0].email });
      return finalize({
        email: paper.matches[0].email,
        confidence: "found",
        label: "Found",
        source: "Paper affiliation (PubMed)",
        sourceUrl: paper.matches[0].pmid ? `https://pubmed.ncbi.nlm.nih.gov/${paper.matches[0].pmid}/` : null,
      });
    }
    steps.push({ step: "Paper affiliation (PubMed)", status: "empty", detail: "No matching email in recent PubMed affiliations." });
  } else {
    steps.push({ step: "Paper affiliation (PubMed)", status: "skipped", detail: "Institution unknown." });
  }

  // 4. Hunter.io (paid credits, only when a key exists and domain is known)
  if (domain && bag.has("hunter")) {
    try {
      const hunter = await hunterFind(bag, domain, name);
      if (hunter.email) {
        steps.push({ step: "Hunter.io", status: "found", detail: hunter.email });
        const result = finalize({
          email: hunter.email,
          confidence: "found",
          label: "Found",
          source: "Hunter.io",
          sourceUrl: `https://hunter.io/search/${encodeURIComponent(domain)}`,
        });
        result.verifiedBy = hunter.verification
          ? `Hunter verification: ${hunter.verification}`
          : hunter.score != null
            ? `Hunter confidence: ${hunter.score}%`
            : null;
        return result;
      }
      steps.push({ step: "Hunter.io", status: "empty", detail: "No email returned for this name and domain." });
    } catch (err) {
      steps.push({ step: "Hunter.io", status: "error", detail: errorMessage(err) });
    }
  } else {
    steps.push({
      step: "Hunter.io",
      status: "skipped",
      detail: !bag.has("hunter") ? "No Hunter key in Settings." : "Institution domain unknown.",
    });
  }

  // 5. Pattern guess with MX check and optional Mailboxlayer check
  let candidates: EmailCandidate[] = [];
  if (domain && !FREE_MAIL_DOMAINS.has(domain)) {
    mx = await hasMx(domain);
    if (mx && bag.has("mailboxlayer") && bag.get("mailboxlayer")) {
      // Cap paid checks per professor to 3 candidates.
      for (const candidate of patternCandidates(name, domain, mx).slice(0, 3)) {
        const check = await mailboxlayerCheck(bag, candidate.email);
        if (check) {
          candidate.score = check.score;
          candidate.mx = check.mxFound;
          candidate.note = check.smtp === true ? "Mail server accepted the address" : check.formatValid ? "Format looks valid" : "Format looks wrong";
        }
      }
    }
    candidates = patternCandidates(name, domain, mx);
    const checked = candidates.filter((c) => c.score != null);
    const best = checked.filter((c) => (c.score || 0) >= 0.5 && c.mx !== false).sort((a, b) => (b.score || 0) - (a.score || 0))[0];
    if (best) {
      steps.push({ step: "Pattern guess", status: "found", detail: `${best.email} (${best.pattern}, score ${best.score})` });
      return finalize(
        {
          email: best.email,
          confidence: "guessed",
          label: "Guessed",
          source: "Pattern guess",
          sourceUrl: null,
        },
        candidates,
      );
    }
    steps.push({
      step: "Pattern guess",
      status: candidates.length ? "empty" : "skipped",
      detail: mx
        ? candidates.length
          ? bag.has("mailboxlayer")
            ? "Candidates were not confirmed by Mailboxlayer. Check them manually."
            : "Candidates built from the university pattern and MX check. Not verified."
          : "Could not build a name pattern."
        : `No mail server (MX record) found for ${domain}.`,
    });
  } else {
    steps.push({
      step: "Pattern guess",
      status: "skipped",
      detail: domain ? "Domain is a free-mail provider." : "Institution domain unknown.",
    });
  }

  notes.push("No public email was found in the free sources. Open the faculty page or directory and paste the address manually.");
  return finalize(
    {
      email: null,
      confidence: "none",
      label: "Not found",
      source: pageUrl ? "Faculty page has no matching email" : "No public source matched",
      sourceUrl: pageUrl,
    },
    candidates,
  );
}

/** Format check for manually entered emails. */
export function checkManualEmail(email: string): { email: string | null; note: string } {
  return validateEmailFormat(email);
}

export function validateEmailFormat(email: string): { email: string | null; note: string } {
  const clean = (email || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean)) {
    return { email: null, note: "That does not look like an email address." };
  }
  const domain = clean.split("@")[1];
  if (FREE_MAIL_DOMAINS.has(domain)) {
    return { email: clean, note: "This is a free-mail address. Check that it is the professor's official contact." };
  }
  return { email: clean, note: "Email format looks valid. The app has not verified this address." };
}

export function uniqueEmails(emails: string[]): string[] {
  return uniqueStrings(emails.map((e) => e.toLowerCase())).filter((e) => /@/.test(e));
}
