"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import type { SavedProfessor, SearchMeta, SearchResult } from "@/lib/types";
import { hasMatchSignal } from "@/lib/client/align";
import { apiErrorMessage } from "@/lib/client/api";
import { CACHE_TTL, cachedApi } from "@/lib/client/idb";
import { useProfile } from "@/lib/client/profile";
import { STORAGE_KEYS, useStored } from "@/lib/client/store";
import { EmailStudio, type ComposePayload } from "@/components/EmailStudio";
import { ProfessorDrawer } from "@/components/ProfessorDrawer";
import { ProfileBar } from "@/components/ProfileBar";
import { QuotaMeter } from "@/components/QuotaMeter";
import { ResultCard } from "@/components/ResultCard";
import { DEFAULT_UI_FILTERS, SearchForm, buildApiFilters, type UiFilters } from "@/components/SearchForm";
import { Alert, Spinner, cardCls } from "@/components/ui";

type SearchOutcome = { results: SearchResult[]; meta: SearchMeta };

function HomeInner() {
  const searchParams = useSearchParams();
  const [profile] = useProfile();
  const [filters, setFilters] = useState<UiFilters>(DEFAULT_UI_FILTERS);
  const [results, setResults] = useState<SearchResult[]>([]);
  const [meta, setMeta] = useState<SearchMeta | null>(null);
  const [hasSearched, setHasSearched] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedList, setSaved] = useStored<SavedProfessor[]>(STORAGE_KEYS.saved, []);
  const [activeProfessorId, setActiveProfessorId] = useState<string | null>(null);
  const [compose, setCompose] = useState<ComposePayload | null>(null);
  const [autoCompose, setAutoCompose] = useState(false);
  const [cvTopics, setCvTopics] = useState<{ id: string; name: string; keyword: string }[]>([]);

  const resultsRef = useRef<HTMLDivElement>(null);
  const profileRef = useRef(profile);
  profileRef.current = profile;
  const filtersRef = useRef(filters);
  filtersRef.current = filters;

  // Deep links from Saved: /?prof=A123&compose=1
  useEffect(() => {
    const prof = searchParams.get("prof");
    if (prof) {
      setActiveProfessorId(prof);
      setAutoCompose(searchParams.get("compose") === "1");
    }
  }, [searchParams]);

  const openProfessor = useCallback((id: string) => {
    setActiveProfessorId(id);
    setAutoCompose(false);
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("prof", id);
      url.searchParams.delete("compose");
      window.history.replaceState(null, "", url.toString());
    } catch {
      /* ignore URL errors */
    }
  }, []);

  const closeProfessor = useCallback(() => {
    setActiveProfessorId(null);
    setAutoCompose(false);
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete("prof");
      url.searchParams.delete("compose");
      window.history.replaceState(null, "", url.toString());
    } catch {
      /* ignore URL errors */
    }
  }, []);

  const runFiltersSearch = useCallback(async () => {
    setError(null);
    setLoading(true);
    setCvTopics([]);
    try {
      const apiFilters = buildApiFilters(filtersRef.current);
      const { data } = await cachedApi<SearchOutcome>("/api/search", { filters: apiFilters }, CACHE_TTL.search);
      setResults(data.results || []);
      setMeta(data.meta);
      setHasSearched(true);
    } catch (err) {
      setError(apiErrorMessage(err));
      setHasSearched(true);
    } finally {
      setLoading(false);
    }
  }, []);

  const runCvSearch = useCallback(async () => {
    setError(null);
    const prof = profileRef.current;
    if (!hasMatchSignal(prof)) {
      setError("Upload a CV or add keywords in Settings first. Then the app can search from your profile.");
      return;
    }
    setLoading(true);
    try {
      const base = buildApiFilters(filtersRef.current);
      const { data } = await cachedApi<SearchOutcome>("/api/match", { profile: prof, filters: base }, CACHE_TTL.search);
      setResults(data.results || []);
      setMeta(data.meta);
      setCvTopics(data.meta.chosenTopics || []);
      setHasSearched(true);
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  // The profile bar ("Search from my CV") and the empty state both use this event.
  useEffect(() => {
    const handler = () => {
      void runCvSearch();
      resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    };
    window.addEventListener("fs:cv-search", handler);
    return () => window.removeEventListener("fs:cv-search", handler);
  }, [runCvSearch]);

  const toggleSave = useCallback(
    (r: SearchResult) => {
      setSaved((prev) => {
        const list = Array.isArray(prev) ? prev : [];
        if (list.some((p) => p.id === r.id)) return list.filter((p) => p.id !== r.id);
        const entry: SavedProfessor = {
          id: r.id,
          name: r.name,
          institution: r.institution,
          country: r.country,
          topics: r.topics.map((t) => t.name).slice(0, 5),
          email: null,
          emailLabel: null,
          activityScore: r.activity.score,
          fundingScore: r.funding.score,
          status: "shortlisted",
          savedAt: new Date().toISOString(),
          notes: "",
        };
        return [entry, ...list];
      });
    },
    [setSaved],
  );

  const handleCompose = useCallback((payload: ComposePayload) => {
    setCompose(payload);
  }, []);

  const handleAutoComposeHandled = useCallback(() => {
    setAutoCompose(false);
  }, []);

  const savedIds = useMemo(() => new Set((savedList || []).map((p) => p.id)), [savedList]);

  return (
    <div className="space-y-5">
      <section>
        <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
          Find a PhD supervisor with signs of real funding.
        </h1>
        <p className="mt-1 max-w-3xl text-sm leading-relaxed text-slate-600">
          Search public research data, check recent activity and grants, get a labelled contact email, and write a personal sponsorship
          email. Free tools only. Drafts only — nothing sends automatically.
        </p>
      </section>

      <ProfileBar />

      <SearchForm
        value={filters}
        onChange={setFilters}
        onSearch={() => void runFiltersSearch()}
        onReset={() => setFilters(DEFAULT_UI_FILTERS)}
        loading={loading}
      />

      {error ? <Alert kind="error">{error}</Alert> : null}

      {cvTopics.length ? (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="font-medium text-slate-600">CV topics used for this search:</span>
          {cvTopics.map((t) => (
            <span key={t.id} className="rounded-full bg-indigo-50 px-2 py-0.5 text-indigo-700" title={`From your keyword: ${t.keyword}`}>
              {t.name}
            </span>
          ))}
        </div>
      ) : null}

      <div ref={resultsRef} className="scroll-mt-20 space-y-3">
        {hasSearched || loading ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900">
              {loading ? "Searching…" : `Results (${results.length})`}
            </h2>
            {meta ? (
              <span className="text-[11px] text-slate-500">
                {meta.worksScanned} works scanned · {meta.authorsFound} authors seen ·{" "}
                {meta.cached ? "from cache" : `${(meta.durationMs / 1000).toFixed(1)}s`}
              </span>
            ) : null}
          </div>
        ) : null}

        {loading && !results.length ? (
          <div className={`${cardCls} p-6`}>
            <Spinner label="Scanning papers, authors, and scores…" />
          </div>
        ) : null}

        {meta?.notes?.length ? (
          <ul className="space-y-1 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            {meta.notes.map((note, i) => (
              <li key={i}>{note}</li>
            ))}
          </ul>
        ) : null}

        {hasSearched && !loading && !results.length ? (
          <div className={`${cardCls} p-6 text-sm text-slate-600`}>
            <p className="font-semibold text-slate-900">No professors matched.</p>
            <p className="mt-1">
              Try a wider area, a longer recency window, or lower minimums. If you searched with a keyword, remove it and use the area
              picker.
            </p>
          </div>
        ) : null}

        {!hasSearched && !loading ? (
          <div className={`${cardCls} p-5 text-sm text-slate-600`}>
            <p className="font-semibold text-slate-900">How to get good results</p>
            <ol className="mt-2 list-decimal space-y-1 pl-5">
              <li>Pick a university (or a country), then a field and a subcategory. A topic is optional.</li>
              <li>
                Press <span className="font-medium text-slate-800">Search professors</span>. The app scans papers from the last 24 months
                and scores each author.
              </li>
              <li>Open a profile to check papers, grants, activity, and the email. Then draft a personal email.</li>
              <li>Optional: upload your CV in the profile bar. The app maps it to topics and explains each match.</li>
            </ol>
            <p className="mt-3 text-xs text-slate-500">
              No accounts. Your profile, shortlist, and drafts stay in this browser. Add free API keys in Settings for more searches and
              AI writing.
            </p>
          </div>
        ) : null}

        <div className="grid gap-3">
          {results.map((r) => (
            <ResultCard
              key={r.id}
              result={r}
              saved={savedIds.has(r.id)}
              onOpen={openProfessor}
              onToggleSave={toggleSave}
            />
          ))}
        </div>
      </div>

      <QuotaMeter budget={meta?.budget || null} />

      <ProfessorDrawer
        professorId={activeProfessorId}
        onClose={closeProfessor}
        onCompose={handleCompose}
        autoCompose={autoCompose}
        onAutoComposeHandled={handleAutoComposeHandled}
      />
      <EmailStudio open={Boolean(compose)} payload={compose} onClose={() => setCompose(null)} />
    </div>
  );
}

export default function HomePage() {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-slate-500">Loading…</div>}>
      <HomeInner />
    </Suspense>
  );
}
