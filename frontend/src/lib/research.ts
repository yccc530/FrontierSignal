import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLayoutEffect, useState } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import { api } from "./api";
import { confirmBatchFlags } from "./articleFlags";

export type Scope = "feed" | "projects" | "favorites";
export type SavedView = {
  id: string;
  scope: Scope;
  name: string;
  filters: Record<string, string>;
};
export type Collection = {
  id: string;
  name: string;
  updated_at: string;
  count: number;
};
export type Material = {
  id: string;
  title: string | null;
  title_zh: string | null;
  source: string;
  kind: string;
  summary_zh: string | null;
  brief_kind?: import("./api").BriefKind | null;
  brief_text?: string | null;
  note: string | null;
  tags: string[];
  added_at: string;
  annotated_at: string | null;
};
export type CollectionPage = {
  collection: Collection;
  items: Material[];
  total: number;
};
export type Annotation = {
  note: string;
  tags: string[];
  collections: string[];
  updated_at: string | null;
};
export type Evidence = {
  id: string;
  title: string;
  kind: string;
  source: string;
  url: string | null;
  reading_revision: string;
  version: string;
  fields: Record<string, string | null>;
  excerpt: string;
  summary: string;
  analysis: string;
  note: string;
  tags: string[];
  anchor?: {
    key: string;
    type: "clip" | "passage" | "field" | "summary" | "analysis" | "note";
    label: string;
    stance?: string;
    edition_id?: string;
    start?: number;
    end?: number;
    clip_id?: string;
  };
};
export type Report = {
  id: string;
  collection_id: string | null;
  question: string;
  focus: string;
  mode: "compilation" | "ai";
  status: string;
  step: string;
  error: string | null;
  created_at: string;
  updated_at: string;
  input_count: number;
};
export type ReportDetail = Report & {
  revision: number | null;
  revisions: { number: number; created_at: string }[];
  inputs: Evidence[];
  markdown: string;
  attempts: {
    started_at: string;
    model: string | null;
    input_tokens: number | null;
    output_tokens: number | null;
  }[];
};

export const writeResearch = <T>(
  path: string,
  method: string,
  value?: unknown,
) =>
  api<T>(`/research${path}`, {
    method,
    body: value === undefined ? undefined : JSON.stringify(value),
  });
export function useCollections(enabled = true) {
  return useQuery({
    queryKey: ["research-collections"],
    queryFn: ({ signal }) =>
      api<Collection[]>("/research/collections", { signal }),
    enabled,
  });
}
export function useCollectionPage(id: string, q: string, page: number) {
  return useQuery({
    queryKey: ["research-collection", id, q, page],
    queryFn: ({ signal }) =>
      api<CollectionPage>(
        `/research/collections/${id}?${new URLSearchParams({ q, page: String(page) })}`,
        { signal },
      ),
  });
}
export function listParams(params: URLSearchParams) {
  const next = new URLSearchParams(params);
  for (const key of ["saved", "sel", "paging"]) next.delete(key);
  return next;
}
export function useSelection(available: string[]) {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const fromUrl = params.get("sel") || "";
  const [checked, setChecked] = useState(fromUrl);
  useLayoutEffect(() => setChecked(fromUrl), [fromUrl]);
  const selected = new Set(checked.split(","));
  const ids = available.filter((id) => selected.has(id));
  function set(ids: string[]) {
    if(ids.length>100) return;
    const next = new URLSearchParams(params);
    const value = ids.join(",");
    setChecked(value);
    if (ids.length) next.set("sel", value);
    else next.delete("sel");
    setParams(next, { replace: true });
  }
  const back = location.pathname + location.search;
  return {
    ids,
    all: available.length > 0 && ids.length === available.length,
    available,
    set,
    toggle: (id: string) =>
      set(ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]),
    compare: `${location.pathname}/compare?${new URLSearchParams({ ids: ids.join(","), back })}`,
  };
}
export type Selection = ReturnType<typeof useSelection>;
export type BatchAction = "add" | "remove" | "read" | "favorite";
export function useBatch() {
  const client = useQueryClient();
  return useMutation({
    scope: { id: "article-flags" },
    mutationFn: (value: {
      ids: string[];
      action: BatchAction;
      collection_id?: string;
    }) =>
      writeResearch<{
        changed: string[];
        unchanged: string[];
        missing: string[];
      }>("/batch", "POST", value),
    onSuccess: async (result, value) => {
      const ids = [...result.changed, ...result.unchanged];
      if (value.action === "read" || value.action === "favorite") {
        await confirmBatchFlags(
          client,
          ids,
          value.action === "read" ? { is_read: true } : { is_favorite: true },
        );
      } else
        await Promise.all([
          client.invalidateQueries({
            queryKey: ["research-collection", value.collection_id],
          }),
          client.invalidateQueries({ queryKey: ["research-collections"] }),
          ...ids.map((id) =>
            client.invalidateQueries({ queryKey: ["research-material", id] }),
          ),
        ]);
    },
  });
}
export const resultMessage = (r: {
  changed: string[];
  unchanged: string[];
  missing: string[];
}) =>
  `已修改 ${r.changed.length} 条，原状态相同 ${r.unchanged.length} 条，未找到 ${r.missing.length} 条`;
