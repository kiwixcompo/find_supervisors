// Transparent scores. Every point is shown with its evidence in the UI.

import type {
  ActivitySignals,
  FundingBadge,
  GrantRecord,
  ScorePart,
  ScoreResult,
} from "@/lib/types";
import { clamp, daysSince, monthsUntil, truncate } from "./util";

function labelForActivity(score: number): string {
  if (score >= 70) return "High";
  if (score >= 40) return "Medium";
  return "Low";
}

function labelForFunding(score: number): string {
  if (score >= 65) return "Strong";
  if (score >= 35) return "Moderate";
  if (score >= 1) return "Weak";
  return "No data";
}

/**
 * Activity & Responsiveness Proxy (0-100):
 *  35 publication/preprint recency
 *  25 grant activity
 *  20 public posts (Bluesky, GitHub)
 *  10 lab page freshness / recruiting
 *  10 senior or corresponding author role
 * It measures public freshness. It does not predict replies.
 */
export function activityScore(
  signals: ActivitySignals,
  grants: GrantRecord[],
  fundedPaperLast12m: boolean,
  fundedPaperLast5y: boolean,
): ScoreResult {
  const parts: ScorePart[] = [];

  // 1. Publication recency (35)
  const days = daysSince(signals.lastPublicationDate);
  let pRec = 0;
  let pDetail = "No publication date found.";
  if (days != null) {
    pRec = days <= 30 ? 35 : days <= 90 ? 30 : days <= 180 ? 25 : days <= 365 ? 18 : days <= 730 ? 10 : 2;
    pDetail = `Newest work is ${Math.max(0, Math.round(days))} days old (${signals.lastPublicationDate}).`;
  }
  parts.push({ label: "Publication recency", points: pRec, max: 35, detail: pDetail });

  // 2. Grant activity (25)
  const activeGrant = grants.find((g) => g.status === "active");
  let pGrant = 0;
  let gDetail = "No active or recent grant found.";
  if (activeGrant) {
    pGrant = 25;
    const runway = activeGrant.runwayMonths;
    gDetail = `Active verified grant (${activeGrant.source}${activeGrant.funder ? `, ${activeGrant.funder}` : ""})${runway != null ? `, ends in about ${Math.max(1, Math.round(runway))} months` : ""}.`;
  } else if (fundedPaperLast12m) {
    pGrant = 14;
    gDetail = "Funder named on a paper published in the last 12 months.";
  } else if (grants.some((g) => g.status === "recent")) {
    pGrant = 12;
    gDetail = "Verified grant ended in the last 24 months.";
  } else if (fundedPaperLast5y) {
    pGrant = 6;
    gDetail = "Funder named on a paper from the last 5 years.";
  }
  parts.push({ label: "Grant activity", points: pGrant, max: 25, detail: gDetail });

  // 3. Public posts (20)
  let social = 0;
  const socialDetails: string[] = [];
  const bskyDays = daysSince(signals.bluesky?.lastPost);
  if (signals.bluesky?.lastPost && bskyDays != null) {
    const pts = bskyDays <= 14 ? 20 : bskyDays <= 30 ? 17 : bskyDays <= 90 ? 12 : bskyDays <= 180 ? 6 : 0;
    social = Math.max(social, pts);
    socialDetails.push(`Bluesky @${signals.bluesky.handle}: last post ${Math.max(0, Math.round(bskyDays))} days ago (${pts} pts)`);
  }
  const ghDays = daysSince(signals.github?.lastEvent);
  if (signals.github?.lastEvent && ghDays != null) {
    const pts = ghDays <= 30 ? 15 : ghDays <= 90 ? 11 : ghDays <= 180 ? 6 : 0;
    social = Math.max(social, pts);
    socialDetails.push(`GitHub ${signals.github.login}: last public event ${Math.max(0, Math.round(ghDays))} days ago (${pts} pts)`);
  }
  parts.push({
    label: "Public posts",
    points: clamp(social, 0, 20),
    max: 20,
    detail: socialDetails.length ? socialDetails.join("; ") + "." : "No matched Bluesky or GitHub account with recent posts.",
  });

  // 4. Lab page freshness / recruiting (10)
  const lab = signals.labPage;
  let pLab = 0;
  let labDetail = "No official lab or faculty page checked.";
  if (lab?.negative) {
    pLab = 0;
    labDetail = `Lab page has a negative signal: ${lab.signals.join("; ") || "not accepting students"}. Check before you email.`;
  } else if (lab?.recruiting) {
    pLab = 10;
    labDetail = `Recruiting language found on the lab page: ${lab.signals.slice(0, 3).join("; ")}.`;
  } else if (lab?.fetched) {
    pLab = 4;
    labDetail = "Official page found, but no clear recruiting phrase.";
  } else if (lab?.url) {
    pLab = 0;
    labDetail = "A page link was found but not read.";
  }
  parts.push({ label: "Lab page / recruiting", points: pLab, max: 10, detail: labDetail });

  // 5. Senior or corresponding author (10)
  const pRole = signals.recentLastOrCorresponding ? 10 : 0;
  parts.push({
    label: "Senior author role",
    points: pRole,
    max: 10,
    detail: signals.recentLastOrCorresponding
      ? "Last or corresponding author on a paper in the last 24 months."
      : "No last or corresponding author paper in the last 24 months.",
  });

  const score = clamp(Math.round(parts.reduce((sum, p) => sum + p.points, 0)), 0, 100);
  return { score, label: labelForActivity(score), parts };
}

export type FundingInput = {
  fundedWorks5y: number;
  distinctFunders: number;
  fundedYears: number;
  leadOnFunded: boolean;
  awardsCount: number;
  grants: GrantRecord[];
};

/**
 * Funding signal (0-100):
 *  35 verified active grant (25 if runway < 12 months; 15 if recent only)
 *  25 funded papers in last 5 years
 *  20 distinct funders / awards
 *  10 last or corresponding author on a funded paper
 *  10 sustained funding (3+ funded years or 2+ OpenAlex awards)
 */
export function fundingScore(input: FundingInput): ScoreResult {
  const parts: ScorePart[] = [];

  const active = input.grants
    .filter((g) => g.status === "active")
    .sort((a, b) => (b.runwayMonths ?? -1) - (a.runwayMonths ?? -1));
  let pGrant = 0;
  let grantDetail = "No verified active grant found.";
  if (active.length) {
    const best = active[0];
    const runway = best.runwayMonths;
    pGrant = runway != null && runway < 12 ? 25 : 35;
    grantDetail = `${active.length} active verified grant${active.length > 1 ? "s" : ""}. Best: ${best.source}${best.funder ? ` (${best.funder})` : ""}${runway != null ? `, ends in about ${Math.max(1, Math.round(runway))} months` : ""}.`;
  } else if (input.grants.some((g) => g.status === "recent")) {
    pGrant = 15;
    grantDetail = "Verified grant ended in the last 24 months (renewal possible).";
  }
  parts.push({ label: "Verified grants", points: pGrant, max: 35, detail: grantDetail });

  const pPapers = Math.min(25, input.fundedWorks5y * 5);
  parts.push({
    label: "Funded papers (5 years)",
    points: pPapers,
    max: 25,
    detail: input.fundedWorks5y
      ? `${input.fundedWorks5y} paper(s) from the last 5 years name a funder or award.`
      : "No funder names found on recent papers.",
  });

  const pFunders = Math.min(20, input.distinctFunders * 5);
  parts.push({
    label: "Distinct funders / awards",
    points: pFunders,
    max: 20,
    detail: input.distinctFunders
      ? `${input.distinctFunders} distinct funder or award name(s) found.`
      : "No distinct funders found.",
  });

  parts.push({
    label: "Leads funded work",
    points: input.leadOnFunded ? 10 : 0,
    max: 10,
    detail: input.leadOnFunded
      ? "Last or corresponding author on a funded paper."
      : "Not seen as last or corresponding author on a funded paper.",
  });

  const pSustained = input.fundedYears >= 3 ? 10 : input.awardsCount >= 2 ? 8 : input.awardsCount === 1 ? 5 : 0;
  parts.push({
    label: "Sustained funding",
    points: pSustained,
    max: 10,
    detail: input.fundedYears >= 3
      ? `Funded papers in ${input.fundedYears} different years.`
      : input.awardsCount
        ? `${input.awardsCount} award(s) linked on the OpenAlex author record.`
        : "Not enough history to show sustained funding.",
  });

  const score = clamp(Math.round(parts.reduce((sum, p) => sum + p.points, 0)), 0, 100);
  return { score, label: labelForFunding(score), parts };
}

export function fundingBadge(input: {
  grants: GrantRecord[];
  fundedWorks5y: number;
  openAlexAwards: string[];
}): FundingBadge {
  const active = input.grants
    .filter((g) => g.status === "active")
    .sort((a, b) => (b.runwayMonths ?? -1) - (a.runwayMonths ?? -1));

  if (active.length) {
    const best = active[0];
    const runway = best.runwayMonths ?? null;
    const shortRunway = runway != null && runway < 12;
    return {
      level: "verified_active",
      label: `Verified active grant${active.length > 1 ? ` (+${active.length - 1} more)` : ""}`,
      detail: `${best.source}${best.funder ? ` — ${best.funder}` : ""}${best.title ? `: ${truncate(best.title, 90)}` : ""}.${runway != null ? ` Ends in about ${Math.max(1, Math.round(runway))} months.` : ""}${shortRunway ? " Short runway: the grant ends in under 12 months." : ""} A grant shows capacity, not an open PhD seat.`,
      runwayMonths: runway,
    };
  }

  const recent = input.grants
    .filter((g) => g.status === "recent")
    .sort((a, b) => Date.parse(b.end || "") - Date.parse(a.end || ""))[0];
  if (recent) {
    return {
      level: "recent_history",
      label: "Recent grant history",
      detail: `${recent.source}${recent.funder ? ` (${recent.funder})` : ""} award ended in the last 24 months. A renewal may exist. Check the group page.`,
      runwayMonths: null,
    };
  }

  if (input.fundedWorks5y > 0 || input.openAlexAwards.length > 0) {
    return {
      level: "paper_reported",
      label: "Paper-reported funding",
      detail: `Funders or awards appear on ${input.fundedWorks5y} recent paper(s). No public grant record was matched by name and institution.`,
      runwayMonths: null,
    };
  }

  return {
    level: "unknown",
    label: "Unknown",
    detail: "No public grant record found. Department fellowships or internal funds may still exist. Check the group page.",
    runwayMonths: null,
  };
}

export function runwayLabel(grant: GrantRecord): string | null {
  if (!grant.end) return null;
  const months = grant.runwayMonths ?? monthsUntil(grant.end);
  if (months == null) return null;
  if (months <= 0) return "Ended";
  return `${Math.max(1, Math.round(months))} months left`;
}
