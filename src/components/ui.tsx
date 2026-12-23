"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import type { ScoreResult } from "@/lib/types";

export const btnBase =
  "inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400";
export const btnPrimary = `${btnBase} bg-indigo-600 text-white shadow-sm hover:bg-indigo-700`;
export const btnSecondary = `${btnBase} border border-slate-300 bg-white text-slate-700 hover:bg-slate-50`;
export const btnGhost = `${btnBase} text-slate-600 hover:bg-slate-100`;
export const btnDanger = `${btnBase} border border-rose-200 bg-white text-rose-700 hover:bg-rose-50`;
export const inputCls =
  "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 disabled:bg-slate-50 disabled:text-slate-400";
export const labelCls = "mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500";
export const cardCls = "rounded-xl border border-slate-200 bg-white shadow-sm";
export const chipCls = "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium";

const NAV_LINKS = [
  { href: "/", label: "Search" },
  { href: "/saved", label: "Saved & tracker" },
  { href: "/settings", label: "Settings & keys" },
];

export function Nav() {
  const pathname = usePathname();
  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/90 backdrop-blur">
      <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <Link href="/" className="flex items-center gap-2 text-slate-900">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-sm font-bold text-white">
            FS
          </span>
          <span className="leading-tight">
            <span className="block text-sm font-bold">FindSupervisors</span>
            <span className="hidden text-[11px] text-slate-500 sm:block">Funded PhD search · free tools</span>
          </span>
        </Link>
        <nav className="flex items-center gap-1" aria-label="Main">
          {NAV_LINKS.map((link) => {
            const active = link.href === "/" ? pathname === "/" : pathname.startsWith(link.href);
            return (
              <Link
                key={link.href}
                href={link.href}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-medium sm:px-3 sm:text-sm ${
                  active ? "bg-indigo-50 text-indigo-700" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                }`}
              >
                {link.label}
              </Link>
            );
          })}
        </nav>
      </div>
    </header>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <span className="inline-flex items-center gap-2 text-sm text-slate-500">
      <svg className="h-4 w-4 animate-spin text-indigo-600" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
      </svg>
      {label ? <span>{label}</span> : null}
    </span>
  );
}

export function Alert({
  kind = "info",
  children,
  className = "",
}: {
  kind?: "info" | "warn" | "error" | "success";
  children: ReactNode;
  className?: string;
}) {
  const styles: Record<string, string> = {
    info: "border-sky-200 bg-sky-50 text-sky-900",
    warn: "border-amber-200 bg-amber-50 text-amber-900",
    error: "border-rose-200 bg-rose-50 text-rose-900",
    success: "border-emerald-200 bg-emerald-50 text-emerald-900",
  };
  return <div className={`rounded-lg border px-3 py-2 text-sm ${styles[kind]} ${className}`}>{children}</div>;
}

export function ScorePill({ score, label, kind }: { score: number; label: string; kind: "activity" | "funding" }) {
  let cls = "bg-slate-100 text-slate-700";
  if (kind === "activity") {
    if (label === "High") cls = "bg-emerald-100 text-emerald-800";
    else if (label === "Medium") cls = "bg-amber-100 text-amber-800";
  } else {
    if (label === "Strong") cls = "bg-emerald-100 text-emerald-800";
    else if (label === "Moderate") cls = "bg-sky-100 text-sky-800";
    else if (label === "Weak") cls = "bg-amber-50 text-amber-800";
  }
  return (
    <span className={`${chipCls} ${cls}`} title={`${kind === "activity" ? "Activity" : "Funding"} score ${score}/100`}>
      {kind === "activity" ? "Activity" : "Funding"} {score} · {label}
    </span>
  );
}

export function ScoreCard({
  title,
  subtitle,
  result,
  kind,
}: {
  title: string;
  subtitle: string;
  result: ScoreResult;
  kind: "activity" | "funding";
}) {
  const barCls = kind === "activity" ? "bg-indigo-500" : "bg-emerald-500";
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h4 className="text-sm font-semibold text-slate-900">{title}</h4>
          <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>
        </div>
        <div className="text-right">
          <div className="text-2xl font-bold leading-none text-slate-900">{result.score}</div>
          <div className="mt-1 text-xs font-medium text-slate-500">{result.label}</div>
        </div>
      </div>
      <ul className="mt-3 space-y-2">
        {result.parts.map((part) => (
          <li key={part.label}>
            <div className="flex items-baseline justify-between gap-2 text-xs">
              <span className="font-medium text-slate-700">{part.label}</span>
              <span className="shrink-0 tabular-nums text-slate-500">
                {part.points}/{part.max}
              </span>
            </div>
            <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
              <div
                className={`h-full rounded-full ${barCls}`}
                style={{ width: `${Math.max(0, Math.min(100, (part.points / Math.max(part.max, 1)) * 100))}%` }}
              />
            </div>
            <p className="mt-1 text-[11px] leading-snug text-slate-500">{part.detail}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function CopyButton({ text, label = "Copy", className }: { text: string; label?: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      try {
        const area = document.createElement("textarea");
        area.value = text;
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        document.execCommand("copy");
        document.body.removeChild(area);
        setCopied(true);
      } catch {
        setCopied(false);
      }
    }
    window.setTimeout(() => setCopied(false), 1800);
  }
  return (
    <button type="button" onClick={copy} className={className || btnSecondary}>
      {copied ? "Copied!" : label}
    </button>
  );
}

export function Drawer({
  open,
  onClose,
  children,
  width = "max-w-3xl",
  label = "Details",
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  width?: string;
  label?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40 flex justify-end" role="dialog" aria-modal="true" aria-label={label}>
      <button
        type="button"
        aria-label="Close panel"
        onClick={onClose}
        className="absolute inset-0 bg-slate-900/40 backdrop-blur-[1px]"
      />
      <div className={`thin-scroll relative z-50 h-full w-full ${width} overflow-y-auto bg-white shadow-2xl`}>{children}</div>
    </div>
  );
}

export function Modal({
  open,
  onClose,
  children,
  label = "Dialog",
  width = "max-w-2xl",
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  label?: string;
  width?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto p-2 sm:p-6" role="dialog" aria-modal="true" aria-label={label}>
      <button type="button" aria-label="Close dialog" onClick={onClose} className="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]" />
      <div className={`relative z-10 my-2 w-full ${width} rounded-2xl bg-white shadow-2xl`}>{children}</div>
    </div>
  );
}

export function Field({
  label,
  hint,
  children,
  className = "",
}: {
  label: string;
  hint?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={`block ${className}`}>
      <span className={labelCls}>{label}</span>
      {children}
      {hint ? <span className="mt-1 block text-[11px] leading-snug text-slate-500">{hint}</span> : null}
    </label>
  );
}

export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-2 flex items-center justify-between gap-3">
      <h3 className="text-sm font-semibold text-slate-900">{children}</h3>
      {right}
    </div>
  );
}
