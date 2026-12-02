import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef } from "react";
import { api, type ArticleList, type ArticleListPage } from "./api";
import { usePendingFlags } from "./articleFlags";

export const streamPageSize = 20;

export function useArticleStream(
  filters: URLSearchParams,
  startPage: number,
  paged: boolean,
  poll: number | false,
  enabled = true,
) {
  const normalized = new URLSearchParams(filters);
  normalized.delete("page");
  normalized.set("view", "list");
  normalized.set("page_size", String(streamPageSize));
  normalized.sort();
  const search = normalized.toString();
  const pending = usePendingFlags();
  const query = useInfiniteQuery({
    queryKey: ["reading-stream", search, startPage, paged],
    initialPageParam: startPage,
    enabled,
    queryFn: ({ pageParam, signal }) =>
      api<ArticleListPage>(`/articles?${search}&page=${pageParam}`, { signal }),
    getNextPageParam: (last, _pages, number) =>
      !paged && last.items.length && number * streamPageSize < last.total
        ? number + 1
        : undefined,
    placeholderData: keepPreviousData,
    staleTime: 30000,
    refetchOnWindowFocus: (q) => (q.state.data?.pages.length ?? 0) <= 1,
    refetchOnMount: (q) => (q.state.data?.pages.length ?? 0) <= 1,
    refetchInterval: (q) =>
      (q.state.data?.pages.length ?? 0) <= 1 ? poll : false,
  });
  const items = useMemo(() => {
    const byId = new Map<string, ArticleList>();
    for (const page of query.data?.pages || [])
      for (const article of page.items)
        if (!byId.has(article.id)) byId.set(article.id, article);
    for (const change of pending) {
      const id = change.path.split("/")[2],
        article = byId.get(id);
      if (article) byId.set(id, { ...article, ...change.body });
    }
    return [...byId.values()];
  }, [query.data, pending]);
  return { ...query, items, total: query.data?.pages.at(-1)?.total, search };
}

export function useScrollLoad(active: boolean, load: () => void) {
  const ref = useRef<HTMLDivElement>(null),
    action = useRef(load);
  action.current = load;
  useEffect(() => {
    if (!active || !ref.current || typeof IntersectionObserver === "undefined")
      return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (
          entries.some((entry) => entry.isIntersecting) &&
          !document.querySelector('[role="dialog"]') &&
          !document.hidden
        ) {
          observer.disconnect();
          action.current();
        }
      },
      { rootMargin: "0px 0px 220px" },
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [active]);
  return ref;
}
