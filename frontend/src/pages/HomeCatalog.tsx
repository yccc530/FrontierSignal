import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import {
  ArrowDownWideNarrow,
  ArrowRight,
  ArrowUpWideNarrow,
  FolderGit2,
  ListPlus,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { api, type Topic } from "../lib/api";
import {
  catalogBoard,
  catalogLocation,
  sectionNames,
  sortNames,
  isProjectSection,
  type CatalogPage,
  type CatalogSection,
  type CatalogSort,
} from "../lib/catalog";
import { useArticlePatch, useFlaggedQuery } from "../lib/articleFlags";
import ArticleDetail from "../components/ArticleDetail";
import CatalogLine from "../components/CatalogLine";
import CatalogPager from "../components/CatalogPager";
import { Empty, ErrorNotice, IconButton } from "../components/common";
import TopicNavigation from "../components/TopicNavigation";

const primary: CatalogSection[] = [
  "all",
  "projects",
  "new",
  "papers",
  "models",
  "tools",
  "releases",
  "datasets",
];
const other: CatalogSection[] = [
  "discussions",
  "official",
  "workflows",
  "other",
];
const pretty = (n: number) => n.toLocaleString("zh-CN");

export default function HomeCatalog() {
  const [params, setParams] = useSearchParams();
  const {
    section,
    sort,
    direction,
    basis,
    days,
    options,
    page,
    size,
    q,
    topic,
    query,
  } = catalogLocation(params);
  const [draft, setDraft] = useState(q),
    [selected, setSelected] = useState<string | null>(null),
    [sequence, setSequence] = useState<string[]>([]);
  useEffect(() => setDraft(q), [q]);
  const topics = useQuery({
    queryKey: ["topics"],
    queryFn: ({ signal }) => api<Topic[]>("/topics", { signal }),
    staleTime: 300000,
  });
  const results = useFlaggedQuery({
    queryKey: ["catalog", query.toString()],
    queryFn: ({ signal }) => api<CatalogPage>(`/catalog?${query}`, { signal }),
    staleTime: 60000,
    refetchOnWindowFocus: false,
  });
  const { data } = results;
  const patch = useArticlePatch();
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / size));
  function change(values: Record<string, string | null>) {
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      next.delete("page");
      for (const [key, value] of Object.entries(values)) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      return next;
    });
  }
  useEffect(() => {
    if (data && !results.isPlaceholderData && data.page !== page)
      setParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          if (data.page === 1) next.delete("page");
          else next.set("page", String(data.page));
          return next;
        },
        { replace: true },
      );
  }, [data, page, results.isPlaceholderData, setParams]);
  const boardHref = (board: CatalogSection) => ({
    pathname: "/",
    search: catalogBoard(params, board).toString(),
  });
  const pageHref = (number: number) => {
    const next = new URLSearchParams(params);
    if (number > 1) next.set("page", String(number));
    else next.delete("page");
    return next.size ? `/?${next}` : "/";
  };
  const select = (id: string) => {
    setSelected(id);
    if (!data?.items.find((r) => r.id === id)?.is_read)
      patch.mutate({ path: `/articles/${id}`, body: { is_read: true } });
  };
  const project = isProjectSection(section);
  function chooseSort(value: CatalogSort) {
    if (!options.includes(value) && ["heat", "stars"].includes(value)) {
      const next = catalogBoard(params, "projects");
      next.set("sort", value);
      setParams(next);
    } else change({ sort: value, direction: null });
  }
  const metricHeader =
    sort === "heat"
      ? "昨日获星 (UTC)"
      : sort === "growth24"
        ? "24h 净增"
        : sort === "forks"
          ? "Forks"
          : project
            ? "Stars"
            : section === "papers"
              ? "被引次数"
              : ["models", "datasets"].includes(section)
                ? "下载量"
                : section === "discussions"
                  ? "HN points"
                  : "来源指标";
  const linkCurated = new URLSearchParams({ view: "curated" });
  if (topic) linkCurated.set("topic", topic);
  const pending = results.isPlaceholderData;
  return (
    <div className="catalog-page">
      <header className="catalog-heading">
        <div className="catalog-heading-copy">
          <h1>{section === "all" ? "技术动态" : sectionNames[section]}</h1>
          <p>
            {section === "new"
              ? `近 ${days} 天${basis === "created" ? "在 GitHub 创建" : "首次收录到本地"}的仓库`
              : section === "projects" && data
                ? `${pretty(data.counts.projects || 0)} 个仓库 · 近 7 天收录 ${pretty(data.counts.new || 0)} 个`
                : data
                  ? `${pretty(data.counts.projects || 0)} 个仓库 · ${pretty(data.counts.papers || 0)} 篇论文 · ${pretty(data.counts.models || 0)} 条模型资讯`
                  : "正在读取库存"}
          </p>
        </div>
        <form
          role="search"
          className="search-field catalog-search"
          onSubmit={(e) => {
            e.preventDefault();
            change({ q: draft.trim() || null });
          }}
        >
          <Search size={17} />
          <input
            aria-label="搜索当前目录"
            placeholder={
              project ? "搜索仓库、项目简介…" : "搜索项目、论文、模型…"
            }
            maxLength={200}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          {(draft || q) && (
            <IconButton
              type="button"
              label="清除搜索"
              onClick={() => {
                setDraft("");
                change({ q: null });
              }}
            >
              <X size={14} />
            </IconButton>
          )}
          <IconButton type="submit" label="搜索目录">
            <ArrowRight size={16} />
          </IconButton>
        </form>
        <IconButton
          label="刷新本地目录"
          disabled={results.isFetching}
          onClick={() => void results.refetch()}
        >
          <RefreshCw size={16} />
        </IconButton>
        <Link className="catalog-curated" to={`/?${linkCurated}`}>
          <Sparkles size={15} />
          精选推荐
        </Link>
      </header>
      <nav className="catalog-boards" aria-label="首页栏目">
        {primary.map((board) => (
          <Link
            key={board}
            to={boardHref(board)}
            aria-current={board === section ? "page" : undefined}
          >
            {board === "projects" ? (
              <FolderGit2 size={14} />
            ) : board === "new" ? (
              <ListPlus size={14} />
            ) : null}
            {sectionNames[board]}
            <small>{data ? pretty(data.counts[board] || 0) : "…"}</small>
          </Link>
        ))}
        <select
          aria-label="更多内容栏目"
          value={other.includes(section) ? section : ""}
          onChange={(e) =>
            setParams(catalogBoard(params, e.target.value as CatalogSection))
          }
        >
          <option value="" disabled>
            更多栏目
          </option>
          {other.map((board) => (
            <option key={board} value={board}>
              {sectionNames[board]}
              {data ? ` (${data.counts[board] || 0})` : ""}
            </option>
          ))}
        </select>
      </nav>
      {topics.data && <TopicNavigation topics={topics.data} />}
      {section === "new" && (
        <div className="catalog-new-options">
          <div role="group" className="stream-scopes" aria-label="新增项目口径">
            {(
              [
                ["added", "首次收录"],
                ["created", "仓库新建"],
              ] as const
            ).map(([key, name]) => (
              <button
                key={key}
                aria-pressed={basis === key}
                onClick={() =>
                  change({ basis: key, sort: key, direction: null })
                }
              >
                {name}
              </button>
            ))}
          </div>
          <select
            aria-label="新增项目时间范围"
            value={days}
            onChange={(e) => change({ days: e.target.value })}
          >
            {[7, 30, 90, 365].map((n) => (
              <option value={n} key={n}>
                近 {n} 天
              </option>
            ))}
          </select>
        </div>
      )}
      <div className="catalog-tools">
        <div className="catalog-sorts" role="group" aria-label="目录排序">
          {(section === "all" ? [...options, "heat", "stars"] : options).map(
            (key) => {
              const value = key as CatalogSort;
              return (
                <button
                  key={value}
                  aria-pressed={sort === value}
                  title={
                    value === "heat"
                      ? "按 GitHub 上一个完整 UTC 日的获星数排序"
                      : value === "stars"
                        ? "按 GitHub 仓库累计 Stars 排序"
                        : sortNames[value]
                  }
                  onClick={() => chooseSort(value)}
                >
                  {sortNames[value]}
                </button>
              );
            },
          )}
          {sort !== "mixed" && (
            <IconButton
              label={
                direction === "desc" ? "降序，切换为升序" : "升序，切换为降序"
              }
              onClick={() =>
                change({ direction: direction === "asc" ? null : "asc" })
              }
            >
              {direction === "asc" ? (
                <ArrowUpWideNarrow size={16} />
              ) : (
                <ArrowDownWideNarrow size={16} />
              )}
            </IconButton>
          )}
        </div>
        <div className="catalog-volume">
          <select
            aria-label="每页条数"
            value={size}
            onChange={(e) => change({ size: e.target.value })}
          >
            {[30, 50, 100].map((n) => (
              <option value={n} key={n}>
                {n} 条 / 页
              </option>
            ))}
          </select>
        </div>
        <div className="catalog-position">
          <span role="status">
            {pending
              ? "正在切换结果…"
              : data
                ? `共 ${pretty(data.total)} 条${data.total ? ` · 第 ${pretty((data.page - 1) * size + 1)}–${pretty(Math.min(data.page * size, data.total))} 条` : ""}`
                : results.isError
                  ? "目录读取失败"
                  : "读取目录中…"}
          </span>
          {data && (
            <CatalogPager page={data.page} pages={pages} href={pageHref} />
          )}
        </div>
      </div>
      <ErrorNotice error={results.error || patch.error} />
      {results.isError && (
        <button
          className="secondary-button"
          onClick={() => void results.refetch()}
        >
          重试读取目录
        </button>
      )}
      {sort === "heat" && data && !pending && (
        <p className="catalog-hint">GitHub 日榜 · {data.heat_day} (UTC)</p>
      )}
      {sort === "growth24" &&
        data?.page === 1 &&
        !pending &&
        data.items.length > 0 &&
        data.items[0].growth == null && (
          <p className="catalog-hint">
            当前项目的快照尚不足以计算约 24 小时净增。
          </p>
        )}
      <section
        aria-label="目录列表"
        aria-busy={results.isFetching}
        className="catalog-results"
        inert={pending}
      >
        {results.isPending && <Empty title="正在读取目录" busy />}
        {data?.total === 0 && (
          <Empty
            title="没有匹配的资料"
            detail={
              section === "new"
                ? "可调整时间范围、技术方向或搜索词。"
                : "可切换栏目、技术方向或搜索词。"
            }
          />
        )}
        {!!data?.items.length && (
          <>
            <div className="catalog-grid catalog-columns" aria-hidden="true">
              <span>{project ? "项目名称与简介" : "标题与主题"}</span>
              <span>来源</span>
              <span>{metricHeader}</span>
              <span>
                {sort === "added"
                  ? "首次收录"
                  : sort === "created"
                    ? "仓库创建"
                    : "活动时间"}
              </span>
              <span />
            </div>
            {data.items.map((row) => (
              <CatalogLine
                key={row.id}
                row={row}
                topics={topics.data || []}
                sort={sort}
                busy={patch.isPending}
                open={() => {
                  setSequence(data.items.map((item) => item.id));
                  select(row.id);
                }}
                bookmark={() =>
                  patch.mutateAsync({
                    path: `/articles/${row.id}`,
                    body: { is_favorite: !row.is_favorite },
                  })
                }
              />
            ))}
          </>
        )}
      </section>
      {!!data?.total && (
        <footer className="catalog-foot">
          <span>
            第 {data.page} / {pages} 页
          </span>
          <CatalogPager page={data.page} pages={pages} href={pageHref} jump />
        </footer>
      )}
      <ArticleDetail
        id={selected}
        sequence={sequence}
        onClose={() => setSelected(null)}
        onSelect={select}
      />
    </div>
  );
}
