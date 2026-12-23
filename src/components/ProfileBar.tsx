"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import type { CvExtraction, UserProfile, UserPublication } from "@/lib/types";
import { apiErrorMessage, apiFetch } from "@/lib/client/api";
import { extractTextFromFile, scrubPersonalInfo } from "@/lib/client/cv";
import { hasMatchSignal } from "@/lib/client/align";
import { mergeKeywords, useProfile } from "@/lib/client/profile";
import { Alert, Field, Spinner, btnGhost, btnPrimary, btnSecondary, cardCls, inputCls } from "./ui";

type CvResponse = { extraction: CvExtraction; provider: string; note: string | null };

function mergePublications(existing: UserPublication[], incoming: UserPublication[] | undefined): UserPublication[] {
  const seen = new Set(existing.map((p) => p.title.trim().toLowerCase()));
  const out = [...existing];
  for (const pub of incoming || []) {
    const title = (pub.title || "").trim();
    if (!title) continue;
    const key = title.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...pub, title });
  }
  return out.slice(0, 12);
}

export function ProfileBar() {
  const [profile, setProfile] = useProfile();
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [cvText, setCvText] = useState<string | null>(null);
  const [scrubbed, setScrubbed] = useState(false);
  const [reading, setReading] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const canSearchCv = hasMatchSignal(profile);

  async function onFileChange(file: File | null) {
    if (!file) return;
    setError(null);
    setInfo(null);
    setReading(true);
    setCvText(null);
    setScrubbed(false);
    setFileName(file.name);
    try {
      const text = await extractTextFromFile(file);
      setCvText(text);
    } catch (err) {
      setError(apiErrorMessage(err));
      setFileName(null);
    } finally {
      setReading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  function scrub() {
    if (!cvText) return;
    setCvText(scrubPersonalInfo(cvText));
    setScrubbed(true);
  }

  async function extract() {
    if (!cvText) return;
    setExtracting(true);
    setError(null);
    setInfo(null);
    try {
      const res = await apiFetch<CvResponse>("/api/cv/extract", { body: { text: cvText } });
      const ex = res.extraction || {};
      setProfile((prev) => ({
        ...prev,
        fullName: prev.fullName || ex.name || "",
        department: prev.department || ex.department || "",
        degree: prev.degree || ex.degree || "",
        targetStart: prev.targetStart || ex.targetStart || "",
        cvSummary: ex.summary || prev.cvSummary || "",
        cvInterests: ex.researchInterests?.length ? ex.researchInterests : prev.cvInterests || [],
        cvMethods: ex.methods?.length ? ex.methods : prev.cvMethods || [],
        keywords: mergeKeywords(prev.keywords, ex.keywords),
        publications: mergePublications(prev.publications || [], ex.publications),
      }));
      setInfo(
        `Fields extracted (${res.provider}). Your profile is updated below.${res.note ? ` ${res.note}` : ""} Review the fields in Settings if you want to edit them.`,
      );
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setExtracting(false);
    }
  }

  function runCvSearch() {
    window.dispatchEvent(new CustomEvent("fs:cv-search"));
  }

  return (
    <section className={`${cardCls} p-4`} aria-label="Your profile">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Your profile</h2>
          <p className="text-xs text-slate-500">Saved in this browser. Name and department go into every email draft.</p>
        </div>
        <Link href="/settings" className="text-xs font-medium text-indigo-600 hover:underline">
          Full profile &amp; publications →
        </Link>
      </div>

      <div className="mt-3 grid gap-3 md:grid-cols-[1fr,1fr,auto]">
        <Field label="Full name">
          <input
            className={inputCls}
            value={profile.fullName}
            onChange={(e) => setProfile({ fullName: e.target.value })}
            placeholder="e.g. Amina Rahman"
            autoComplete="name"
          />
        </Field>
        <Field label="Department / current field">
          <input
            className={inputCls}
            value={profile.department}
            onChange={(e) => setProfile({ department: e.target.value })}
            placeholder="e.g. Computer Science"
          />
        </Field>
        <div className="flex flex-col justify-end gap-2 sm:flex-row md:items-end">
          <input
            ref={fileRef}
            type="file"
            accept=".pdf,.docx,.txt,.md,application/pdf,text/plain"
            className="hidden"
            onChange={(e) => onFileChange(e.target.files?.[0] || null)}
          />
          <button type="button" className={btnSecondary} onClick={() => fileRef.current?.click()} disabled={reading}>
            {reading ? "Reading CV…" : cvText ? "Change CV" : "Upload CV (optional)"}
          </button>
          <button
            type="button"
            className={btnPrimary}
            onClick={runCvSearch}
            disabled={!canSearchCv}
            title={
              canSearchCv
                ? "Search from your keywords, CV fields, and publications"
                : "Upload a CV or add keywords in Settings first"
            }
          >
            Search from my CV
          </button>
        </div>
      </div>

      {(profile.cvInterests?.length || profile.cvMethods?.length || profile.publications?.length || profile.keywords) ? (
        <div className="mt-2 flex flex-wrap gap-1.5 text-xs text-slate-600">
          {profile.cvInterests?.length ? (
            <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-indigo-700">CV interests: {profile.cvInterests.slice(0, 4).join(", ")}</span>
          ) : null}
          {profile.cvMethods?.length ? (
            <span className="rounded-full bg-slate-100 px-2 py-0.5">Methods: {profile.cvMethods.slice(0, 4).join(", ")}</span>
          ) : null}
          {profile.publications?.length ? (
            <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-700">
              {profile.publications.length} publication{profile.publications.length === 1 ? "" : "s"}
            </span>
          ) : null}
          {profile.keywords ? (
            <span className="rounded-full bg-slate-100 px-2 py-0.5">Keywords: {profile.keywords.slice(0, 60)}</span>
          ) : null}
        </div>
      ) : null}

      {error ? <Alert kind="error" className="mt-3">{error}</Alert> : null}
      {info ? <Alert kind="success" className="mt-3">{info}</Alert> : null}

      {cvText ? (
        <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-slate-600">
              <span className="font-semibold text-slate-800">{fileName}</span> · {cvText.length.toLocaleString()} characters read in your browser
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={btnGhost} onClick={scrub} disabled={scrubbed}>
                {scrubbed ? "Phone/address removed" : "Remove phone numbers & addresses"}
              </button>
              <button type="button" className={btnPrimary} onClick={extract} disabled={extracting || reading}>
                {extracting ? "Extracting…" : "Extract with AI"}
              </button>
              <button type="button" className={btnGhost} onClick={() => { setCvText(null); setFileName(null); }}>
                Discard
              </button>
            </div>
          </div>
          <p className="mt-2 text-[11px] leading-snug text-slate-500">
            The text is not saved to a server. When you click Extract with AI, it goes to your chosen AI provider. Free AI tiers may
            review or log inputs. Remove phone numbers and addresses first if you want to stay private. No file leaves your browser
            until that click.
          </p>
          <details className="mt-2">
            <summary className="text-xs font-medium text-slate-600">Show extracted text</summary>
            <textarea readOnly value={cvText} rows={7} className={`${inputCls} mt-2 font-mono text-[11px]`} />
          </details>
        </div>
      ) : null}

      {reading ? (
        <div className="mt-3">
          <Spinner label="Reading CV text in your browser…" />
        </div>
      ) : null}
    </section>
  );
}
