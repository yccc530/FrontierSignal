import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams, Link } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  Radar,
  Search,
  TrendingUp,
  Sparkles,
  Library,
  Blocks,
} from "lucide-react";
import { api, type Project, type Topic } from "../lib/api";
import { useAction, useSources, useStats } from "../lib/hooks";
import { useVisible } from "../lib/interaction";
import { useResultMotion } from "../lib/contentMotion";
import { useArticlePatch, useFlaggedQuery } from "../lib/articleFlags";
import { Empty, ErrorNotice, IconButton } from "../components/common";
import { ProjectHistory, ProjectItem } from "../components/Intelligence";
import ArticleDetail from "../components/ArticleDetail";
import { BatchBar, Pick, SavedViews } from "../components/ResearchTools";
import { listParams, useSelection } from "../lib/research";

export default function Projects() {
  const visible = useVisible(),
    stats = useStats();
  const [params, setParams] = useSearchParams();
  const pendingParams = useRef(params);
  useLayoutEffect(() => {
    pendingParams.current = params;
  }, [params]);
  const [draft, setDraft] = useState(params.get("q") || "");
  const searchTerm = params.get("q") || "";
  useEffect(() => setDraft(searchTerm), [searchTerm]);
  const [selected, setSelected] = useState<string | null>(null);
  const [history, setHistory] = useState<Project | null>(null);
  const collect = useAction();
  const patch = useArticlePatch();
  const sources = useSources();
  const page = Math.max(1, Number(params.get("page")) || 1);
  const pool = params.get("pool") || "rising";
  const sort =
    pool === "infrastructure"
      ? params.get("sort") === "updated"
        ? "updated"
        : "stars"
      : params.get("sort") || "recommended";
  const query = listParams(params);
  if (pool === "infrastructure") query.set("sort", sort);
  query.set("page", String(page));
  query.set("page_size", "12");
  const projects = useFlaggedQuery({
    queryKey: ["projects", query.toString()],
    queryFn: ({ signal }) =>
      api<{
        items: Project[];
        total: number;
        truncated: boolean;
        counts: Record<string, number>;
      }>(`/projects?${query}`, { signal }),
    refetchInterval: visible
      ? stats.data?.active_tasks
        ? 15000
        : 30000
      : false,
    refetchOnWindowFocus: "always",
  });
  const topics = useQuery({
    queryKey: ["topics"],
    queryFn: ({ signal }) => api<Topic[]>("/topics", { signal }),
  });
  const selection = useSelection(
    projects.isPlaceholderData || projects.isError
      ? []
      : projects.data?.items.map((p) => p.article_id) || [],
  );
  useEffect(() => {
    if (!projects.data || projects.isPlaceholderData || projects.isFetching)
      return;
    const last = Math.max(1, Math.ceil(projects.data.total / 12));
    if (page > last)
      setParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          next.set("page", String(last));
          next.delete("sel");
          return next;
        },
        { replace: true },
      );
  }, [
    page,
    projects.data,
    projects.isPlaceholderData,
    projects.isFetching,
    setParams,
  ]);
  const motion = useResultMotion(
    params.toString(),
    !!projects.data && !projects.isPlaceholderData,
    projects.isError,
  );
  const change = (key: string, value: string) => {
    // Keep rapid filter changes together while the router is still rendering.
    const next = new URLSearchParams(pendingParams.current);
    next.delete("sel");
    value ? next.set(key, value) : next.delete(key);
    if (key !== "page") next.delete("page");
    pendingParams.current = next;
    motion.prepare(next.toString(), key === "pool" ? "tab" : "list");
    setParams(next);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    change("q", draft.trim());
  };
  const open = (id: string) => {
    setSelected(id);
    patch.mutate({ path: `/articles/${id}`, body: { is_read: true } });
  };
  return (
    <>
      <section className="page-heading">
        <div>
          <div className="eyebrow">短期增长与新项目发现</div>
          <h1>AI 开源项目</h1>
          <p>
            {projects.data?.total ?? "—"} 个项目 ·{" "}
            {pool === "rising"
              ? "已观测到增长异动"
              : pool === "new"
                ? "近 30 天创建"
                : pool === "infrastructure"
                  ? "累计指标，不代表近期增长"
                  : "全部跟踪记录"}
          </p>
        </div>
        <button
          className="primary-button"
          disabled={
            collect.isPending ||
            !sources.data?.find((source) => source.id === "github-discovery")
              ?.enabled
          }
          onClick={() =>
            collect.mutate({ path: "/sources/github-discovery/collect" })
          }
        >
          <Radar size={16} /> 发现项目
        </button>
      </section>
      <ErrorNotice
        error={projects.error || topics.error || collect.error || patch.error}
      />
      {collect.isSuccess && (
        <div className="notice" role="status">
          发现任务已提交。<Link to="/tasks">查看任务</Link>
        </div>
      )}
      <div className="project-pools" role="group" aria-label="项目范围">
        {[
          { id: "rising", label: "增长异动", icon: TrendingUp },
          { id: "new", label: "新项目", icon: Sparkles },
          { id: "infrastructure", label: "常用基础设施", icon: Blocks },
          { id: "all", label: "全部项目", icon: Library },
        ].map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            aria-pressed={pool === id}
            onClick={() => change("pool", id)}
          >
            <Icon size={15} /> {label}{" "}
            <span>{projects.data?.counts[id] ?? "—"}</span>
          </button>
        ))}
      </div>
      <div className="search-toolbar">
        <form className="search-field" onSubmit={submit}>
          <Search size={16} />
          <input
            aria-label="搜索项目"
            placeholder="项目名称或简介"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            maxLength={200}
          />
          <IconButton type="submit" label="搜索项目提交">
            <ArrowRight size={16} />
          </IconButton>
        </form>
        <select
          aria-label="项目技术主题"
          value={params.get("topic") || ""}
          onChange={(event) => change("topic", event.target.value)}
        >
          <option value="">全部方向</option>
          {topics.data?.map((topic) => (
            <option key={topic.id} value={topic.id}>
              {topic.label}
            </option>
          ))}
        </select>
        <select
          aria-label="项目排序"
          value={sort}
          onChange={(event) => change("sort", event.target.value)}
        >
          {pool !== "infrastructure" && (
            <>
              <option value="recommended">增长动量优先</option>
              <option value="growth24">约 24h Stars 净增</option>
              <option value="growth7">约 7d Stars 净增</option>
            </>
          )}
          <option value="stars">累计 Stars</option>
          <option value="updated">最近代码更新</option>
        </select>
        <select
          aria-label="项目阅读状态"
          value={params.get("read") || ""}
          onChange={(e) => change("read", e.target.value)}
        >
          <option value="">全部阅读状态</option>
          <option value="false">未读</option>
          <option value="true">已读</option>
        </select>
        <select
          aria-label="项目收藏状态"
          value={params.get("favorite") || ""}
          onChange={(e) => change("favorite", e.target.value)}
        >
          <option value="">全部收藏状态</option>
          <option value="true">已收藏</option>
          <option value="false">未收藏</option>
        </select>
      </div>
      <SavedViews
        scope="projects"
        labels={Object.fromEntries(
          (topics.data || []).map((t) => [t.id, t.label]),
        )}
      />
      <BatchBar selection={selection} />
      <div ref={motion.ref} aria-busy={projects.isFetching}>
        {projects.isPending ? (
          <Empty title="正在读取项目" busy />
        ) : projects.data?.items.length ? (
          <div className="project-grid project-library">
            {projects.data.items.map((project) => (
              <ProjectItem
                key={project.id}
                project={project}
                pick={
                  <Pick
                    selection={selection}
                    id={project.article_id}
                    title={project.name}
                  />
                }
                topics={topics.data || []}
                onOpen={open}
                onHistory={setHistory}
                infrastructureView={pool === "infrastructure"}
              />
            ))}
          </div>
        ) : (
          !projects.error && (
            <Empty
              title={
                pool === "rising"
                  ? "暂未观测到符合条件的增长异动"
                  : "没有匹配的项目"
              }
            />
          )
        )}
      </div>
      <div className="pagination">
        <IconButton
          label="上一页"
          disabled={page <= 1}
          onClick={() => change("page", String(page - 1))}
        >
          <ArrowLeft size={16} />
        </IconButton>
        <span>
          第 {page} / {Math.max(1, Math.ceil((projects.data?.total || 0) / 12))}{" "}
          页
        </span>
        <IconButton
          label="下一页"
          disabled={!projects.data || page * 12 >= projects.data.total}
          onClick={() => change("page", String(page + 1))}
        >
          <ArrowRight size={16} />
        </IconButton>
      </div>
      <ArticleDetail
        id={selected}
        onClose={() => setSelected(null)}
        onSelect={open}
      />
      <ProjectHistory project={history} onClose={() => setHistory(null)} />
    </>
  );
}
