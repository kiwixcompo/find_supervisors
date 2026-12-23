"use client";

import { useEffect, useMemo, useState } from "react";
import type {
  DraftCheckItem,
  DraftRecord,
  DraftResponse,
  EvidencePaper,
  ProfessorDetail,
  SavedProfessor,
  Tone,
  WorkLite,
} from "@/lib/types";
import { apiErrorMessage, apiFetch } from "@/lib/client/api";
import { useSettings } from "@/lib/client/keys";
import { useProfile } from "@/lib/client/profile";
import { STORAGE_KEYS, useStored } from "@/lib/client/store";
import { Alert, CopyButton, Modal, Spinner, btnGhost, btnPrimary, btnSecondary, inputCls, labelCls } from "./ui";

export type ComposePayload = {
  detail: ProfessorDetail;
  works: WorkLite[];
  email: string | null;
  emailLabel: string | null;
};

const TONES: { value: Tone; label: string; hint: string }[] = [
  { value: "direct", label: "Direct", hint: "Short, friendly, no small talk." },
  { value: "warm", label: "Warm", hint: "Conversational, still specific." },
  { value: "technical", label: "Technical", hint: "Peer-to-peer, method-focused." },
];

function lastName(full: string): string {
  const parts = full.trim().split(/\s+/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : "Professor";
}

function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

export function EmailStudio({
  open,
  payload,
  onClose,
}: {
  open: boolean;
  payload: ComposePayload | null;
  onClose: () => void;
}) {
  const [profile] = useProfile();
  const [settings] = useSettings();
  const [, setSaved] = useStored<SavedProfessor[]>(STORAGE_KEYS.saved, []);
  const [, setDrafts] = useStored<DraftRecord[]>(STORAGE_KEYS.drafts, []);

  const [tone, setTone] = useState<Tone>("direct");
  const [customNote, setCustomNote] = useState("");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<DraftResponse | null>(null);
  const [subject, setSubject] = useState("");
  const [bodyText, setBodyText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const payloadId = payload?.detail.id;

  useEffect(() => {
    if (open) {
      setResult(null);
      setSubject("");
      setBodyText("");
      setError(null);
      setInfo(null);
      setCustomNote("");
      setTone(settings.tone || "direct");
    }
    // Reset only when the dialog opens or the professor changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, payloadId]);

  const email = payload?.email || null;
  const guessed = payload?.emailLabel === "Guessed";

  const mailtoHref = useMemo(() => {
    const query = [`subject=${encodeURIComponent(subject)}`, `body=${encodeURIComponent(bodyText)}`].join("&");
    return `mailto:${encodeURIComponent(email || "")}?${query}`;
  }, [email, subject, bodyText]);

  async function generate() {
    if (!payload) return;
    setError(null);
    setInfo(null);
    if (!profile.fullName.trim() || !profile.department.trim()) {
      setError("Add your full name and department in the profile bar first.");
      return;
    }
    if (!payload.works.length) {
      setError("Select at least one of the professor's papers in the profile first.");
      return;
    }
    setLoading(true);
    try {
      const evidenceWorks: EvidencePaper[] = payload.works.slice(0, 3).map((w) => ({
        title: w.title,
        year: w.year,
        venue: w.venue,
        finding: w.tldr || w.abstract || null,
        url: w.url,
      }));
      const partnerships = [
        ...new Set(payload.detail.coauthors.map((c) => c.institution).filter((x): x is string => Boolean(x))),
      ].slice(0, 4);
      const grants = payload.detail.grants
        .filter((g) => g.status === "active" || g.status === "recent")
        .slice(0, 3)
        .map((g) => `${g.funder || g.source}${g.title ? ` — ${g.title}` : ""}${g.end ? ` (ends ${g.end})` : ""}`);
      const recruitingNote =
        payload.detail.signals.labPage?.recruiting && payload.detail.signals.labPage.snippet
          ? payload.detail.signals.labPage.snippet
          : null;

      const res = await apiFetch<DraftResponse>("/api/draft", {
        tone,
        body: {
          professor: {
            id: payload.detail.id,
            name: payload.detail.name,
            institution: payload.detail.institution,
            topics: payload.detail.topics.map((t) => t.name),
            recentWorks: evidenceWorks,
            partnerships,
            grants,
            recruitingNote,
          },
          user: profile,
          tone,
          customNote: customNote.trim(),
        },
      });
      setResult(res);
      setSubject(res.subject || "");
      setBodyText(res.body || "");
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  function saveDraft() {
    if (!payload) return;
    if (!subject.trim() || !bodyText.trim()) {
      setError("Generate a draft before saving.");
      return;
    }
    const now = new Date().toISOString();
    const d = payload.detail;
    const record: DraftRecord = {
      id: `draft_${Date.now()}`,
      professorId: d.id,
      professorName: d.name,
      professorEmail: payload.email,
      kind: "initial",
      subject: subject.trim(),
      body: bodyText,
      provider: result?.provider,
      checks: result?.checks,
      sources: result?.sources,
      createdAt: now,
      tone,
    };
    setDrafts((prev) => [record, ...(Array.isArray(prev) ? prev : [])]);
    setSaved((prev) => {
      const list = Array.isArray(prev) ? prev : [];
      const existing = list.find((p) => p.id === d.id);
      if (existing) {
        return list.map((p) =>
          p.id === d.id
            ? {
                ...p,
                name: d.name,
                institution: d.institution,
                country: d.country,
                topics: d.topics.map((t) => t.name).slice(0, 5),
                email: payload.email || p.email,
                emailLabel: payload.emailLabel || p.emailLabel,
                status: p.status === "shortlisted" ? "drafted" : p.status,
                activityScore: d.activity.score,
                fundingScore: d.funding.score,
              }
            : p,
        );
      }
      const created: SavedProfessor = {
        id: d.id,
        name: d.name,
        institution: d.institution,
        country: d.country,
        topics: d.topics.map((t) => t.name).slice(0, 5),
        email: payload.email,
        emailLabel: payload.emailLabel,
        activityScore: d.activity.score,
        fundingScore: d.funding.score,
        status: "drafted",
        savedAt: now,
        notes: "",
      };
      return [created, ...list];
    });
    setInfo("Draft saved. Find it in Saved & tracker.");
  }

  const words = wordCount(bodyText);
  const copyAll = `Subject: ${subject}\n\n${bodyText}`;

  return (
    <Modal open={open && Boolean(payload)} onClose={onClose} label="Email draft" width="max-w-3xl">
      {payload ? (
        <div className="flex max-h-[92vh] flex-col">
          <header className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900">Email draft for Prof. {lastName(payload.detail.name)}</h2>
              <p className="truncate text-xs text-slate-500">
                {payload.detail.name} · {payload.detail.institution || "Institution unknown"} · {payload.works.length} selected paper
                {payload.works.length === 1 ? "" : "s"}
              </p>
              <p className="truncate text-xs text-slate-500">
                To: <span className="font-mono">{payload.email || "no email yet"}</span>
                {payload.emailLabel ? ` (${payload.emailLabel})` : ""}
              </p>
            </div>
            <button type="button" className={btnGhost} onClick={onClose}>
              Close ✕
            </button>
          </header>

          <div className="thin-scroll flex-1 space-y-4 overflow-y-auto px-5 py-4">
            {!result ? (
              <>
                {!profile.fullName.trim() || !profile.department.trim() ? (
                  <Alert kind="warn">Add your full name and department in the profile bar before you generate.</Alert>
                ) : null}
                {!profile.publications?.length ? (
                  <Alert kind="info">
                    Tip: add 1–2 of your publications in Settings. The draft will cite your work and pass the publication check.
                  </Alert>
                ) : null}

                <div>
                  <span className={labelCls}>Tone</span>
                  <div className="grid gap-2 sm:grid-cols-3">
                    {TONES.map((t) => (
                      <button
                        key={t.value}
                        type="button"
                        onClick={() => setTone(t.value)}
                        className={`rounded-lg border p-2 text-left text-xs transition ${
                          tone === t.value ? "border-indigo-500 bg-indigo-50" : "border-slate-200 hover:bg-slate-50"
                        }`}
                      >
                        <span className="block font-semibold text-slate-800">{t.label}</span>
                        <span className="text-slate-500">{t.hint}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <label className="block">
                  <span className={labelCls}>Optional note to include</span>
                  <textarea
                    className={inputCls}
                    rows={2}
                    maxLength={300}
                    value={customNote}
                    onChange={(e) => setCustomNote(e.target.value)}
                    placeholder="Example: I can start in October 2027. / I also have two years of industry experience in X."
                  />
                </label>

                <p className="text-xs leading-relaxed text-slate-500">
                  The draft uses only the selected papers, your profile, and the evidence on this page. The app checks length, citations
                  of their paper and yours, the funded-PhD ask, clichés, and question count. Free AI tiers may log inputs.
                </p>

                <button type="button" className={btnPrimary} onClick={generate} disabled={loading}>
                  {loading ? "Writing…" : result ? "Regenerate draft" : "Generate draft"}
                </button>
                {loading ? (
                  <div>
                    <Spinner label="Writing 150–210 words and checking the draft…" />
                  </div>
                ) : null}
              </>
            ) : (
              <>
                {result.error ? <Alert kind="warn">{result.error}</Alert> : null}
                {result.regenerated ? (
                  <Alert kind="info">The first draft failed a check, so the app rewrote it once.</Alert>
                ) : null}

                <div>
                  <span className={labelCls}>Subject</span>
                  <input className={inputCls} value={subject} onChange={(e) => setSubject(e.target.value)} />
                </div>
                <div>
                  <div className="flex items-center justify-between">
                    <span className={labelCls}>Body</span>
                    <span className="mb-1 text-[11px] text-slate-500">{words} words</span>
                  </div>
                  <textarea
                    className={`${inputCls} leading-relaxed`}
                    rows={13}
                    value={bodyText}
                    onChange={(e) => setBodyText(e.target.value)}
                  />
                  <p className="mt-1 text-[11px] text-slate-500">
                    Checks below apply to the generated text. Press Regenerate after big edits to run them again.
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-sm font-semibold text-slate-900">Draft checks</h4>
                    <span className={result.checks.pass ? "text-xs font-medium text-emerald-700" : "text-xs font-medium text-amber-700"}>
                      {result.checks.pass ? "All checks pass" : "Some checks failed"}
                    </span>
                  </div>
                  <ul className="mt-2 space-y-1.5">
                    {result.checks.items.map((item: DraftCheckItem) => (
                      <li key={item.id} className="flex items-start gap-2 text-xs">
                        <span className={item.ok ? "text-emerald-600" : "text-rose-600"} aria-hidden="true">
                          {item.ok ? "✓" : "✗"}
                        </span>
                        <span>
                          <span className="font-medium text-slate-800">{item.label}</span>
                          <span className="text-slate-500"> — {item.detail}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>

                {result.sources?.length ? (
                  <div className="rounded-xl border border-slate-200 p-3 text-xs">
                    <h4 className="mb-1 text-sm font-semibold text-slate-900">Fact sources (check before sending)</h4>
                    <ul className="space-y-1">
                      {result.sources.map((source, i) => (
                        <li key={i}>
                          {source.url ? (
                            <a className="text-indigo-600 hover:underline" href={source.url} target="_blank" rel="noreferrer">
                              {source.label} ↗
                            </a>
                          ) : (
                            <span className="text-slate-600">{source.label}</span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {guessed ? <Alert kind="warn">This address is a guess. Confirm it on the faculty page before you send.</Alert> : null}
                {!payload.email ? (
                  <Alert kind="info">No email was found yet. Copy the draft and send it to the address you find on the faculty page.</Alert>
                ) : null}

                <div className="flex flex-wrap gap-2">
                  <button type="button" className={btnPrimary} onClick={generate} disabled={loading}>
                    {loading ? "Rewriting…" : "Regenerate"}
                  </button>
                  <CopyButton text={copyAll} label="Copy email" />
                  <a
                    className={`${btnSecondary} ${!payload.email || !subject.trim() || !bodyText.trim() ? "pointer-events-none opacity-50" : ""}`}
                    href={mailtoHref}
                  >
                    Open in mail app
                  </a>
                  <button
                    type="button"
                    className={btnSecondary}
                    onClick={saveDraft}
                    disabled={!subject.trim() || !bodyText.trim()}
                  >
                    Save draft
                  </button>
                </div>
                <p className="text-[11px] text-slate-500">
                  Written by {result.provider}. Nothing is sent automatically. Read it once before you send.
                </p>
              </>
            )}

            {error ? <Alert kind="error">{error}</Alert> : null}
            {info ? <Alert kind="success">{info}</Alert> : null}
          </div>
        </div>
      ) : null}
    </Modal>
  );
}
