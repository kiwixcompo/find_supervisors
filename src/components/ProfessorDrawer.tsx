"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { EmailFinding, GrantRecord, ProfessorDetail, SavedProfessor } from "@/lib/types";
import { hasMatchSignal, profileAlignment } from "@/lib/client/align";
import { apiErrorMessage } from "@/lib/client/api";
import { countryLabel, daysAgoLabel, formatDate, formatMoney, formatNumber } from "@/lib/client/constants";
import { CACHE_TTL, cachedApi } from "@/lib/client/idb";
import { useProfile } from "@/lib/client/profile";
import { STORAGE_KEYS, useStored } from "@/lib/client/store";
import type { ComposePayload } from "./EmailStudio";
import { Alert, CopyButton, Drawer, ScoreCard, Spinner, btnGhost, btnPrimary, btnSecondary, chipCls, inputCls } from "./ui";

type ManualEmail = { email: string; checkedAt: string };

const linkChip = `${chipCls} border border-slate-200 bg-white text-indigo-700 hover:bg-indigo-50`;

function lastNameOf(full: string): string {
  const parts = full.trim().split(/\s+/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : "Professor";
}

function orcidUrl(orcid: string): string {
  return `https://orcid.org/${orcid.replace(/^https?:\/\/orcid\.org\//i, "")}`;
}

function emailLabelCls(label: string | null | undefined): string {
  if (label === "Verified") return "bg-emerald-100 text-emerald-800";
  if (label === "Found") return "bg-sky-100 text-sky-800";
  if (label === "Guessed") return "bg-amber-100 text-amber-800";
  if (label === "Manual") return "bg-violet-100 text-violet-800";
  return "bg-slate-100 text-slate-600";
}

function fundingBadgeCls(level: ProfessorDetail["fundingBadge"]["level"]): { box: string; pill: string } {
  if (level === "verified_active") return { box: "border-emerald-200 bg-emerald-50/60", pill: "bg-emerald-100 text-emerald-800" };
  if (level === "recent_history") return { box: "border-sky-200 bg-sky-50/60", pill: "bg-sky-100 text-sky-800" };
  if (level === "paper_reported") return { box: "border-amber-200 bg-amber-50/60", pill: "bg-amber-100 text-amber-800" };
  return { box: "border-slate-200 bg-slate-50", pill: "bg-slate-200 text-slate-700" };
}

function grantChip(g: GrantRecord): { label: string; cls: string } {
  if (g.status === "active") return { label: "Active", cls: "bg-emerald-100 text-emerald-800" };
  if (g.status === "recent") return { label: "Ended recently", cls: "bg-amber-100 text-amber-800" };
  if (g.status === "ended") return { label: "Ended", cls: "bg-slate-100 text-slate-600" };
  return { label: "Status unknown", cls: "bg-slate-100 text-slate-600" };
}

function grantTime(g: GrantRecord): string {
  const bits: string[] = [];
  if (g.start) bits.push(`Start ${formatDate(g.start)}`);
  if (g.end) bits.push(`End ${formatDate(g.end)}`);
  if (g.status === "active" && g.runwayMonths != null) bits.push(`about ${Math.max(1, Math.round(g.runwayMonths))} months left`);
  if (g.role) bits.push(g.role);
  return bits.join(" · ");
}

export function ProfessorDrawer({
  professorId,
  onClose,
  onCompose,
  autoCompose = false,
  onAutoComposeHandled,
}: {
  professorId: string | null;
  onClose: () => void;
  onCompose: (payload: ComposePayload) => void;
  autoCompose?: boolean;
  onAutoComposeHandled?: () => void;
}) {
  const [profile] = useProfile();
  const [savedList, setSaved] = useStored<SavedProfessor[]>(STORAGE_KEYS.saved, []);
  const [overrides, setOverrides] = useStored<Record<string, ManualEmail>>(STORAGE_KEYS.emailOverrides, {});

  const [detail, setDetail] = useState<ProfessorDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [finding, setFinding] = useState<EmailFinding | null>(null);
  const [emailLoading, setEmailLoading] = useState(false);
  const [emailChecked, setEmailChecked] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [manualInput, setManualInput] = useState("");
  const [manualNote, setManualNote] = useState<string | null>(null);
  const autoRef = useRef(false);

  const fetchEmail = useCallback(async (d: ProfessorDetail, refresh: boolean) => {
    setEmailLoading(true);
    setEmailChecked(false);
    setEmailError(null);
    try {
      const { data } = await cachedApi<EmailFinding>(
        "/api/email/find",
        { name: d.name, orcid: d.orcid, institution: d.institution, homepageUrl: d.homepageUrl || null },
        CACHE_TTL.email,
        { bypass: refresh },
      );
      setFinding(data);
    } catch (err) {
      setEmailError(apiErrorMessage(err));
    } finally {
      setEmailLoading(false);
      setEmailChecked(true);
    }
  }, []);

  const load = useCallback(
    async (refresh: boolean) => {
      if (!professorId) return;
      setLoading(true);
      setError(null);
      setDetail(null);
      setFinding(null);
      setEmailChecked(false);
      try {
        const { data } = await cachedApi<ProfessorDetail>(
          `/api/professor?id=${encodeURIComponent(professorId)}${refresh ? "&refresh=1" : ""}`,
          undefined,
          CACHE_TTL.professor,
          { bypass: refresh },
        );
        setDetail(data);
        setSelectedIds(new Set(data.works.slice(0, 2).map((w) => w.id)));
        void fetchEmail(data, refresh);
      } catch (err) {
        setError(apiErrorMessage(err));
      } finally {
        setLoading(false);
      }
    },
    [professorId, fetchEmail],
  );

  useEffect(() => {
    autoRef.current = false;
    setManualInput("");
    setManualNote(null);
    if (professorId) {
      void load(false);
    } else {
      setDetail(null);
      setError(null);
      setFinding(null);
      setEmailError(null);
      setEmailChecked(false);
    }
  }, [professorId, load]);

  const manual = professorId ? (overrides || {})[professorId] : undefined;
  const effectiveEmail = manual?.email || finding?.email || null;
  const effectiveLabel = manual ? "Manual" : finding?.label || null;
  const isSaved = savedList.some((p) => p.id === professorId);

  // Auto-compose when opened from Saved with compose=1.
  useEffect(() => {
    if (!professorId || !detail || autoRef.current || !autoCompose || !emailChecked) return;
    autoRef.current = true;
    const works = detail.works.filter((w) => selectedIds.has(w.id));
    onCompose({
      detail,
      works: works.length ? works : detail.works.slice(0, 2),
      email: effectiveEmail,
      emailLabel: effectiveLabel,
    });
    onAutoComposeHandled?.();
  }, [professorId, detail, autoCompose, emailChecked, selectedIds, effectiveEmail, effectiveLabel, onCompose, onAutoComposeHandled]);

  function toggleWork(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSave() {
    if (!detail) return;
    setSaved((prev) => {
      const list = Array.isArray(prev) ? prev : [];
      if (list.some((p) => p.id === detail.id)) return list.filter((p) => p.id !== detail.id);
      const entry: SavedProfessor = {
        id: detail.id,
        name: detail.name,
        institution: detail.institution,
        country: detail.country,
        topics: detail.topics.map((t) => t.name).slice(0, 5),
        email: effectiveEmail,
        emailLabel: effectiveLabel,
        activityScore: detail.activity.score,
        fundingScore: detail.funding.score,
        status: "shortlisted",
        savedAt: new Date().toISOString(),
        notes: "",
      };
      return [entry, ...list];
    });
  }

  function saveManual() {
    if (!professorId) return;
    const clean = manualInput.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean)) {
      setManualNote("That does not look like an email address.");
      return;
    }
    setOverrides((prev) => ({ ...(prev || {}), [professorId]: { email: clean, checkedAt: new Date().toISOString() } }));
    setManualNote("Saved as your manual entry for this professor.");
    setManualInput("");
  }

  function removeManual() {
    if (!professorId) return;
    setOverrides((prev) => {
      const next = { ...(prev || {}) };
      delete next[professorId];
      return next;
    });
    setManualNote("Manual entry removed.");
  }

  function compose() {
    if (!detail) return;
    const works = detail.works.filter((w) => selectedIds.has(w.id));
    onCompose({
      detail,
      works: works.length ? works : detail.works.slice(0, 2),
      email: effectiveEmail,
      emailLabel: effectiveLabel,
    });
  }

  const alignment = detail ? profileAlignment(profile, { topics: detail.topics, works: detail.works }) : [];
  const selectedCount = detail ? detail.works.filter((w) => selectedIds.has(w.id)).length : 0;

  const arxiv = detail?.signals.arxiv || null;
  const bsky = detail?.signals.bluesky || null;
  const gh = detail?.signals.github || null;
  const lab = detail?.signals.labPage || null;
  const badgeCls = detail ? fundingBadgeCls(detail.fundingBadge.level) : null;

  return (
    <Drawer open={Boolean(professorId)} onClose={onClose} label="Professor profile">
      {loading && !detail ? (
        <div className="p-6">
          <Spinner label="Loading profile, papers, grants, and activity…" />
          <p className="mt-2 text-xs text-slate-500">This can take a few seconds on the first load. Results are cached after that.</p>
        </div>
      ) : null}

      {error && !detail ? (
        <div className="p-6">
          <Alert kind="error">{error}</Alert>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className={btnSecondary} onClick={() => void load(true)}>
              Try again
            </button>
            <button type="button" className={btnGhost} onClick={onClose}>
              Close
            </button>
          </div>
          <p className="mt-3 text-xs text-slate-500">
            This profile comes from the OpenAlex author ID in the link. Check the ID, or add a free OpenAlex key in Settings if the
            daily budget is used up.
          </p>
        </div>
      ) : null}

      {detail && badgeCls ? (
        <div className="flex min-h-full flex-col">
          <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-slate-200 bg-white/95 px-5 py-3 backdrop-blur">
            <div className="min-w-0">
              <h2 className="truncate text-base font-bold text-slate-900">{detail.name}</h2>
              <p className="truncate text-xs text-slate-500">
                {[detail.institution || "Institution unknown", countryLabel(detail.country)].join(" · ")}
              </p>
            </div>
            <button type="button" onClick={onClose} className={btnGhost} aria-label="Close profile">
              Close ✕
            </button>
          </div>

          <div className="space-y-6 px-5 py-5">
            {/* Identity links */}
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <a className={linkChip} href={detail.openAlexUrl} target="_blank" rel="noreferrer">
                OpenAlex ↗
              </a>
              {detail.orcid ? (
                <a className={linkChip} href={orcidUrl(detail.orcid)} target="_blank" rel="noreferrer">
                  ORCID ↗
                </a>
              ) : null}
              {detail.homepageUrl ? (
                <a className={linkChip} href={detail.homepageUrl} target="_blank" rel="noreferrer">
                  Institution page ↗
                </a>
              ) : null}
              <span className={`${chipCls} bg-slate-100 text-slate-600`}>
                {detail.seniority}
                {detail.firstYear ? ` · since ${detail.firstYear}` : ""}
              </span>
              <span className={`${chipCls} bg-slate-100 text-slate-600`}>h-index {detail.hIndex}</span>
              <span className={`${chipCls} bg-slate-100 text-slate-600`}>{formatNumber(detail.citedBy)} citations</span>
              <span className={`${chipCls} bg-slate-100 text-slate-600`}>{formatNumber(detail.worksCount)} works</span>
            </div>

            {lab?.negative ? (
              <Alert kind="warn">
                <span className="font-semibold">Red flag on the lab page:</span>{" "}
                {lab.signals.length ? lab.signals.join("; ") : "not accepting students"}.
                {lab.snippet ? <span className="mt-1 block italic">“{lab.snippet}”</span> : null}
                {lab.url ? (
                  <a className="mt-1 block font-medium underline" href={lab.url} target="_blank" rel="noreferrer">
                    Open the page ↗
                  </a>
                ) : null}
              </Alert>
            ) : null}

            {detail.fundingBadge.level === "verified_active" &&
            detail.fundingBadge.runwayMonths != null &&
            detail.fundingBadge.runwayMonths < 12 ? (
              <Alert kind="warn">
                Short grant runway: the best verified grant ends in about{" "}
                {Math.max(1, Math.round(detail.fundingBadge.runwayMonths))} months. Ask about renewal and current openings.
              </Alert>
            ) : null}

            {detail.notes.length ? (
              <details className="text-xs text-slate-600">
                <summary className="font-medium text-slate-700">Data notes ({detail.notes.length})</summary>
                <ul className="mt-1 list-disc space-y-1 pl-4">
                  {detail.notes.map((note, i) => (
                    <li key={i}>{note}</li>
                  ))}
                </ul>
              </details>
            ) : null}

            {/* Scores */}
            <section>
              <h3 className="mb-2 text-sm font-semibold text-slate-900">Signals</h3>
              <div className="grid gap-3 md:grid-cols-2">
                <ScoreCard
                  title="Activity & responsiveness proxy"
                  subtitle="Is this professor active in public now? It is not a reply promise."
                  result={detail.activity}
                  kind="activity"
                />
                <ScoreCard
                  title="Funding signal"
                  subtitle="Capacity to sponsor. It is not an open PhD seat."
                  result={detail.funding}
                  kind="funding"
                />
              </div>
            </section>

            {/* Alignment */}
            <section className="rounded-xl border border-indigo-100 bg-indigo-50/60 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900">Why you match</h3>
                {profile.fullName ? (
                  <span className="text-[11px] text-slate-500">
                    {profile.fullName}
                    {profile.department ? ` · ${profile.department}` : ""}
                  </span>
                ) : null}
              </div>
              {alignment.length ? (
                <ul className="mt-2 space-y-1 text-xs text-slate-700">
                  {alignment.map((reason, i) => (
                    <li key={i}>
                      <span className="font-semibold text-indigo-800">{reason.label}:</span> {reason.detail}
                    </li>
                  ))}
                </ul>
              ) : hasMatchSignal(profile) ? (
                <p className="mt-1 text-xs text-slate-600">
                  No strong shared words in the top topics or recent titles. Read the fingerprint and pick a paper that truly connects to
                  your work.
                </p>
              ) : (
                <p className="mt-1 text-xs text-slate-600">
                  Add keywords in Settings or upload a CV to see your alignment. The alignment is also used to personalise the email draft.
                </p>
              )}
            </section>

            {/* Email */}
            <section className="rounded-xl border border-slate-200 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900">Contact email</h3>
                <div className="flex items-center gap-2">
                  {emailLoading ? <Spinner label="Searching public sources…" /> : null}
                  {effectiveLabel ? <span className={`${chipCls} ${emailLabelCls(effectiveLabel)}`}>{effectiveLabel}</span> : null}
                </div>
              </div>

              {emailError ? (
                <Alert kind="warn" className="mt-3">
                  Email lookup failed: {emailError}
                </Alert>
              ) : null}

              {effectiveEmail ? (
                <div className="mt-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="break-all font-mono text-sm font-semibold text-slate-900">{effectiveEmail}</span>
                    <CopyButton text={effectiveEmail} label="Copy email" />
                  </div>
                  <p className="mt-2 text-xs text-slate-600">
                    {manual ? (
                      "Your manual entry."
                    ) : finding ? (
                      <>
                        Source: <span className="font-medium">{finding.source}</span>
                        {finding.verifiedBy ? ` · ${finding.verifiedBy}` : ""}
                        {finding.mx != null ? ` · mail server (MX): ${finding.mx ? "found" : "not found"}` : ""}
                      </>
                    ) : null}
                  </p>
                  {finding?.sourceUrl && !manual ? (
                    <a
                      className="mt-1 inline-block text-xs font-medium text-indigo-600 hover:underline"
                      href={finding.sourceUrl}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Open source page ↗
                    </a>
                  ) : null}
                  {finding?.label === "Guessed" && !manual ? (
                    <Alert kind="warn" className="mt-2">
                      This address is a guess built from the university pattern {finding.mx ? "and the domain has a mail server" : ""}.
                      Confirm it on the faculty page before sending.
                    </Alert>
                  ) : null}
                </div>
              ) : !emailLoading && emailChecked ? (
                <div className="mt-3 space-y-2">
                  <Alert kind="info">
                    No public email was found in the free sources. Open the faculty page or directory, then paste the address below.
                  </Alert>
                  <div className="flex flex-wrap gap-1.5 text-xs">
                    {finding?.directoryUrl || detail.homepageUrl ? (
                      <a className={linkChip} href={(finding?.directoryUrl || detail.homepageUrl) as string} target="_blank" rel="noreferrer">
                        Open faculty / institution page ↗
                      </a>
                    ) : null}
                    <a className={linkChip} href={detail.openAlexUrl} target="_blank" rel="noreferrer">
                      OpenAlex profile ↗
                    </a>
                  </div>
                </div>
              ) : null}

              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className={btnGhost}
                  onClick={() => void fetchEmail(detail, true)}
                  disabled={emailLoading}
                >
                  Find email again
                </button>
                <span className="text-[11px] text-slate-500">
                  Free sources run first. Hunter and Mailboxlayer run only if you added keys.
                </span>
              </div>

              {finding?.candidates?.length ? (
                <div className="mt-3">
                  <p className="text-xs font-semibold text-slate-700">Guessed candidates (not confirmed)</p>
                  <ul className="mt-1 space-y-1 text-xs">
                    {finding.candidates.map((c) => (
                      <li key={c.email} className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-slate-700">{c.email}</span>
                        <span className="text-slate-400">{c.pattern}</span>
                        {c.mx != null ? <span className="text-slate-400">{c.mx ? "MX ok" : "no MX"}</span> : null}
                        {c.score != null ? <span className="text-slate-400">score {c.score}</span> : null}
                        <CopyButton text={c.email} label="Copy" className="text-[11px] font-medium text-indigo-600 hover:underline" />
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {finding?.notes?.length ? (
                <ul className="mt-2 space-y-1 text-[11px] text-slate-500">
                  {finding.notes.map((note, i) => (
                    <li key={i}>{note}</li>
                  ))}
                </ul>
              ) : null}

              <details className="mt-3 text-xs">
                <summary className="font-medium text-slate-700">Add or correct the email manually</summary>
                <div className="mt-2 flex flex-wrap gap-2">
                  <input
                    className={`${inputCls} max-w-xs flex-1`}
                    placeholder="name@university.edu"
                    value={manualInput}
                    onChange={(e) => setManualInput(e.target.value)}
                  />
                  <button type="button" className={btnSecondary} onClick={saveManual}>
                    Save email
                  </button>
                  {manual ? (
                    <button type="button" className={btnGhost} onClick={removeManual}>
                      Remove manual entry
                    </button>
                  ) : null}
                </div>
                {manualNote ? <p className="mt-1 text-slate-600">{manualNote}</p> : null}
                <p className="mt-1 text-[11px] text-slate-500">Manual entries stay in this browser. The app checks the format only.</p>
              </details>

              {finding?.steps?.length ? (
                <details className="mt-2 text-xs text-slate-600">
                  <summary className="font-medium text-slate-700">How the email lookup ran ({finding.steps.length} steps)</summary>
                  <ul className="mt-2 space-y-1.5">
                    {finding.steps.map((step, i) => (
                      <li key={i} className="flex items-start gap-2">
                        <span
                          className={
                            step.status === "found" ? "text-emerald-600" : step.status === "error" ? "text-rose-600" : "text-slate-400"
                          }
                        >
                          {step.status === "found" ? "✓" : step.status === "error" ? "✗" : "–"}
                        </span>
                        <span>
                          <span className="font-medium text-slate-700">{step.step}:</span> {step.detail || step.status}
                        </span>
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </section>

            {/* Funding */}
            <section>
              <h3 className="mb-2 text-sm font-semibold text-slate-900">Funding and grants</h3>
              <div className={`rounded-xl border p-3 ${badgeCls.box}`}>
                <span className={`${chipCls} ${badgeCls.pill}`}>{detail.fundingBadge.label}</span>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-700">{detail.fundingBadge.detail}</p>
              </div>

              {detail.grants.length ? (
                <ul className="mt-3 space-y-2">
                  {detail.grants.map((g, i) => {
                    const chip = grantChip(g);
                    const time = grantTime(g);
                    return (
                      <li key={`${g.source}-${g.id || i}`} className="rounded-lg border border-slate-200 p-3 text-xs">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0">
                            {g.url ? (
                              <a
                                href={g.url}
                                target="_blank"
                                rel="noreferrer"
                                className="font-semibold text-slate-900 hover:text-indigo-700 hover:underline"
                              >
                                {g.title} ↗
                              </a>
                            ) : (
                              <span className="font-semibold text-slate-900">{g.title}</span>
                            )}
                            <p className="mt-0.5 text-slate-500">{[g.source, g.funder, g.org].filter(Boolean).join(" · ")}</p>
                          </div>
                          <div className="flex shrink-0 flex-wrap gap-1.5">
                            <span className={`${chipCls} ${chip.cls}`}>{chip.label}</span>
                            {g.amount != null ? (
                              <span className={`${chipCls} bg-slate-100 text-slate-700`}>{formatMoney(g.amount, g.currency)}</span>
                            ) : null}
                          </div>
                        </div>
                        {time ? <p className="mt-1 text-[11px] text-slate-500">{time}</p> : null}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="mt-3 text-xs text-slate-500">No external grant record was matched by name and institution.</p>
              )}

              {detail.openAlexFunders.length || detail.openAlexAwards.length ? (
                <div className="mt-3">
                  <p className="text-xs font-semibold text-slate-700">Funder and award names on recent papers (OpenAlex)</p>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {[...detail.openAlexFunders, ...detail.openAlexAwards].slice(0, 12).map((name, i) => (
                      <span key={`${name}-${i}`} className={`${chipCls} bg-slate-100 text-slate-700`}>
                        {name}
                      </span>
                    ))}
                  </div>
                </div>
              ) : null}

              <p className="mt-3 text-[11px] leading-snug text-slate-500">
                Signal only. A grant proves capacity, not an open funded PhD seat or eligibility for your nationality. Check the group
                page and ask.
              </p>
            </section>

            {/* Fingerprint */}
            <section>
              <h3 className="mb-2 text-sm font-semibold text-slate-900">Research fingerprint</h3>
              {detail.topics.length ? (
                <div className="flex flex-wrap gap-1.5">
                  {detail.topics.map((t, i) => (
                    <span
                      key={`${t.id}-${i}`}
                      title={[t.subfield, t.field].filter(Boolean).join(" · ")}
                      className={`${chipCls} bg-indigo-50 text-indigo-800`}
                    >
                      {t.name}
                      {t.subfield ? <span className="font-normal text-indigo-500"> · {t.subfield}</span> : null}
                    </span>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-slate-500">No topics on the OpenAlex author record.</p>
              )}

              {detail.coauthors.length ? (
                <div className="mt-3">
                  <p className="text-xs font-semibold text-slate-700">Frequent co-authors and partners (last 5 years)</p>
                  <ul className="mt-1 grid gap-1 text-xs text-slate-600 sm:grid-cols-2">
                    {detail.coauthors.map((c) => (
                      <li key={c.id} className="flex items-baseline justify-between gap-2">
                        <span className="truncate">
                          {c.name}
                          {c.institution ? <span className="text-slate-400"> · {c.institution}</span> : null}
                        </span>
                        <span className="shrink-0 text-slate-400">
                          {c.works} paper{c.works === 1 ? "" : "s"}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </section>

            {/* Publications */}
            <section>
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900">Recent publications (last 5 years)</h3>
                <span className="text-[11px] text-slate-500">Selected: {selectedCount} · pick 1–2 for the email</span>
              </div>
              {detail.works.length ? (
                <ul className="space-y-2">
                  {detail.works.map((w) => {
                    const selected = selectedIds.has(w.id);
                    return (
                      <li key={w.id} className={`rounded-lg border p-3 ${selected ? "border-indigo-300 bg-indigo-50/40" : "border-slate-200"}`}>
                        <label className="flex items-start gap-2">
                          <input
                            type="checkbox"
                            className="mt-1 h-4 w-4 accent-indigo-600"
                            checked={selected}
                            onChange={() => toggleWork(w.id)}
                          />
                          <span className="min-w-0">
                            <span className="block text-sm font-medium text-slate-900">
                              {w.url ? (
                                <a href={w.url} target="_blank" rel="noreferrer" className="hover:text-indigo-700 hover:underline">
                                  {w.title}
                                </a>
                              ) : (
                                w.title
                              )}
                            </span>
                            <span className="mt-0.5 block text-[11px] text-slate-500">
                              {[formatDate(w.date), w.venue, `${w.citedBy} citation${w.citedBy === 1 ? "" : "s"}`]
                                .filter(Boolean)
                                .join(" · ")}
                            </span>
                          </span>
                        </label>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 pl-6">
                          {w.type === "preprint" ? <span className={`${chipCls} bg-violet-50 text-violet-700`}>Preprint</span> : null}
                          {w.isLastAuthor ? <span className={`${chipCls} bg-slate-100 text-slate-600`}>Last author</span> : null}
                          {w.isCorresponding ? <span className={`${chipCls} bg-slate-100 text-slate-600`}>Corresponding</span> : null}
                          {w.funders.slice(0, 2).map((f, i) => (
                            <span key={i} className={`${chipCls} bg-emerald-50 text-emerald-700`}>
                              Funded: {f}
                            </span>
                          ))}
                          {w.oaUrl ? (
                            <a href={w.oaUrl} target="_blank" rel="noreferrer" className="text-[11px] font-medium text-indigo-600 hover:underline">
                              Open PDF ↗
                            </a>
                          ) : null}
                        </div>
                        {w.tldr || w.abstract ? (
                          <p className="mt-1.5 pl-6 text-xs leading-relaxed text-slate-600">{w.tldr || w.abstract}</p>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="text-xs text-slate-500">No recent works were loaded. Check the OpenAlex profile.</p>
              )}
            </section>

            {/* Activity */}
            <section>
              <h3 className="mb-2 text-sm font-semibold text-slate-900">Online activity</h3>
              <dl className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                <div className="rounded-lg bg-slate-50 p-2">
                  <dt className="text-[11px] text-slate-500">Newest work</dt>
                  <dd className="font-medium text-slate-800">
                    {detail.signals.lastPublicationDate ? formatDate(detail.signals.lastPublicationDate) : "—"}
                  </dd>
                </div>
                <div className="rounded-lg bg-slate-50 p-2">
                  <dt className="text-[11px] text-slate-500">Papers last 12 mo</dt>
                  <dd className="font-medium text-slate-800">{detail.signals.works12m}</dd>
                </div>
                <div className="rounded-lg bg-slate-50 p-2">
                  <dt className="text-[11px] text-slate-500">Papers last 24 mo</dt>
                  <dd className="font-medium text-slate-800">{detail.signals.works24m}</dd>
                </div>
                <div className="rounded-lg bg-slate-50 p-2">
                  <dt className="text-[11px] text-slate-500">New co-authors (24 mo)</dt>
                  <dd className="font-medium text-slate-800">{detail.signals.newCoauthors24m}</dd>
                </div>
              </dl>

              <div className="mt-3 space-y-3 text-xs">
                {arxiv ? (
                  <div>
                    <p className="font-semibold text-slate-700">arXiv preprints ({arxiv.count12m} in last 12 months)</p>
                    {arxiv.papers.length ? (
                      <ul className="mt-1 space-y-1">
                        {arxiv.papers.map((p, i) => (
                          <li key={i}>
                            <a href={p.url} target="_blank" rel="noreferrer" className="text-indigo-600 hover:underline">
                              {p.title} ↗
                            </a>{" "}
                            <span className="text-slate-400">
                              · {formatDate(p.date)} ({daysAgoLabel(p.date)})
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-slate-500">No recent arXiv papers matched this name.</p>
                    )}
                  </div>
                ) : null}

                {bsky ? (
                  <div>
                    <p className="font-semibold text-slate-700">
                      Bluesky:{" "}
                      <a
                        className="font-normal text-indigo-600 hover:underline"
                        href={`https://bsky.app/profile/${bsky.handle}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        @{bsky.handle} ↗
                      </a>
                    </p>
                    <p className="text-slate-500">
                      {bsky.lastPost
                        ? `Last post ${daysAgoLabel(bsky.lastPost)} · ${bsky.posts90d} post${bsky.posts90d === 1 ? "" : "s"} in 90 days`
                        : "No posts found."}
                    </p>
                    {bsky.posts.length ? (
                      <ul className="mt-1 space-y-1">
                        {bsky.posts.slice(0, 3).map((p, i) => (
                          <li key={i} className="rounded bg-slate-50 px-2 py-1 text-slate-600">
                            {p.url ? (
                              <a href={p.url} target="_blank" rel="noreferrer" className="hover:underline">
                                {p.text} ↗
                              </a>
                            ) : (
                              p.text
                            )}{" "}
                            <span className="text-slate-400">· {formatDate(p.date)}</span>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                ) : null}

                {gh ? (
                  <div>
                    <p className="font-semibold text-slate-700">
                      GitHub:{" "}
                      <a className="font-normal text-indigo-600 hover:underline" href={gh.htmlUrl} target="_blank" rel="noreferrer">
                        {gh.login} ↗
                      </a>
                    </p>
                    <p className="text-slate-500">
                      {gh.lastEvent
                        ? `Last public event ${daysAgoLabel(gh.lastEvent)} · ${gh.events90d} in 90 days`
                        : "No public events found."}
                    </p>
                  </div>
                ) : null}

                <div>
                  <p className="font-semibold text-slate-700">Lab / faculty page</p>
                  {lab?.fetched ? (
                    <div className="mt-0.5 text-slate-500">
                      {lab.url ? (
                        <a href={lab.url} target="_blank" rel="noreferrer" className="text-indigo-600 hover:underline">
                          Open page ↗
                        </a>
                      ) : null}
                      {lab.url ? " · " : ""}
                      {lab.recruiting
                        ? "Recruiting language found"
                        : lab.negative
                          ? "Negative signal found"
                          : "No recruiting phrase found"}
                      {lab.snippet ? (
                        <span className="mt-1 block rounded bg-slate-50 px-2 py-1 italic text-slate-600">“{lab.snippet}”</span>
                      ) : null}
                    </div>
                  ) : (
                    <p className="text-slate-500">
                      {lab?.url ? (
                        <>
                          Found{" "}
                          <a href={lab.url} target="_blank" rel="noreferrer" className="text-indigo-600 hover:underline">
                            a page ↗
                          </a>
                          , but it could not be read.
                        </>
                      ) : (
                        "No official lab page found. Add an Exa key in Settings to search for it automatically."
                      )}
                    </p>
                  )}
                </div>

                {!arxiv && !bsky && !gh ? (
                  <p className="text-slate-500">
                    No arXiv, Bluesky, or GitHub account was matched by name and institution. The score uses papers and the lab page only.
                  </p>
                ) : null}

                <p className="text-[11px] leading-snug text-slate-500">
                  Social accounts are matched by name plus institution or bio. Open the links to confirm they are the right person.
                  Public posts are a freshness signal, not a reply promise.
                </p>
              </div>
            </section>
          </div>

          <div className="sticky bottom-0 flex flex-wrap items-center gap-2 border-t border-slate-200 bg-white/95 px-5 py-3 backdrop-blur">
            <button type="button" className={btnPrimary} onClick={compose}>
              Draft email to Prof. {lastNameOf(detail.name)}
            </button>
            <button type="button" className={btnSecondary} onClick={toggleSave} aria-pressed={isSaved}>
              {isSaved ? "★ Saved" : "☆ Save to shortlist"}
            </button>
            <span className="ml-auto text-[11px] text-slate-400">
              {detail.cached ? "From cache" : "Fresh"} · scores are signals, not facts
            </span>
          </div>
        </div>
      ) : null}
    </Drawer>
  );
}
