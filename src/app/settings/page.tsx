"use client";

import { useEffect, useRef, useState } from "react";
import type { AppSettings, KeyTestResult, SourceKey, Tone, UserPublication } from "@/lib/types";
import { apiErrorMessage, apiFetch } from "@/lib/client/api";
import { clearApiCache } from "@/lib/client/idb";
import { KEY_META, normalizeSettings, useSettings } from "@/lib/client/keys";
import { useProfile } from "@/lib/client/profile";
import { STORAGE_KEYS, readJson, writeJson } from "@/lib/client/store";
import { todayInputValue } from "@/lib/client/constants";
import {
  Alert,
  Field,
  btnDanger,
  btnGhost,
  btnPrimary,
  btnSecondary,
  cardCls,
  chipCls,
  inputCls,
  labelCls,
} from "@/components/ui";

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

type Backup = {
  exportedAt?: string;
  profile?: unknown;
  saved?: unknown;
  drafts?: unknown;
  overrides?: unknown;
  settings?: { provider?: unknown; tone?: unknown; models?: Partial<AppSettings["models"]> };
};

export default function SettingsPage() {
  const [settings, updateSettings] = useSettings();
  const [profile, setProfile] = useProfile();
  const [envKeys, setEnvKeys] = useState<Partial<Record<SourceKey, boolean>>>({});
  const [serverOk, setServerOk] = useState<boolean | null>(null);
  const [testing, setTesting] = useState<SourceKey | null>(null);
  const [testResults, setTestResults] = useState<Partial<Record<SourceKey, KeyTestResult>>>({});
  const [visible, setVisible] = useState<Partial<Record<SourceKey, boolean>>>({});
  const [dataMsg, setDataMsg] = useState<string | null>(null);
  const importRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let alive = true;
    apiFetch<{ ok: boolean; envKeys: Record<string, boolean> }>("/api/health")
      .then((data) => {
        if (!alive) return;
        setServerOk(Boolean(data.ok));
        setEnvKeys((data.envKeys || {}) as Partial<Record<SourceKey, boolean>>);
      })
      .catch(() => {
        if (alive) setServerOk(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  function updateKeys(key: SourceKey, value: string) {
    updateSettings((prev) => ({ ...prev, keys: { ...prev.keys, [key]: value } }));
    setTestResults((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

  function updateModel(modelKey: keyof AppSettings["models"], value: string) {
    updateSettings((prev) => ({ ...prev, models: { ...prev.models, [modelKey]: value } }));
  }

  async function testKey(meta: (typeof KEY_META)[number]) {
    setTesting(meta.key);
    try {
      const key = (settings.keys[meta.key] || "").trim();
      const result = await apiFetch<KeyTestResult>("/api/keys/test", { body: { provider: meta.key, key } });
      setTestResults((prev) => ({ ...prev, [meta.key]: result }));
    } catch (err) {
      setTestResults((prev) => ({ ...prev, [meta.key]: { ok: false, message: apiErrorMessage(err) } }));
    } finally {
      setTesting(null);
    }
  }

  function updatePub(index: number, patch: Partial<UserPublication>) {
    setProfile((prev) => ({
      ...prev,
      publications: prev.publications.map((p, i) => (i === index ? { ...p, ...patch } : p)),
    }));
  }

  function addPub() {
    setProfile((prev) => ({
      ...prev,
      publications: [...prev.publications, { title: "", venue: "", year: "", summary: "", link: "" }],
    }));
  }

  function removePub(index: number) {
    setProfile((prev) => ({ ...prev, publications: prev.publications.filter((_, i) => i !== index) }));
  }

  function exportBackup() {
    const backup: Backup & { note: string } = {
      exportedAt: new Date().toISOString(),
      note: "API keys are not included in this backup.",
      profile,
      saved: readJson<unknown[]>(STORAGE_KEYS.saved, []),
      drafts: readJson<unknown[]>(STORAGE_KEYS.drafts, []),
      overrides: readJson<Record<string, unknown>>(STORAGE_KEYS.emailOverrides, {}),
      settings: { provider: settings.provider, tone: settings.tone, models: settings.models },
    };
    downloadFile(`findsupervisors-backup-${todayInputValue(0)}.json`, JSON.stringify(backup, null, 2), "application/json");
    setDataMsg("Backup downloaded. API keys are not included.");
  }

  function importBackup(file: File | null) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(String(reader.result)) as Backup;
        let changes = 0;
        if (data.profile && typeof data.profile === "object") {
          writeJson(STORAGE_KEYS.profile, data.profile);
          changes += 1;
        }
        if (Array.isArray(data.saved)) {
          writeJson(STORAGE_KEYS.saved, data.saved);
          changes += 1;
        }
        if (Array.isArray(data.drafts)) {
          writeJson(STORAGE_KEYS.drafts, data.drafts);
          changes += 1;
        }
        if (data.overrides && typeof data.overrides === "object") {
          writeJson(STORAGE_KEYS.emailOverrides, data.overrides);
          changes += 1;
        }
        if (data.settings && typeof data.settings === "object") {
          const merged = normalizeSettings({
            ...settings,
            provider: data.settings.provider,
            tone: data.settings.tone,
            models: { ...settings.models, ...(data.settings.models || {}) },
          });
          writeJson(STORAGE_KEYS.settings, merged);
          changes += 1;
        }
        if (!changes) {
          setDataMsg("No profile, saved list, drafts, or settings were found in that file.");
          return;
        }
        setDataMsg("Import done. Reloading to show the imported data…");
        window.setTimeout(() => window.location.reload(), 700);
      } catch {
        setDataMsg("Could not read that file. Use a JSON backup exported by this app.");
      }
    };
    reader.readAsText(file);
    if (importRef.current) importRef.current.value = "";
  }

  async function clearAll() {
    if (!window.confirm("Delete your profile, keys, shortlist, drafts, tracker, and cache from this browser? This cannot be undone.")) {
      return;
    }
    for (const key of [
      STORAGE_KEYS.profile,
      STORAGE_KEYS.settings,
      STORAGE_KEYS.saved,
      STORAGE_KEYS.drafts,
      STORAGE_KEYS.emailOverrides,
    ]) {
      try {
        window.localStorage.removeItem(key);
      } catch {
        /* ignore */
      }
    }
    await clearApiCache();
    window.location.reload();
  }

  const envCount = Object.values(envKeys).filter(Boolean).length;

  return (
    <div className="space-y-5">
      <section>
        <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">Settings &amp; API keys</h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-600">
          Add free keys where you need them. Keys entered here stay in this browser only and are sent with each request to the app&apos;s
          proxy. They are never written to the server or the repo. Server environment variables also work. See <code>.env.example</code>.
        </p>
      </section>

      {/* API keys */}
      <section className={`${cardCls} p-4`}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">API keys (all free tiers)</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              You do not need every key. OpenAlex makes search comfortable. One AI key enables CV extraction and email drafts. Exa adds
              faculty page lookup.
            </p>
          </div>
          <span className="text-[11px] text-slate-500">
            Server env keys set: {envCount} of {KEY_META.length}
          </span>
        </div>
        {serverOk === false ? (
          <Alert kind="warn" className="mt-3">
            The app server did not answer the health check. Key tests may fail until the app is running.
          </Alert>
        ) : null}
        <div className="mt-3 space-y-3">
          {KEY_META.map((meta) => {
            const value = settings.keys[meta.key] || "";
            const result = testResults[meta.key];
            const envSet = Boolean(envKeys[meta.key]);
            const shown = Boolean(visible[meta.key]);
            return (
              <div key={meta.key} className="rounded-xl border border-slate-200 p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h3 className="text-sm font-semibold text-slate-900">{meta.label}</h3>
                      {value ? <span className={`${chipCls} bg-indigo-50 text-indigo-700`}>saved in this browser</span> : null}
                      {envSet ? <span className={`${chipCls} bg-emerald-50 text-emerald-700`}>server env set</span> : null}
                    </div>
                    <p className="mt-0.5 text-xs leading-relaxed text-slate-500">
                      <span className="font-medium text-slate-600">{meta.free}</span> {meta.note}
                    </p>
                  </div>
                  <a href={meta.url} target="_blank" rel="noreferrer" className="shrink-0 text-xs font-medium text-indigo-600 hover:underline">
                    Get a free key ↗
                  </a>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <input
                    type={shown ? "text" : "password"}
                    autoComplete="off"
                    spellCheck={false}
                    className={`${inputCls} max-w-md flex-1 font-mono text-xs`}
                    placeholder={envSet ? "Using server key (paste here to override)" : "Paste your key here"}
                    value={value}
                    onChange={(e) => updateKeys(meta.key, e.target.value)}
                  />
                  <button
                    type="button"
                    className={btnGhost}
                    onClick={() => setVisible((prev) => ({ ...prev, [meta.key]: !prev[meta.key] }))}
                  >
                    {shown ? "Hide" : "Show"}
                  </button>
                  <button
                    type="button"
                    className={btnSecondary}
                    onClick={() => void testKey(meta)}
                    disabled={testing === meta.key}
                  >
                    {testing === meta.key ? "Testing…" : "Test key"}
                  </button>
                </div>
                {result ? (
                  <p className={`mt-1.5 text-xs ${result.ok ? "text-emerald-700" : "text-rose-700"}`}>
                    {result.ok ? "✓" : "✗"} {result.message}
                  </p>
                ) : null}
              </div>
            );
          })}
        </div>
      </section>

      {/* AI provider */}
      <section className={`${cardCls} p-4`}>
        <h2 className="text-sm font-semibold text-slate-900">AI provider and email style</h2>
        <p className="mt-0.5 text-xs text-slate-500">
          If the first provider fails or hits its free limit, the app tries the others in order. Default order: Gemini → Groq →
          OpenRouter. Leave model names as they are unless a provider retires a model.
        </p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <label className="block">
            <span className={labelCls}>Preferred provider</span>
            <select
              className={inputCls}
              value={settings.provider}
              onChange={(e) => updateSettings((prev) => ({ ...prev, provider: e.target.value as AppSettings["provider"] }))}
            >
              <option value="auto">Automatic (Gemini → Groq → OpenRouter)</option>
              <option value="gemini">Gemini first</option>
              <option value="groq">Groq first (private option)</option>
              <option value="openrouter">OpenRouter first</option>
            </select>
          </label>
          <label className="block">
            <span className={labelCls}>Gemini model</span>
            <input className={inputCls} value={settings.models.gemini} onChange={(e) => updateModel("gemini", e.target.value)} />
          </label>
          <label className="block">
            <span className={labelCls}>Groq model</span>
            <input className={inputCls} value={settings.models.groq} onChange={(e) => updateModel("groq", e.target.value)} />
          </label>
          <label className="block">
            <span className={labelCls}>OpenRouter model</span>
            <input className={inputCls} value={settings.models.openrouter} onChange={(e) => updateModel("openrouter", e.target.value)} />
          </label>
          <label className="block">
            <span className={labelCls}>Default email tone</span>
            <select
              className={inputCls}
              value={settings.tone}
              onChange={(e) => updateSettings((prev) => ({ ...prev, tone: e.target.value as Tone }))}
            >
              <option value="direct">Direct and concise</option>
              <option value="warm">Warm and conversational</option>
              <option value="technical">Technical peer-to-peer</option>
            </select>
          </label>
        </div>
        <Alert kind="warn" className="mt-3">
          <span className="font-semibold">Privacy:</span> Free AI tiers may log inputs. Gemini&apos;s free tier may use input to improve
          Google products outside the EEA, UK, and CH, and human reviewers may read it. Pick Groq first if you want a more private CV
          parse. Remove phone numbers and addresses before extraction. CV text is never saved to a server.
        </Alert>
      </section>

      {/* Profile */}
      <section className={`${cardCls} p-4`}>
        <h2 className="text-sm font-semibold text-slate-900">Your profile</h2>
        <p className="mt-0.5 text-xs text-slate-500">
          Saved in this browser. Used in CV matching, alignment callouts, and email drafts. Everything except name and department is
          optional.
        </p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Field label="Full name">
            <input className={inputCls} value={profile.fullName} onChange={(e) => setProfile({ fullName: e.target.value })} placeholder="Amina Rahman" />
          </Field>
          <Field label="Department / current field">
            <input className={inputCls} value={profile.department} onChange={(e) => setProfile({ department: e.target.value })} placeholder="Computer Science" />
          </Field>
          <Field label="University or institute (optional)">
            <input className={inputCls} value={profile.university || ""} onChange={(e) => setProfile({ university: e.target.value })} placeholder="University of Dhaka" />
          </Field>
          <Field label="Your email (optional, used in the mail-app link only)">
            <input className={inputCls} value={profile.email || ""} onChange={(e) => setProfile({ email: e.target.value })} placeholder="you@example.com" />
          </Field>
          <Field label="Current degree (optional)">
            <input className={inputCls} value={profile.degree || ""} onChange={(e) => setProfile({ degree: e.target.value })} placeholder="MSc" />
          </Field>
          <Field label="Graduation year (optional)">
            <input className={inputCls} value={profile.gradYear || ""} onChange={(e) => setProfile({ gradYear: e.target.value })} placeholder="2026" />
          </Field>
          <Field label="Target PhD start (optional)">
            <input className={inputCls} value={profile.targetStart || ""} onChange={(e) => setProfile({ targetStart: e.target.value })} placeholder="Fall 2027" />
          </Field>
          <Field label="Target countries (optional)">
            <input className={inputCls} value={profile.targetCountries || ""} onChange={(e) => setProfile({ targetCountries: e.target.value })} placeholder="Germany, Netherlands, UK" />
          </Field>
          <Field label="Keywords for matching" hint="Comma-separated, e.g. machine learning, causal inference, genomics" className="sm:col-span-2">
            <input className={inputCls} value={profile.keywords || ""} onChange={(e) => setProfile({ keywords: e.target.value })} placeholder="machine learning, computer vision, medical imaging" />
          </Field>
          <Field
            label="Short research statement (optional)"
            hint="Two or three sentences about your focus and what you want to do in a PhD."
            className="sm:col-span-2"
          >
            <textarea className={inputCls} rows={3} value={profile.statement || ""} onChange={(e) => setProfile({ statement: e.target.value })} />
          </Field>
        </div>

        {profile.cvSummary || profile.cvInterests?.length || profile.cvMethods?.length ? (
          <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">Data extracted from your CV</h3>
              <button type="button" className={btnGhost} onClick={() => setProfile({ cvSummary: "", cvInterests: [], cvMethods: [] })}>
                Clear CV fields
              </button>
            </div>
            {profile.cvSummary ? <p className="mt-1 text-xs text-slate-600">{profile.cvSummary}</p> : null}
            {profile.cvInterests?.length ? (
              <p className="mt-1 text-xs text-slate-600">
                <span className="font-medium">Interests:</span> {profile.cvInterests.join(", ")}
              </p>
            ) : null}
            {profile.cvMethods?.length ? (
              <p className="mt-1 text-xs text-slate-600">
                <span className="font-medium">Methods:</span> {profile.cvMethods.join(", ")}
              </p>
            ) : null}
            <p className="mt-1 text-[11px] text-slate-500">
              Only these extracted fields are kept, in this browser. The CV text itself is not stored.
            </p>
          </div>
        ) : null}

        <div className="mt-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Your publications</h3>
              <p className="mt-0.5 text-[11px] text-slate-500">
                Emails cite 1–2 of these. Add a title, year, and a one-line result when you can.
              </p>
            </div>
            <button type="button" className={btnSecondary} onClick={addPub}>
              + Add publication
            </button>
          </div>
          {profile.publications.length ? (
            <ul className="mt-3 space-y-3">
              {profile.publications.map((pub, i) => (
                <li key={i} className="rounded-xl border border-slate-200 p-3">
                  <div className="grid gap-2 sm:grid-cols-2">
                    <label className="block sm:col-span-2">
                      <span className={labelCls}>Title</span>
                      <input className={inputCls} value={pub.title} onChange={(e) => updatePub(i, { title: e.target.value })} placeholder="Paper or thesis title" />
                    </label>
                    <label className="block">
                      <span className={labelCls}>Venue / journal</span>
                      <input className={inputCls} value={pub.venue || ""} onChange={(e) => updatePub(i, { venue: e.target.value })} placeholder="e.g. NeurIPS 2025" />
                    </label>
                    <label className="block">
                      <span className={labelCls}>Year</span>
                      <input className={inputCls} value={pub.year || ""} onChange={(e) => updatePub(i, { year: e.target.value })} placeholder="2025" />
                    </label>
                    <label className="block">
                      <span className={labelCls}>Link or DOI (optional)</span>
                      <input className={inputCls} value={pub.link || ""} onChange={(e) => updatePub(i, { link: e.target.value })} placeholder="https://doi.org/…" />
                    </label>
                    <label className="block">
                      <span className={labelCls}>One-line result (optional)</span>
                      <input className={inputCls} value={pub.summary || ""} onChange={(e) => updatePub(i, { summary: e.target.value })} placeholder="What did it show?" />
                    </label>
                  </div>
                  <button type="button" className={`${btnGhost} mt-2`} onClick={() => removePub(i)}>
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-xs text-slate-500">
              No publications yet. You can still draft emails; the publication check is skipped until you add one.
            </p>
          )}
        </div>
      </section>

      {/* Data */}
      <section className={`${cardCls} p-4`}>
        <h2 className="text-sm font-semibold text-slate-900">Your data (local-first)</h2>
        <p className="mt-0.5 text-xs text-slate-500">
          Your profile, shortlist, tracker, drafts, and cache live in this browser only. There is no database account. Export a backup
          before you clear your browser data or move to another computer.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className={btnSecondary} onClick={exportBackup}>
            Export backup (JSON)
          </button>
          <input
            ref={importRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(e) => importBackup(e.target.files?.[0] || null)}
          />
          <button type="button" className={btnSecondary} onClick={() => importRef.current?.click()}>
            Import backup
          </button>
          <button type="button" className={btnDanger} onClick={() => void clearAll()}>
            Clear all local data
          </button>
        </div>
        {dataMsg ? <Alert kind="info" className="mt-3">{dataMsg}</Alert> : null}
        <p className="mt-3 text-[11px] leading-relaxed text-slate-500">
          Backups do not include API keys. Import keeps the keys already saved in this browser. The app sends CV text to your chosen AI
          provider only when you click &quot;Extract with AI&quot;.
        </p>
      </section>
    </div>
  );
}
