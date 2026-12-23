// OpenAlex 4-level topic taxonomy: Domain -> Field -> Subfield -> Topic.

import type { Taxonomy, TaxonomyNode } from "@/lib/types";
import { cached, TTL } from "./cache";
import { oaGet } from "./openalex";
import type { KeyBag } from "./keys";
import { shortId } from "./util";

type RawNode = {
  id: string;
  display_name: string;
  domain?: { id?: string; display_name?: string } | null;
  field?: { id?: string; display_name?: string } | null;
};

type NodePage = { results?: RawNode[]; meta?: { count?: number } };

async function fetchNodes(bag: KeyBag, path: string, select: string): Promise<RawNode[]> {
  const out: RawNode[] = [];
  // OpenAlex allows at most 200 per page, and /subfields has 252 records, so paginate.
  for (let page = 1; page <= 5; page += 1) {
    let data: NodePage;
    try {
      ({ data } = await oaGet<NodePage>(bag, path, { per_page: 200, page, select }, "list", TTL.taxonomy));
    } catch (err) {
      // If `select` is rejected, retry this page once without it.
      if (page === 1 && err instanceof Error && /400|select|field|invalid/i.test(err.message)) {
        ({ data } = await oaGet<NodePage>(bag, path, { per_page: 200, page }, "list", TTL.taxonomy));
      } else {
        throw err;
      }
    }
    const results = data.results || [];
    out.push(...results);
    const count = data.meta?.count ?? out.length;
    if (!results.length || results.length < 200 || out.length >= count) break;
  }
  return out;
}

export async function getTaxonomy(bag: KeyBag): Promise<Taxonomy> {
  const { value } = await cached("taxonomy:v3", TTL.taxonomy, async () => {
    const [domainsRaw, fieldsRaw, subfieldsRaw] = await Promise.all([
      fetchNodes(bag, "/domains", "id,display_name"),
      fetchNodes(bag, "/fields", "id,display_name,domain"),
      fetchNodes(bag, "/subfields", "id,display_name,field,domain"),
    ]);

    const fields: TaxonomyNode[] = fieldsRaw
      .map((f) => ({
        id: shortId(f.id),
        name: f.display_name,
        domainId: shortId(f.domain?.id),
        domainName: f.domain?.display_name,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));

    const fieldById = new Map(fields.map((f) => [f.id, f]));

    const subfields: TaxonomyNode[] = subfieldsRaw
      .map((s) => {
        const fieldId = shortId(s.field?.id);
        const parent = fieldById.get(fieldId);
        return {
          id: shortId(s.id),
          name: s.display_name,
          fieldId,
          fieldName: s.field?.display_name || parent?.name,
          domainId: shortId(s.domain?.id) || parent?.domainId,
          domainName: s.domain?.display_name || parent?.domainName,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    const domains: TaxonomyNode[] = domainsRaw
      .map((d) => ({ id: shortId(d.id), name: d.display_name }))
      .sort((a, b) => a.name.localeCompare(b.name));

    return { domains, fields, subfields } satisfies Taxonomy;
  });
  return value;
}
