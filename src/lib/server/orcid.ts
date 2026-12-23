// ORCID public record: public email only (researchers control visibility).

import { cacheGet, cacheSet, TTL } from "./cache";
import { countCall } from "./budget";
import { fetchJson, paced } from "./http";
import { extractEmails } from "./util";

export async function orcidPublicEmail(orcid: string | null | undefined): Promise<string | null> {
  if (!orcid) return null;
  const id = orcid.replace(/^https?:\/\/orcid\.org\//i, "").trim();
  if (!/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/.test(id)) return null;
  const cacheKey = `orcid:v1:${id}`;
  const hit = cacheGet<string | null>(cacheKey);
  if (hit !== undefined) return hit;

  try {
    const data = await paced("orcid", 120, () =>
      fetchJson<Record<string, unknown>>(`https://pub.orcid.org/v3.0/${id}/person`, {
        headers: { accept: "application/json" },
        timeoutMs: 15_000,
      }),
    );
    countCall("orcid");
    const emails = (data as { emails?: { email?: unknown } })?.emails?.email;
    let found: string | null = null;
    if (Array.isArray(emails)) {
      for (const entry of emails) {
        let value: string | null = null;
        let visibility = "";
        if (typeof entry === "string") {
          value = entry;
        } else if (entry && typeof entry === "object") {
          const obj = entry as { email?: unknown; visibility?: unknown };
          if (typeof obj.email === "string") value = obj.email;
          if (typeof obj.visibility === "string") visibility = obj.visibility.toLowerCase();
        }
        if (!value) continue;
        if (visibility && visibility !== "public") continue;
        const valid = extractEmails(value);
        if (valid.length) {
          found = valid[0];
          break;
        }
      }
    }
    cacheSet(cacheKey, found, TTL.single);
    return found;
  } catch {
    return null;
  }
}
