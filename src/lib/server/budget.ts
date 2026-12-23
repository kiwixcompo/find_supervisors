// Daily OpenAlex spend guard and light usage counters for all free services.

import type { BudgetInfo } from "@/lib/types";

type DayState = {
  date: string;
  searches: number;
  lists: number;
  singles: number;
};

const state: DayState = {
  date: new Date().toISOString().slice(0, 10),
  searches: 0,
  lists: 0,
  singles: 0,
};

function rollover(): void {
  const today = new Date().toISOString().slice(0, 10);
  if (state.date !== today) {
    state.date = today;
    state.searches = 0;
    state.lists = 0;
    state.singles = 0;
  }
}

// OpenAlex prices (Dec 2026): Search $1/1K, List+Filter $0.10/1K, single free.
const COST = { search: 0.001, list: 0.0001, single: 0 } as const;

function capFor(keyed: boolean): number {
  const fromEnv = Number(process.env.OPENALEX_DAILY_CAP_USD);
  if (Number.isFinite(fromEnv) && fromEnv > 0) return fromEnv;
  return keyed ? 1 : 0.1;
}

export function openAlexBudget(keyed: boolean): BudgetInfo {
  rollover();
  const spent = state.searches * COST.search + state.lists * COST.list;
  const cap = capFor(keyed);
  return {
    spentUsd: Math.round(spent * 10_000) / 10_000,
    capUsd: cap,
    remainingUsd: Math.max(0, Math.round((cap - spent) * 10_000) / 10_000),
    searches: state.searches,
    lists: state.lists,
    singles: state.singles,
    date: state.date,
    keyed,
  };
}

export function canSpend(kind: "search" | "list" | "single", keyed: boolean): boolean {
  rollover();
  if (kind === "single") return true;
  const spent = state.searches * COST.search + state.lists * COST.list;
  return spent + COST[kind] <= capFor(keyed) + 1e-9;
}

export function recordSpend(kind: "search" | "list" | "single", keyed: boolean): void {
  rollover();
  if (kind === "search") state.searches += 1;
  else if (kind === "list") state.lists += 1;
  else state.singles += 1;
  void keyed;
}

// Counters for other free services (informational, shown in Settings/footer).
const serviceCalls: Record<string, number> = {};

export function countCall(service: string): void {
  rollover();
  serviceCalls[service] = (serviceCalls[service] || 0) + 1;
}

export function usageSnapshot(keyed: boolean): { budget: BudgetInfo; calls: Record<string, number>; date: string } {
  rollover();
  return { budget: openAlexBudget(keyed), calls: { ...serviceCalls }, date: state.date };
}
