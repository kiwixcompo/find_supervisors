"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { DraftRecord, FollowupResponse, SavedProfessor, TrackerStatus } from "@/lib/types";
import { apiErrorMessage, apiFetch } from "@/lib/client/api";
import { STATUS_OPTIONS, formatDate, statusMeta, todayInputValue } from "@/lib/client/constants";
import { useProfile } from "@/lib/client/profile";
import { STORAGE_KEYS, useStored } from "@/lib/client/store";
import { Alert, CopyButton, btnGhost, btnPrimary, btnSecondary, cardCls, chipCls, inputCls, labelCls } from "@/components/ui";

function downloadFile(filename: string, content: string, type: string): void {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function csvEscape(value: unknown): string {
  const text = value == null ? "" : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function mailtoFor(draft: DraftRecord): string {
  const query = `subject=${encodeURIComponent(draft.subject)}&body=${encodeURIComponent(draft.body)}`;
  return `mailto:${encodeURIComponent(draft.professorEmail || "")}?${query}`;
}

export default function SavedPage() {
  const [savedList, setSaved] = useStored<SavedProfessor[]>(STORAGE_KEYS.saved, []);
  const [drafts, setDrafts] = useStored<DraftRecord[]>(STORAGE_KEYS.drafts, []);
  const [profile] = useProfile();
  const [followupBusy, setFollowupBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const saved = useMemo(() => (Array.isArray(savedList) ? savedList : []), [savedList]);
  const draftList = useMemo(() => (Array.isArray(drafts) ? drafts : []), [drafts]);

  function updateSaved(id: string, patch: Partial<SavedProfessor>) {
    setSaved((prev) => (Array.isArray(prev) ? prev : []).map((p) => (p.id === id ? { ...p, ...patch } : p)));
  }

  function removeSaved(id: string) {
    setSaved((prev) => (Array.isArray(prev) ? prev : []).filter((p) => p.id !== id));
  }

  function setStatus(p: SavedProfessor, status: TrackerStatus) {
    const patch: Partial<SavedProfessor> = { status };
    if (status === "sent" && !p.sentAt) {
      patch.sentAt = new Date().toISOString();
      if (!p.followUpDue) patch.followUpDue = todayInputValue(12);
    }
    updateSaved(p.id, patch);
  }

  function exportCsv() {
    const header = [
      "name", "institution", "country", "email", "email_label", "status",
      "activity_score", "funding_score", "follow_up_due", "sent_at", "notes", "saved_at",
    ];
    const rows = saved.map((p) =>
      [p.name, p.institution, p.country, p.email, p.emailLabel, p.status, p.activityScore, p.fundingScore, p.followUpDue, p.sentAt, p.notes, p.savedAt]
        .map(csvEscape)
        .join(","),
    );
    downloadFile("findsupervisors-tracker.csv", [header.join(","), ...rows].join("\n"), "text/csv");
  }

  function exportJson() {
    downloadFile(
      "findsupervisors-saved.json",
      JSON.stringify({ exportedAt: new Date().toISOString(), saved, drafts: draftList }, null, 2),
      "application/json",
    );
  }

  function removeDraft(id: string) {
    setDrafts((prev) => (Array.isArray(prev) ? prev : []).filter((d) => d.id !== id));
  }

  async function makeFollowup(d: DraftRecord) {
    setError(null);
    setInfo(null);
    if (!profile.fullName.trim() || !profile.department.trim()) {
      setError("Add your full name and department in the profile bar on the Search page first.");
      return;
    }
    setFollowupBusy(d.id);
    try {
      const days = Math.max(1, Math.round((Date.now() - Date.parse(d.createdAt)) / 86_400_000));
      const res = await apiFetch<FollowupResponse>("/api/followup", {
        body: {
          professorName: d.professorName,
          user: profile,
          originalSubject: d.subject,
          originalBody: d.body,
          daysSince: Number.isFinite(days) ? days : null,
        },
      });
      const record: DraftRecord = {
        id: `draft_${Date.now()}`,
        professorId: d.professorId,
        professorName: d.professorName,
        professorEmail: d.professorEmail,
        kind: "followup",
        subject: res.subject,
        body: res.body,
        provider: res.provider,
        createdAt: new Date().toISOString(),
      };
      setDrafts((prev) => [record, ...(Array.isArray(prev) ? prev : [])]);
      setInfo(`Follow-up for ${d.professorName} saved below.`);
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setFollowupBusy(null);
    }
  }

  return (
    <div className="space-y-5">
      <section className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">Saved professors &amp; tracker</h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-600">
            Shortlist, status, notes, follow-up dates, and drafts. Stored in this browser. Export any time. Nothing is sent
            automatically.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={btnSecondary} onClick={exportCsv} disabled={!saved.length}>
            Export tracker (CSV)
          </button>
          <button type="button" className={btnSecondary} onClick={exportJson} disabled={!saved.length && !draftList.length}>
            Export data (JSON)
          </button>
        </div>
      </section>

      {error ? <Alert kind="error">{error}</Alert> : null}
      {info ? <Alert kind="success">{info}</Alert> : null}

      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-slate-900">Shortlist ({saved.length})</h2>
        {!saved.length ? (
          <div className={`${cardCls} p-5 text-sm text-slate-600`}>
            No saved professors yet. Search and press &quot;☆ Save&quot; on a result card, or save a profile from the drawer.{" "}
            <Link className="font-medium text-indigo-600 hover:underline" href="/">
              Go to search →
            </Link>
          </div>
        ) : (
          saved.map((p) => {
            const meta = statusMeta(p.status);
            const overdue = p.status === "sent" && Boolean(p.followUpDue) && (p.followUpDue as string) <= todayInputValue(0);
            return (
              <article key={p.id} className={`${cardCls} p-4`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="text-base font-semibold text-slate-900">{p.name}</h3>
                    <p className="text-xs text-slate-500">{[p.institution, p.country].filter(Boolean).join(" · ") || "Institution unknown"}</p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <span className={`${chipCls} ${meta.cls}`}>{meta.label}</span>
                      {overdue ? <span className={`${chipCls} bg-rose-100 text-rose-700`}>Follow-up due</span> : null}
                      {p.activityScore != null ? <span className={`${chipCls} bg-slate-100 text-slate-600`}>Activity {p.activityScore}</span> : null}
                      {p.fundingScore != null ? <span className={`${chipCls} bg-slate-100 text-slate-600`}>Funding {p.fundingScore}</span> : null}
                      {p.email ? (
                        <span className="break-all font-mono text-[11px] text-slate-600">{p.email}</span>
                      ) : (
                        <span className="text-[11px] text-slate-400">email not saved yet</span>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href={`/?prof=${encodeURIComponent(p.id)}&compose=1`} className={btnPrimary}>
                      Open profile &amp; draft
                    </Link>
                    <button type="button" className={btnGhost} onClick={() => removeSaved(p.id)}>
                      Remove
                    </button>
                  </div>
                </div>
                <div className="mt-3 grid gap-3 sm:grid-cols-3">
                  <label className="block">
                    <span className={labelCls}>Status</span>
                    <select className={inputCls} value={p.status} onChange={(e) => setStatus(p, e.target.value as TrackerStatus)}>
                      {STATUS_OPTIONS.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block">
                    <span className={labelCls}>Follow-up due</span>
                    <input
                      type="date"
                      className={inputCls}
                      value={p.followUpDue || ""}
                      onChange={(e) => updateSaved(p.id, { followUpDue: e.target.value || null })}
                    />
                    <span className="mt-1 block text-[11px] text-slate-500">Set to 12 days after you send.</span>
                  </label>
                  <label className="block">
                    <span className={labelCls}>Notes</span>
                    <textarea
                      className={inputCls}
                      rows={2}
                      value={p.notes || ""}
                      placeholder="Contact details, lab page remarks, dates…"
                      onChange={(e) => updateSaved(p.id, { notes: e.target.value })}
                    />
                  </label>
                </div>
                {p.topics?.length ? (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {p.topics.map((t, i) => (
                      <span key={i} className={`${chipCls} bg-indigo-50 text-indigo-800`}>
                        {t}
                      </span>
                    ))}
                  </div>
                ) : null}
              </article>
            );
          })
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-slate-900">Drafts ({draftList.length})</h2>
        {!draftList.length ? (
          <div className={`${cardCls} p-5 text-sm text-slate-600`}>
            No drafts yet. Open a professor profile and press &quot;Draft email&quot;.
          </div>
        ) : (
          draftList.map((d) => {
            const kindMeta =
              d.kind === "followup"
                ? { label: "Follow-up", cls: "bg-amber-100 text-amber-800" }
                : { label: "Initial email", cls: "bg-indigo-100 text-indigo-800" };
            const savedEntry = saved.find((p) => p.id === d.professorId);
            return (
              <article key={d.id} className={`${cardCls} p-4`}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">{d.professorName}</h3>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                      <span className={`${chipCls} ${kindMeta.cls}`}>{kindMeta.label}</span>
                      <span>{formatDate(d.createdAt)}</span>
                      {d.provider ? <span>· {d.provider}</span> : null}
                      {d.professorEmail ? <span className="font-mono">· {d.professorEmail}</span> : null}
                      {d.checks ? <span>· {d.checks.pass ? "checks pass" : "some checks failed"}</span> : null}
                    </div>
                  </div>
                  <button type="button" className={btnGhost} onClick={() => removeDraft(d.id)}>
                    Delete
                  </button>
                </div>
                <details className="mt-2">
                  <summary className="text-xs font-medium text-slate-700">Show email</summary>
                  <p className="mt-2 text-xs font-semibold text-slate-800">Subject: {d.subject}</p>
                  <pre className="mt-1 whitespace-pre-wrap rounded-lg bg-slate-50 p-3 font-sans text-sm leading-relaxed text-slate-700">
                    {d.body}
                  </pre>
                </details>
                <div className="mt-3 flex flex-wrap gap-2">
                  <CopyButton text={`Subject: ${d.subject}\n\n${d.body}`} label="Copy email" />
                  <a
                    className={`${btnSecondary} ${!d.professorEmail ? "pointer-events-none opacity-50" : ""}`}
                    href={mailtoFor(d)}
                    onClick={() => {
                      if (savedEntry && d.kind === "initial" && (savedEntry.status === "shortlisted" || savedEntry.status === "drafted")) {
                        setStatus(savedEntry, "sent");
                      }
                    }}
                  >
                    Open in mail app
                  </a>
                  {d.kind === "initial" ? (
                    <button
                      type="button"
                      className={btnSecondary}
                      onClick={() => void makeFollowup(d)}
                      disabled={followupBusy === d.id}
                    >
                      {followupBusy === d.id ? "Writing…" : "Generate follow-up"}
                    </button>
                  ) : null}
                  {savedEntry ? (
                    <Link href={`/?prof=${encodeURIComponent(d.professorId)}`} className={btnGhost}>
                      Open profile
                    </Link>
                  ) : null}
                </div>
              </article>
            );
          })
        )}
      </section>
    </div>
  );
}
