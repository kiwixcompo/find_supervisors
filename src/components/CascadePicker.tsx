"use client";

import { useEffect, useState } from "react";
import type { Taxonomy, TopicNode } from "@/lib/types";
import { cachedApi, CACHE_TTL } from "@/lib/client/idb";
import { apiErrorMessage } from "@/lib/client/api";
import { inputCls, labelCls } from "./ui";

export type AreaValue = { domainId: string; fieldId: string; subfieldId: string; topicId: string };

export const EMPTY_AREA: AreaValue = { domainId: "", fieldId: "", subfieldId: "", topicId: "" };

export function CascadePicker({ value, onChange }: { value: AreaValue; onChange: (next: AreaValue) => void }) {
  const [taxonomy, setTaxonomy] = useState<Taxonomy | null>(null);
  const [taxError, setTaxError] = useState<string | null>(null);
  const [topics, setTopics] = useState<TopicNode[]>([]);
  const [topicsLoading, setTopicsLoading] = useState(false);

  useEffect(() => {
    let alive = true;
    cachedApi<Taxonomy>("/api/taxonomy", undefined, CACHE_TTL.taxonomy)
      .then(({ data }) => {
        if (alive) setTaxonomy(data);
      })
      .catch((err) => {
        if (alive) setTaxError(apiErrorMessage(err));
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!value.subfieldId) {
      setTopics([]);
      return;
    }
    let alive = true;
    setTopicsLoading(true);
    cachedApi<{ topics: TopicNode[] }>(`/api/topics?subfield=${encodeURIComponent(value.subfieldId)}`, undefined, CACHE_TTL.topics)
      .then(({ data }) => {
        if (alive) setTopics(data.topics || []);
      })
      .catch(() => {
        if (alive) setTopics([]);
      })
      .finally(() => {
        if (alive) setTopicsLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [value.subfieldId]);

  const domains = taxonomy?.domains || [];
  const fields = (taxonomy?.fields || []).filter((f) => !value.domainId || f.domainId === value.domainId);
  const subfields = (taxonomy?.subfields || []).filter((s) => {
    if (value.fieldId) return s.fieldId === value.fieldId;
    if (value.domainId) return s.domainId === value.domainId;
    return true;
  });

  const loading = !taxonomy && !taxError;

  return (
    <div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="block">
          <span className={labelCls}>Domain</span>
          <select
            className={inputCls}
            value={value.domainId}
            disabled={loading || !taxonomy}
            onChange={(e) => onChange({ domainId: e.target.value, fieldId: "", subfieldId: "", topicId: "" })}
          >
            <option value="">{loading ? "Loading…" : "All domains"}</option>
            {domains.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className={labelCls}>Field</span>
          <select
            className={inputCls}
            value={value.fieldId}
            disabled={loading || !taxonomy}
            onChange={(e) => {
              const fieldId = e.target.value;
              const field = fields.find((f) => f.id === fieldId);
              onChange({ ...value, domainId: value.domainId || field?.domainId || "", fieldId, subfieldId: "", topicId: "" });
            }}
          >
            <option value="">{loading ? "Loading…" : "All fields"}</option>
            {fields.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className={labelCls}>Subfield (subcategory)</span>
          <select
            className={inputCls}
            value={value.subfieldId}
            disabled={loading || !taxonomy}
            onChange={(e) => {
              const subfieldId = e.target.value;
              const sub = subfields.find((s) => s.id === subfieldId);
              onChange({
                domainId: value.domainId || sub?.domainId || "",
                fieldId: value.fieldId || sub?.fieldId || "",
                subfieldId,
                topicId: "",
              });
            }}
          >
            <option value="">{loading ? "Loading…" : "All subfields"}</option>
            {subfields.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className={labelCls}>Topic</span>
          <select
            className={inputCls}
            value={value.topicId}
            disabled={!value.subfieldId || topicsLoading}
            onChange={(e) => onChange({ ...value, topicId: e.target.value })}
          >
            <option value="">
              {!value.subfieldId ? "Pick a subfield first" : topicsLoading ? "Loading topics…" : "All topics in subfield"}
            </option>
            {topics.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {taxError ? (
        <p className="mt-2 text-xs text-rose-600">
          The research area list could not load. {taxError} You can still search by university, country, or keyword.
        </p>
      ) : null}
      {taxonomy ? (
        <p className="mt-2 text-[11px] text-slate-500">
          OpenAlex taxonomy: domain → field → subfield → topic. Picking a higher level covers all topics below it.
        </p>
      ) : null}
    </div>
  );
}
