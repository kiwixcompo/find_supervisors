"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { BudgetInfo } from "@/lib/types";
import { apiFetch } from "@/lib/client/api";
import { useSettings } from "@/lib/client/keys";

type Usage = { budget: BudgetInfo; calls: Record<string, number>; date: string };

export function QuotaMeter({ budget }: { budget?: BudgetInfo | null }) {
  const [usage, setUsage] = useState<Usage | null>(null);
  const [settings] = useSettings();
  const localKeyCount = Object.keys(settings.keys).length;

  useEffect(() => {
    let alive = true;
    apiFetch<Usage>("/api/usage")
      .then((data) => {
        if (alive) setUsage(data);
      })
      .catch(() => {
        /* usage is optional */
      });
    return () => {
      alive = false;
    };
  }, [budget?.spentUsd, budget?.searches, budget?.lists, budget?.singles]);

  const b = budget || usage?.budget || null;
  const calls = usage?.calls || {};
  const otherCalls = Object.entries(calls)
    .filter(([name]) => !name.startsWith("search"))
    .slice(0, 6);

  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-500">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="font-semibold text-slate-700">Today&apos;s free quota</span>
        {b ? (
          <span>
            OpenAlex: ${b.spentUsd.toFixed(4)} of ${b.capUsd.toFixed(2)} used · {b.searches} search{b.searches === 1 ? "" : "es"} ·{" "}
            {b.lists} list calls · {b.singles} free entity lookups
          </span>
        ) : (
          <span>OpenAlex usage shows after the first request.</span>
        )}
        {b && !b.keyed ? (
          <span className="rounded bg-amber-100 px-1.5 py-0.5 font-medium text-amber-800">shared budget (no OpenAlex key)</span>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {otherCalls.length ? (
          <span>Other: {otherCalls.map(([name, count]) => `${name} ${count}`).join(", ")}</span>
        ) : null}
        {localKeyCount === 0 ? (
          <Link href="/settings" className="font-semibold text-indigo-600 hover:underline">
            Add free keys →
          </Link>
        ) : null}
      </div>
    </div>
  );
}
