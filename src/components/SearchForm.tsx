"use client";

import { useEffect, useState } from "react";
import type { InstitutionLite, RecencyMonths, SearchFilters } from "@/lib/types";
import { apiErrorMessage, apiFetch } from "@/lib/client/api";
import { COUNTRIES, countryLabel } from "@/lib/client/constants";
import { CascadePicker, EMPTY_AREA, type AreaValue } from "./CascadePicker";
import { Alert, Spinner, btnGhost, btnPrimary, cardCls, chipCls, inputCls, labelCls } from "./ui";

export type UiFilters = {
  keyword: string;
  institutionIds: string[];
  institutions: { id: string; name: string; country?: string | null }[];
  countryCodes: string[];
  area: AreaValue;
  recencyMonths: number;
  seniority: "any" | "early" | "established" | "senior";
  minHIndex: number;
  minCitations: number;
  funding: "any" | "funded" | "funded12m";
  sort: "activity" | "funding" | "citations" | "newest";
};

export const DEFAULT_UI_FILTERS: UiFilters = {
  keyword: "",
  institutionIds: [],
  institutions: [],
  countryCodes: [],
  area: EMPTY_AREA,
  recencyMonths: 0,
  seniority: "any",
  minHIndex: 0,
  minCitations: 0,
  funding: "any",
  sort: "activity",
};

export function buildApiFilters(ui: UiFilters, limit = 24): SearchFilters {
  const filters: SearchFilters = {
    keyword: ui.keyword.trim() || undefined,
    institutionIds: ui.institutionIds.length ? ui.institutionIds : undefined,
    countryCodes: ui.countryCodes.length ? ui.countryCodes : undefined,
    recencyMonths: ui.recencyMonths as RecencyMonths,
    seniority: ui.seniority,
    minHIndex: ui.minHIndex || undefined,
    minCitations: ui.minCitations || undefined,
    funding: ui.funding,
    sort: ui.sort,
    limit,
  };
  if (ui.area.topicId) filters.topicIds = [ui.area.topicId];
  else if (ui.area.subfieldId) filters.subfieldIds = [ui.area.subfieldId];
  else if (ui.area.fieldId) filters.fieldIds = [ui.area.fieldId];
  else if (ui.area.domainId) filters.domainIds = [ui.area.domainId];
  return filters;
}

type Props = {
  value: UiFilters;
  onChange: (next: UiFilters) => void;
  onSearch: () => void;
  onReset: () => void;
  loading: boolean;
};

export function SearchForm({ value, onChange, onSearch, onReset, loading }: Props) {
  const [instQuery, setInstQuery] = useState("");
  const [suggestions, setSuggestions] = useState<InstitutionLite[]>([]);
  const [searchingInst, setSearchingInst] = useState(false);
  const [instError, setInstError] = useState<string | null>(null);

  useEffect(() => {
    const q = instQuery.trim();
    if (q.length < 2) {
      setSuggestions([]);
      setInstError(null);
      return;
    }
    let alive = true;
    setSearchingInst(true);
    const timer = window.setTimeout(() => {
      apiFetch<{ institutions: InstitutionLite[] }>(`/api/institutions?q=${encodeURIComponent(q)}`)
        .then((data) => {
          if (!alive) return;
          setSuggestions(data.institutions || []);
          setInstError(null);
        })
        .catch((err) => {
          if (!alive) return;
          setSuggestions([]);
          setInstError(apiErrorMessage(err));
        })
        .finally(() => {
          if (alive) setSearchingInst(false);
        });
    }, 400);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [instQuery]);

  function addInstitution(inst: InstitutionLite) {
    if (value.institutionIds.includes(inst.id)) {
      setInstQuery("");
      setSuggestions([]);
      return;
    }
    onChange({
      ...value,
      institutionIds: [...value.institutionIds, inst.id],
      institutions: [...value.institutions, { id: inst.id, name: inst.name, country: inst.country }],
    });
    setInstQuery("");
    setSuggestions([]);
  }

  function removeInstitution(id: string) {
    onChange({
      ...value,
      institutionIds: value.institutionIds.filter((x) => x !== id),
      institutions: value.institutions.filter((x) => x.id !== id),
    });
  }

  function addCountry(code: string) {
    if (!code || value.countryCodes.includes(code)) return;
    onChange({ ...value, countryCodes: [...value.countryCodes, code] });
  }

  function removeCountry(code: string) {
    onChange({ ...value, countryCodes: value.countryCodes.filter((x) => x !== code) });
  }

  return (
    <section className={`${cardCls} p-4`} aria-label="Search filters">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Find professors</h2>
          <p className="text-xs text-slate-500">
            Pick a university, country, research area, or keyword. Results are ranked from papers published in the last 24 months.
          </p>
        </div>
        <button type="button" className={btnGhost} onClick={onReset}>
          Reset filters
        </button>
      </div>

      <div className="mt-4 grid gap-3 md:grid-cols-2">
        <label className="block">
          <span className={labelCls}>Keyword (title or abstract)</span>
          <input
            className={inputCls}
            value={value.keyword}
            onChange={(e) => onChange({ ...value, keyword: e.target.value })}
            placeholder="e.g. protein folding, causal inference, perovskite solar cells"
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                onSearch();
              }
            }}
          />
        </label>

        <div className="relative block">
          <label className="block">
            <span className={labelCls}>University or research institute</span>
            <input
              className={inputCls}
              value={instQuery}
              onChange={(e) => setInstQuery(e.target.value)}
              placeholder="Type a name, e.g. MIT, Oxford, ETH Zurich"
              onKeyDown={(e) => {
                if (e.key === "Escape") setSuggestions([]);
                if (e.key === "Enter" && suggestions.length) {
                  e.preventDefault();
                  addInstitution(suggestions[0]);
                }
              }}
            />
          </label>
          {searchingInst ? (
            <div className="mt-1 px-1">
              <Spinner label="Looking up institutions…" />
            </div>
          ) : null}
          {instError ? <p className="mt-1 text-xs text-rose-600">{instError}</p> : null}
          {suggestions.length ? (
            <ul className="absolute left-0 right-0 z-20 mt-1 max-h-64 overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-lg">
              {suggestions.map((inst) => (
                <li key={inst.id}>
                  <button
                    type="button"
                    className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-indigo-50"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => addInstitution(inst)}
                  >
                    <span className="truncate text-slate-800">{inst.name}</span>
                    <span className="shrink-0 text-xs text-slate-500">{inst.country || ""}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {value.institutions.length ? (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {value.institutions.map((inst) => (
                <span key={inst.id} className={`${chipCls} bg-indigo-50 text-indigo-800`}>
                  {inst.name}
                  <button
                    type="button"
                    aria-label={`Remove ${inst.name}`}
                    className="ml-0.5 text-indigo-500 hover:text-indigo-800"
                    onClick={() => removeInstitution(inst.id)}
                  >
                    ✕
                  </button>
                </span>
              ))}
            </div>
          ) : null}
        </div>
      </div>

      <div className="mt-4">
        <span className={labelCls}>Research area and subcategories</span>
        <CascadePicker value={value.area} onChange={(area) => onChange({ ...value, area })} />
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <label className="block">
            <span className={labelCls}>Country</span>
            <select
              className={inputCls}
              value=""
              onChange={(e) => {
                addCountry(e.target.value);
                e.target.value = "";
              }}
            >
              <option value="">Add a country…</option>
              {COUNTRIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          {value.countryCodes.length ? (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {value.countryCodes.map((code) => (
                <span key={code} className={`${chipCls} bg-slate-100 text-slate-700`}>
                  {countryLabel(code)}
                  <button
                    type="button"
                    aria-label={`Remove ${countryLabel(code)}`}
                    className="ml-0.5 text-slate-400 hover:text-slate-700"
                    onClick={() => removeCountry(code)}
                  >
                    ✕
                  </button>
                </span>
              ))}
            </div>
          ) : (
            <p className="mt-1 text-[11px] text-slate-500">Uses the largest 25 institutions in each chosen country.</p>
          )}
        </div>

        <label className="block">
          <span className={labelCls}>Published within</span>
          <select
            className={inputCls}
            value={value.recencyMonths}
            onChange={(e) => onChange({ ...value, recencyMonths: Number(e.target.value) })}
          >
            <option value={0}>Any time in last 24 months</option>
            <option value={3}>Last 3 months</option>
            <option value={6}>Last 6 months</option>
            <option value={12}>Last 12 months</option>
            <option value={24}>Last 24 months</option>
          </select>
        </label>

        <label className="block">
          <span className={labelCls}>Career stage (estimate)</span>
          <select
            className={inputCls}
            value={value.seniority}
            onChange={(e) => onChange({ ...value, seniority: e.target.value as UiFilters["seniority"] })}
          >
            <option value="any">Any stage</option>
            <option value="early">Early career (often most eager to hire)</option>
            <option value="established">Established</option>
            <option value="senior">Senior</option>
          </select>
        </label>

        <label className="block">
          <span className={labelCls}>Funding signal</span>
          <select
            className={inputCls}
            value={value.funding}
            onChange={(e) => onChange({ ...value, funding: e.target.value as UiFilters["funding"] })}
          >
            <option value="any">Any</option>
            <option value="funded">Has funded papers (24 months)</option>
            <option value="funded12m">Funded papers in last 12 months</option>
          </select>
        </label>

        <label className="block">
          <span className={labelCls}>Minimum h-index</span>
          <input
            type="number"
            min={0}
            max={200}
            className={inputCls}
            value={value.minHIndex || ""}
            placeholder="e.g. 10"
            onChange={(e) => onChange({ ...value, minHIndex: Math.max(0, Number(e.target.value) || 0) })}
          />
        </label>

        <label className="block">
          <span className={labelCls}>Minimum citations</span>
          <input
            type="number"
            min={0}
            className={inputCls}
            value={value.minCitations || ""}
            placeholder="e.g. 500"
            onChange={(e) => onChange({ ...value, minCitations: Math.max(0, Number(e.target.value) || 0) })}
          />
        </label>

        <label className="block">
          <span className={labelCls}>Sort by</span>
          <select
            className={inputCls}
            value={value.sort}
            onChange={(e) => onChange({ ...value, sort: e.target.value as UiFilters["sort"] })}
          >
            <option value="activity">Recent activity</option>
            <option value="funding">Funding signal</option>
            <option value="citations">Citations</option>
            <option value="newest">Newest paper</option>
          </select>
        </label>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button type="button" className={btnPrimary} onClick={onSearch} disabled={loading}>
          {loading ? "Searching…" : "Search professors"}
        </button>
        {loading ? <Spinner label="Scanning OpenAlex works and author records…" /> : null}
      </div>
      {instError && !suggestions.length ? (
        <Alert kind="warn" className="mt-3">
          University lookup failed: {instError} You can still filter by country or area.
        </Alert>
      ) : null}
    </section>
  );
}
