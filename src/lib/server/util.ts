// Small server helpers: IDs, text cleanup, dates, email patterns.

export function shortId(id: string | null | undefined): string {
  if (!id) return "";
  const value = String(id).trim();
  const match = value.match(/openalex\.org\/([A-Za-z]?\d+)\/?$/);
  if (match) return match[1];
  const tail = value.match(/([A-Za-z]?\d+)$/);
  return tail ? tail[1] : value;
}

export function openAlexUrl(id: string): string {
  if (/^https?:\/\//.test(id)) return id;
  return `https://openalex.org/${id}`;
}

export function doiUrl(doi: string | null | undefined): string | null {
  if (!doi) return null;
  const clean = doi.replace(/^https?:\/\/(dx\.)?doi\.org\//i, "").trim();
  return clean ? `https://doi.org/${clean}` : null;
}

export function splitName(fullName: string): { first: string; last: string } {
  let name = fullName.trim().replace(/\s+/g, " ");
  if (!name) return { first: "", last: "" };
  if (name.includes(",")) {
    const [last, rest] = name.split(",").map((s) => s.trim());
    return { first: (rest || "").split(" ")[0] || "", last: last || "" };
  }
  let parts = name.split(" ");
  if (parts.length === 1) return { first: parts[0], last: parts[0] };
  const suffixes = new Set(["jr.", "jr", "sr.", "sr", "ii", "iii", "iv", "phd", "ph.d."]);
  while (parts.length > 2 && suffixes.has(parts[parts.length - 1].toLowerCase())) {
    parts = parts.slice(0, -1);
  }
  return { first: parts[0], last: parts[parts.length - 1] };
}

export const FREE_MAIL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "yahoo.co.uk",
  "yahoo.fr",
  "yahoo.de",
  "yahoo.in",
  "hotmail.com",
  "hotmail.co.uk",
  "outlook.com",
  "live.com",
  "msn.com",
  "icloud.com",
  "me.com",
  "mac.com",
  "aol.com",
  "proton.me",
  "protonmail.com",
  "mail.com",
  "gmx.com",
  "gmx.de",
  "yandex.com",
  "yandex.ru",
  "qq.com",
  "163.com",
  "126.com",
  "foxmail.com",
  "rediffmail.com",
  "zoho.com",
  "tutanota.com",
  "researchgate.net",
  "example.com",
]);

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;

export function deobfuscate(text: string): string {
  return text
    .replace(/\s*\[\s*at\s*\]\s*/gi, "@")
    .replace(/\s*\(\s*at\s*\)\s*/gi, "@")
    .replace(/\s*\{\s*at\s*\}\s*/gi, "@")
    .replace(/\s*\[\s*dot\s*\]\s*/gi, ".")
    .replace(/\s*\(\s*dot\s*\)\s*/gi, ".")
    .replace(/\s*\{\s*dot\s*\}\s*/gi, ".");
}

export function extractEmails(text: string, opts?: { institutionalOnly?: boolean }): string[] {
  if (!text) return [];
  const cleaned = deobfuscate(text);
  const found = cleaned.match(EMAIL_RE) || [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of found) {
    const email = raw.toLowerCase().replace(/^[._-]+|[._-]+$/g, "").replace(/\.+$/, "");
    if (!email || email.length > 80) continue;
    if (/\.(png|jpe?g|gif|svg|webp|css|js)$/i.test(email)) continue;
    const domain = email.split("@")[1] || "";
    if (opts?.institutionalOnly && (FREE_MAIL_DOMAINS.has(domain) || /(^|\.)wixpress\.com$/.test(domain))) {
      continue;
    }
    if (!seen.has(email)) {
      seen.add(email);
      out.push(email);
    }
  }
  return out;
}

export function stripHtml(html: string): string {
  const noScripts = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ");
  const text = noScripts.replace(/<[^>]+>/g, " ");
  return decodeEntities(text).replace(/\s+/g, " ").trim();
}

export function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, code) => {
      const n = Number(code);
      return Number.isFinite(n) && n > 31 && n < 65536 ? String.fromCharCode(n) : " ";
    });
}

export function daysSince(dateStr: string | null | undefined): number | null {
  if (!dateStr) return null;
  const t = Date.parse(dateStr);
  if (!Number.isFinite(t)) return null;
  return (Date.now() - t) / 86_400_000;
}

export function monthsUntil(dateStr: string | null | undefined): number | null {
  if (!dateStr) return null;
  const t = Date.parse(dateStr);
  if (!Number.isFinite(t)) return null;
  return (t - Date.now()) / (30.44 * 86_400_000);
}

export function todayIso(): string {
  return new Date().toISOString();
}

export function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

export function round(n: number, digits = 2): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

export function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return text.slice(0, max - 1).trimEnd() + "…";
}

export function hostOf(url: string | null | undefined): string {
  if (!url) return "";
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
}

export function domainFromUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url.startsWith("http") ? url : `https://${url}`);
    if (FREE_MAIL_DOMAINS.has(u.hostname)) return null;
    return u.hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return null;
  }
}

export function uniqueStrings(values: (string | null | undefined)[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const v of values) {
    const clean = (v || "").trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}
