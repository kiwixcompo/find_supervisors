"use client";

import { useCallback } from "react";
import type { UserProfile } from "@/lib/types";
import { STORAGE_KEYS, useStored } from "./store";

export const DEFAULT_PROFILE: UserProfile = {
  fullName: "",
  department: "",
  university: "",
  email: "",
  degree: "",
  gradYear: "",
  targetStart: "",
  targetCountries: "",
  statement: "",
  keywords: "",
  publications: [],
  cvSummary: "",
  cvInterests: [],
  cvMethods: [],
  keepCvData: false,
};

export function normalizeProfile(raw: unknown): UserProfile {
  const obj = (raw && typeof raw === "object" ? raw : {}) as Partial<UserProfile>;
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  return {
    fullName: str(obj.fullName),
    department: str(obj.department),
    university: str(obj.university),
    email: str(obj.email),
    degree: str(obj.degree),
    gradYear: str(obj.gradYear),
    targetStart: str(obj.targetStart),
    targetCountries: str(obj.targetCountries),
    statement: str(obj.statement),
    keywords: str(obj.keywords),
    publications: Array.isArray(obj.publications)
      ? obj.publications
          .filter((p): p is NonNullable<typeof p> => Boolean(p) && typeof p === "object" && typeof p.title === "string")
          .map((p) => ({
            title: p.title.trim(),
            venue: typeof p.venue === "string" ? p.venue : "",
            year: typeof p.year === "string" ? p.year : p.year != null ? String(p.year) : "",
            summary: typeof p.summary === "string" ? p.summary : "",
            link: typeof p.link === "string" ? p.link : "",
          }))
      : [],
    cvSummary: str(obj.cvSummary),
    cvInterests: list(obj.cvInterests),
    cvMethods: list(obj.cvMethods),
    keepCvData: Boolean(obj.keepCvData),
  };
}

export function useProfile() {
  const [stored, setStored] = useStored<UserProfile>(STORAGE_KEYS.profile, DEFAULT_PROFILE);
  const profile = normalizeProfile(stored);
  const setProfile = useCallback(
    (updater: Partial<UserProfile> | ((prev: UserProfile) => UserProfile)) => {
      setStored((prev) => {
        const base = normalizeProfile(prev);
        return typeof updater === "function" ? updater(base) : { ...base, ...updater };
      });
    },
    [setStored],
  );
  return [profile, setProfile] as const;
}

export function mergeKeywords(existing: string | undefined, incoming: string[] | undefined): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of [...(existing || "").split(/[;,•\n]+/), ...(incoming || [])]) {
    const clean = item.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out.slice(0, 16).join(", ");
}
