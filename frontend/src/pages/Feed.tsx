import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Search,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import {
  api,
  dateTime,
  type ArticleList,
  type Topic,
  type Publisher,
} from "../lib/api";
import {
  useAction,
  useCategories,
  useSettings,
  useSources,
  useStats,
} from "../lib/hooks";
import {
  Empty,
  ErrorNotice,
  IconButton,
  sourceLabel,
} from "../components/common";
import ArticleDetail from "../components/ArticleDetail";
import { useArticlePatch } from "../lib/articleFlags";
import { useArticleStream } from "../lib/articleStream";
import { CategorySlot, readingCategories } from "../lib/readingDirectory";
import {
  ArticleLine,
  StreamHead,
  StreamEnd,
} from "../components/ReadingStream";
import { useVisible } from "../lib/interaction";
import FeedFacets from "../components/FeedFacets";
import { BatchBar, SavedViews } from "../components/ResearchTools";
import { CollectionShelf } from "../components/ResearchLibrary";
import { listParams, useSelection } from "../lib/research";
import { useResultMotion } from "../lib/contentMotion";
import SectionTabs, { sectionTabId } from "../components/SectionTabs";

export default function Feed({ favorite = false }: { favorite?: boolean }) {
  const visible = useVisible();
  const slot = useContext(CategorySlot);
  const [params, setParams] = useSearchParams();
  const pendingParams = useRef(params);
  useLayoutEffect(() => {
    pendingParams.current = params;
  }, [params]);
  const q = params.get("q") || "";
  const [draft, setDraft] = useState(q);
  const [selected, setSelected] = useState<string | null>(null);
  const [sequence, setSequence] = useState<string[]>([]);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => setDraft(q), [q]);
  const sources = useSources();
  const topics = useQuery({
    queryKey: ["topics"],
    queryFn: ({ signal }) => api<Topic[]>("/topics", { signal }),
  });
  const publishers = useQuery({
    queryKey: ["publishers"],
    queryFn: ({ signal }) => api<Publisher[]>("/publishers", { signal }),
  });
  const categories = useCategories();
  const stats = useStats();
  const settings = useSettings();
  const collect = useAction();
  const analyze = useAction();
  const patch = useArticlePatch();
  const requestedPage = Number(params.get("page"));
  const page =
    Number.isSafeInteger(requestedPage) && requestedPage > 0
      ? requestedPage
      : 1;
  const paged = params.get("paging") === "pages" || params.has("page");
  const query = listParams(params);
  query.set("page", String(page));
  query.set("page_size", "20");
  query.set("view", "list");
  if (favorite) query.set("favorite", "true");
  const technical = params.get("technical") || (favorite ? "all" : "true");
  if (technical !== "all") query.set("technical", technical);
  else query.delete("technical");
  for (const [input, output] of [
    ["from", "after"],
    ["to", "before"],
  ]) {
    const date = params.get(input);
    if (date) {
      const time = new Date(`${date}T00:00:00`);
      if (input === "to") time.setDate(time.getDate() + 1);
      if (Number.isFinite(time.getTime()))
        query.set(output, time.toISOString());
    }
    query.delete(input);
  }
  const articles = useArticleStream(
    query,
    page,
    paged,
    visible && !selected ? (stats.data?.active_tasks ? 5000 : 30000) : false,
  );
  const motion = useResultMotion(
    params.toString(),
    !!articles.data && !articles.isPlaceholderData,
    articles.isError,
  );
  const selection = useSelection(
    articles.isPlaceholderData || !articles.data
      ? []
      : articles.items.map((a) => a.id),
  );
  useEffect(() => {
    if (!articles.data || articles.isFetching || articles.isPlaceholderData)
      return;
    const last = Math.max(1, Math.ceil((articles.total || 0) / 20));
    if (page > last)
      setParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          next.set("page", String(last));
          return next;
        },
        { replace: true },
      );
  }, [
    articles.data,
    articles.total,
    articles.isFetching,
    articles.isPlaceholderData,
    page,
    setParams,
  ]);
  const change = (key: string, value: string) => {
    const previous = pendingParams.current;
    if (key === "content_type" && (previous.get(key) || "") === value) return;
    const next = new URLSearchParams(previous);
    next.delete("sel");
    value ? next.set(key, value) : next.delete(key);
    if (key !== "page") next.delete("page");
    if (key === "content_type") {
      const sort = previous.get("sort") || "";
      const source = previous.get("source");
      if (
        (["downloads", "likes"].includes(sort) &&
          ["hf-models", "hf-datasets"].includes(source || "")) ||
        (["points", "comments"].includes(sort) && source === "hackernews")
      )
        next.delete("source");
    }
    if (
      ["source", "content_type", "publisher"].includes(key) &&
      ["citations", "downloads", "likes", "points", "comments"].includes(
        next.get("sort") || "",
      )
    )
      next.delete("sort");
    if (key === "sort" && value === "citations") {
      next.set("content_type", "papers");
      if (
        sources.data?.find((source) => source.id === next.get("source"))
          ?.kind !== "arxiv"
      )
        next.delete("source");
      next.delete("publisher");
    } else if (key === "sort" && ["downloads", "likes"].includes(value)) {
      const datasets =
        next.get("content_type") === "datasets" ||
        next.get("source") === "hf-datasets";
      next.set("content_type", datasets ? "datasets" : "models");
      next.set("source", datasets ? "hf-datasets" : "hf-models");
    } else if (key === "sort" && ["points", "comments"].includes(value)) {
      next.set("source", "hackernews");
      next.delete("content_type");
      next.delete("publisher");
    }
    motion.prepare(next.toString(), key === "content_type" ? "tab" : "list");
    pendingParams.current = next;
    setParams(next);
  };
  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    change("q", draft.trim());
  };
  const open = (article: ArticleList) => {
    setSequence(articles.items.map((a) => a.id));
    setSelected(article.id);
    if (!article.is_read)
      patch.mutate({
        path: `/articles/${article.id}`,
        body: { is_read: true },
      });
  };
  const typeTabs = (
    <SectionTabs
      label="资讯内容分类"
      panelId="feed-content-panel"
      items={readingCategories}
      vertical={!!slot}
      value={params.get("content_type") || ""}
      onChange={(value) => change("content_type", value)}
    />
  );
  return (
    <>
      <section className="page-heading library-heading">
        <div>
          <h1>{favorite ? "我的收藏" : "资讯库"}</h1>
          <p>
            {favorite
              ? `${stats.data?.favorites ?? "—"} 条已收藏资讯`
              : `最近采集 ${stats.data?.last_collection ? dateTime(stats.data.last_collection) : "尚未运行"}`}
          </p>
        </div>
        <div className="heading-actions">
          <button
            className="secondary-button"
            disabled={!settings.data?.llm_configured || analyze.isPending}
            onClick={() => analyze.mutate({ path: "/analyze" })}
          >
            <Sparkles size={15} />
            分析待处理
          </button>
          <button
            className="primary-button"
            disabled={collect.isPending || !stats.data?.enabled_sources}
            onClick={() => collect.mutate({ path: "/collect" })}
          >
            <ArrowDownToLine size={15} />
            {collect.isPending ? "正在提交" : "采集最新资讯"}
          </button>
        </div>
      </section>
      {favorite && <CollectionShelf />}
      <ErrorNotice
        error={
          articles.error ||
          collect.error ||
          analyze.error ||
          patch.error ||
          sources.error ||
          topics.error ||
          publishers.error ||
          categories.error
        }
      />
      {(collect.isSuccess || analyze.isSuccess) && (
        <div className="notice" role="status">
          任务已提交。
          <Link to="/tasks">
            查看运行状态 <ArrowUpRight size={12} />
          </Link>
        </div>
      )}
      {slot ? createPortal(typeTabs, slot) : typeTabs}
      <div className="search-toolbar library-search">
        <form className="search-field" onSubmit={submitSearch}>
          <Search size={16} />
          <input
            aria-label="搜索资讯"
            value={draft}
            maxLength={200}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="搜索模型、论文、项目…"
          />
          {draft && (
            <IconButton
              label="清除搜索"
              type="button"
              onClick={() => {
                setDraft("");
                change("q", "");
              }}
            >
              <X size={14} />
            </IconButton>
          )}
          <IconButton label="搜索" type="submit">
            <ArrowRight size={16} />
          </IconButton>
        </form>
        <select
          aria-label="按来源筛选"
          value={params.get("source") || ""}
          onChange={(event) => change("source", event.target.value)}
        >
          <option value="">全部来源</option>
          {sources.data?.map((s) => (
            <option key={s.id} value={s.id}>
              {sourceLabel(s.name)}
            </option>
          ))}
        </select>
        <label className="toolbar-field">
          排序
          <select
            aria-label="排序方式"
            value={params.get("sort") || "published"}
            onChange={(e) => change("sort", e.target.value)}
          >
            <option value="published">最新发布 / 来源时间</option>
            <option value="oldest">最早发布 / 来源时间</option>
            <option value="collected">最近收录</option>
            <option value="score">重要性优先</option>
            <option value="technical">技术相关性</option>
            <option value="citations">论文 · 被引次数</option>
            <option value="downloads">Hub 资源 · 下载量</option>
            <option value="likes">Hub 资源 · 喜欢数</option>
            <option value="points">HN 讨论 · Points</option>
            <option value="comments">HN 讨论 · 评论数</option>
          </select>
        </label>
        <IconButton
          label="更多筛选"
          active={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <SlidersHorizontal size={17} />
        </IconButton>
      </div>
      <div className="library-controls">
        <FeedFacets
          publishers={publishers.data || []}
          topics={topics.data || []}
          categories={categories.data || []}
          params={params}
          onChange={change}
        />
        <SavedViews
          scope={favorite ? "favorites" : "feed"}
          labels={Object.fromEntries(
            [
              ...(topics.data || []),
              ...(publishers.data || []),
              ...(categories.data || []),
            ]
              .map((x) => [x.id, x.label])
              .concat(
                (sources.data || []).map((x) => [x.id, sourceLabel(x.name)]),
              ),
          )}
        />
      </div>
      {publishers.data?.find((team) => team.id === params.get("publisher"))
        ?.author && (
        <button
          className="secondary-button"
          disabled={
            collect.isPending ||
            !sources.data?.some(
              (source) => source.id === "hf-models" && source.enabled,
            )
          }
          onClick={() =>
            collect.mutate({
              path: `/sources/hf-models/collect?publisher=${encodeURIComponent(params.get("publisher") || "")}`,
            })
          }
        >
          <ArrowDownToLine size={16} />
          采集该团队模型
        </button>
      )}
      {expanded && (
        <div className="filter-panel">
          <label>
            技术筛选
            <select
              aria-label="技术筛选"
              value={technical}
              onChange={(event) => change("technical", event.target.value)}
            >
              <option value="true">技术内容</option>
              <option value="all">全部原始资讯</option>
              <option value="false">未通过技术筛选</option>
            </select>
          </label>
          <label>
            开始日期
            <input
              type="date"
              value={params.get("from") || ""}
              onChange={(e) => change("from", e.target.value)}
            />
          </label>
          <label>
            滚动时间
            <select
              value={params.get("days") || ""}
              onChange={(e) => change("days", e.target.value)}
            >
              <option value="">不限</option>
              <option value="1">近 24 小时</option>
              <option value="7">近 7 天</option>
              <option value="30">近 30 天</option>
            </select>
          </label>
          <label>
            中文摘要
            <select
              value={params.get("has_summary") || ""}
              onChange={(e) => change("has_summary", e.target.value)}
            >
              <option value="">全部</option>
              <option value="true">已有中文摘要</option>
              <option value="false">暂无中文摘要</option>
            </select>
          </label>
          <label>
            摘要依据
            <select
              value={params.get("summary_scope") || ""}
              onChange={(e) => change("summary_scope", e.target.value)}
            >
              <option value="">全部</option>
              <option value="record">仅条目摘要</option>
            </select>
          </label>
          {!favorite && (
            <label>
              收藏状态
              <select
                value={params.get("favorite") || ""}
                onChange={(e) => change("favorite", e.target.value)}
              >
                <option value="">全部</option>
                <option value="true">已收藏</option>
                <option value="false">未收藏</option>
              </select>
            </label>
          )}
          <label>
            个人笔记或标签
            <input
              maxLength={200}
              value={params.get("personal") || ""}
              onChange={(e) => change("personal", e.target.value)}
              placeholder="搜索个人资料"
            />
          </label>
          <label>
            结束日期
            <input
              type="date"
              value={params.get("to") || ""}
              onChange={(e) => change("to", e.target.value)}
            />
          </label>
          <label>
            阅读状态
            <select
              value={params.get("read") || ""}
              onChange={(e) => change("read", e.target.value)}
            >
              <option value="">全部</option>
              <option value="false">未读</option>
              <option value="true">已读</option>
            </select>
          </label>
          <label>
            处理状态
            <select
              value={params.get("status") || ""}
              onChange={(e) => change("status", e.target.value)}
            >
              <option value="">全部</option>
              <option value="pending">待分析</option>
              <option value="analyzed">已分析</option>
              <option value="failed">分析失败</option>
              <option value="filtered">已过滤</option>
            </select>
          </label>
          <button
            className="text-button"
            onClick={() => {
              setParams({});
              setDraft("");
            }}
          >
            重置筛选
          </button>
        </div>
      )}
      <div className="library-list-controls">
        <div className="feed-toolbar">
          <div className="stream-scopes" role="group" aria-label="阅读范围">
            {[
              ["", "全部"],
              ["false", "未读"],
              ["true", "已读"],
            ].map(([v, label]) => (
              <button
                key={label}
                aria-pressed={(params.get("read") || "") === v}
                onClick={() => change("read", v)}
              >
                {label}
              </button>
            ))}
            <span>{articles.total ?? "…"} 条</span>
          </div>
          <select
            aria-label="浏览方式"
            value={paged ? "pages" : "stream"}
            onChange={(e) => {
              const next = new URLSearchParams(params);
              next.delete("page");
              next.delete("sel");
              if (e.target.value === "pages") next.set("paging", "pages");
              else next.delete("paging");
              setParams(next);
            }}
          >
            <option value="stream">连续滚动</option>
            <option value="pages">分页浏览</option>
          </select>
        </div>
        <BatchBar
          selection={selection}
          loaded={!paged && articles.items.length > 20}
        />
      </div>
      <div className="stream-layout">
        <section
          ref={motion.ref}
          className="feed-list"
          aria-busy={articles.isFetching}
          id="feed-content-panel"
          role="tabpanel"
          aria-labelledby={sectionTabId(
            "feed-content-panel",
            params.get("content_type") || "",
          )}
          tabIndex={0}
        >
          {articles.isPending && <Empty title="正在读取资讯" busy />}
          {articles.isError && !articles.data && (
            <>
              <Empty
                title="暂时无法读取资讯"
                detail="请检查本地服务，或稍后重试。"
              />
              <div className="stream-end">
                <button
                  className="secondary-button"
                  onClick={() => void articles.refetch()}
                >
                  重新读取资讯
                </button>
              </div>
            </>
          )}
          {articles.total === 0 && !articles.isError && (
            <Empty
              title={favorite ? "暂无收藏" : "没有匹配的资讯"}
              detail={
                favorite
                  ? "收藏的内容会保留在这里。"
                  : "调整筛选条件，或采集新的资讯。"
              }
            />
          )}
          {!!articles.items.length && <StreamHead />}
          {articles.items.map((article) => (
            <ArticleLine
              key={article.id}
              article={article}
              topics={topics.data || []}
              categories={categories.data}
              selection={selection}
              onOpen={open}
              busy={patch.isPending}
              onPatch={(id, body) =>
                patch.mutateAsync({ path: `/articles/${id}`, body })
              }
            />
          ))}
          {paged ? (
            <div className="pagination">
              <IconButton
                label="上一页"
                disabled={page <= 1}
                onClick={() => change("page", String(page - 1))}
              >
                <ArrowLeft size={16} />
              </IconButton>
              <span>
                第 {page} / {Math.max(1, Math.ceil((articles.total || 0) / 20))}{" "}
                页
              </span>
              <IconButton
                label="下一页"
                disabled={!articles.total || page * 20 >= articles.total}
                onClick={() => change("page", String(page + 1))}
              >
                <ArrowRight size={16} />
              </IconButton>
            </div>
          ) : (
            !!articles.items.length && (
              <StreamEnd
                count={articles.items.length}
                total={articles.total || 0}
                more={articles.hasNextPage}
                loading={articles.isFetchingNextPage}
                failed={articles.isFetchNextPageError}
                paused={
                  !!selected ||
                  articles.isPlaceholderData ||
                  articles.isRefetching
                }
                load={() =>
                  void articles.fetchNextPage({ cancelRefetch: false })
                }
              />
            )
          )}
        </section>
      </div>
      <ArticleDetail
        id={selected}
        sequence={sequence}
        onClose={() => setSelected(null)}
        onSelect={(id) => {
          setSelected(id);
          if (!articles.items.find((a) => a.id === id)?.is_read)
            patch.mutate({ path: `/articles/${id}`, body: { is_read: true } });
        }}
      />
    </>
  );
}
