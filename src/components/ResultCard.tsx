"use client";

import type { SearchResult } from "@/lib/types";
import { countryLabel, daysAgoLabel, formatDate, formatNumber } from "@/lib/client/constants";
import { ScorePill, btnGhost, btnSecondary, chipCls } from "./ui";

export function ResultCard({
  result,
  saved,
  onOpen,
  onToggleSave,
}: {
  result: SearchResult;
  saved: boolean;
  onOpen: (id: string) => void;
  onToggleSave: (result: SearchResult) => void;
}) {
  const usefulReasons = (result.matchReasons || []).filter((r) => r.label !== "No strong overlap");

  return (
    <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm transition hover:border-indigo-200 hover:shadow-md">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <button
            type="button"
            onClick={() => onOpen(result.id)}
            className="text-left text-base font-semibold text-indigo-700 hover:underline"
          >
            {result.name}
          </button>
          <p className="mt-0.5 truncate text-xs text-slate-500">
            {[result.institution || "Institution unknown", countryLabel(result.country)].join(" · ")}
          </p>
        </div>
        <button
          type="button"
          className={btnGhost}
          onClick={() => onToggleSave(result)}
          aria-pressed={saved}
          title={saved ? "Remove from shortlist" : "Save to shortlist"}
        >
          {saved ? "★ Saved" : "☆ Save"}
        </button>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <ScorePill score={result.activity.score} label={result.activity.label} kind="activity" />
        <ScorePill score={result.funding.score} label={result.funding.label} kind="funding" />
        <span className={`${chipCls} bg-slate-100 text-slate-600`}>{result.seniority}</span>
        {result.orcid ? <span className={`${chipCls} bg-emerald-50 text-emerald-700`}>ORCID linked</span> : null}
      </div>

      <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-slate-600 sm:grid-cols-4">
        <div>
          <dt className="text-[11px] uppercase tracking-wide text-slate-400">Last paper</dt>
          <dd className="font-medium text-slate-800">
            {result.lastPublicationDate ? formatDate(result.lastPublicationDate) : "None in window"}
            {result.lastPublicationDate ? <span className="block text-[11px] font-normal text-slate-500">{daysAgoLabel(result.lastPublicationDate)}</span> : null}
          </dd>
        </div>
        <div>
          <dt className="text-[11px] uppercase tracking-wide text-slate-400">Papers 12 mo</dt>
          <dd className="font-medium text-slate-800">{result.works12m}</dd>
        </div>
        <div>
          <dt className="text-[11px] uppercase tracking-wide text-slate-400">h-index</dt>
          <dd className="font-medium text-slate-800">{result.hIndex}</dd>
        </div>
        <div>
          <dt className="text-[11px] uppercase tracking-wide text-slate-400">Citations</dt>
          <dd className="font-medium text-slate-800">{formatNumber(result.citedBy)}</dd>
        </div>
      </dl>

      {result.topics.length ? (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {result.topics.map((topic, i) => (
            <span key={`${topic.id}-${i}`} className={`${chipCls} bg-indigo-50 text-indigo-800`}>
              {topic.name}
            </span>
          ))}
        </div>
      ) : null}

      {usefulReasons.length ? (
        <ul className="mt-3 space-y-1 rounded-lg bg-emerald-50/70 px-3 py-2 text-xs text-emerald-900">
          {usefulReasons.map((reason, i) => (
            <li key={i}>
              <span className="font-semibold">{reason.label}:</span> {reason.detail}
            </li>
          ))}
        </ul>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] text-slate-500">
          {result.fundedWorks ? `${result.fundedWorks} funded paper${result.fundedWorks === 1 ? "" : "s"} in window · ` : ""}
          {result.lastOrCorresponding ? "Recent senior-author paper" : "No recent senior-author paper seen"}
        </span>
        <button type="button" className={btnSecondary} onClick={() => onOpen(result.id)}>
          Profile, email, grants →
        </button>
      </div>
    </article>
  );
}
