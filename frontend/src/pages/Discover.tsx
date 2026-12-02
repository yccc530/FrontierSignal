import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  ArrowRight,
  Box,
  ChevronDown,
  FileText,
  Megaphone,
  MessageSquare,
  Radar,
  RefreshCw,
  Save,
  Search,
  Inbox,
  SlidersHorizontal,
  Sparkles,
  Wrench,
  Workflow,
} from "lucide-react";
import {
  api,
  dateTime,
  type Dashboard,
  type Project,
  type Topic,
} from "../lib/api";
import { selectFeatured } from "../lib/featured";
import { useAction, useSources } from "../lib/hooks";
import { useArticlePatch, useFlaggedQuery } from "../lib/articleFlags";
import { useResultMotion } from "../lib/contentMotion";
import { Empty, ErrorNotice } from "../components/common";
import ArticleDetail from "../components/ArticleDetail";
import LatestStream from "../components/LatestStream";
import FeaturedReadingRow from "../components/FeaturedReadingRow";
import { StreamHead } from "../components/ReadingStream";
import TopicNavigation from "../components/TopicNavigation";
import SectionTabs, {
  sectionTabId,
  type SectionTab,
} from "../components/SectionTabs";
import { ProjectHistory, ProjectItem } from "../components/Intelligence";

const sectionLabels: Record<string, string> = {
  models: "模型",
  tools: "工具",
  workflows: "工作流",
  hot: "讨论",
  papers: "论文",
  official: "官方",
  discoveries: "发现",
};

const sectionIcons = {
  models: Box,
  tools: Wrench,
  workflows: Workflow,
  hot: MessageSquare,
  papers: FileText,
  official: Megaphone,
  discoveries: Sparkles,
};

function Interests({
  topics,
  initial,
}: {
  topics: Topic[];
  initial: string[];
}) {
  const [selected, setSelected] = useState(initial);
  const initialKey = initial.join(",");
  useEffect(
    () => setSelected(initialKey.split(",").filter(Boolean)),
    [initialKey],
  );
  const save = useAction("PATCH");
  return (
    <details className="interest-panel">
      <summary>
        <SlidersHorizontal size={17} /> <span>研究偏好</span>
        <span className="interest-count">已选 {selected.length} 项</span>
        <span className="interest-preview">
          {topics
            .filter((topic) => selected.includes(topic.id))
            .map((topic) => topic.label)
            .join(" · ")}
        </span>
        <ChevronDown
          size={16}
          className="interest-chevron"
          aria-hidden="true"
        />
      </summary>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate({ path: "/preferences", body: { topics: selected } });
        }}
      >
        <div className="interest-groups">
          {Array.from(
            new Set(topics.map((topic) => topic.group || "技术方向")),
          ).map((group) => (
            <fieldset key={group}>
              <legend>{group}</legend>
              <div className="interest-options">
                {topics
                  .filter((topic) => (topic.group || "技术方向") === group)
                  .map((topic) => (
                    <label key={topic.id}>
                      <input
                        type="checkbox"
                        checked={selected.includes(topic.id)}
                        onChange={(event) =>
                          setSelected(
                            event.target.checked
                              ? [...selected, topic.id]
                              : selected.filter((id) => id !== topic.id),
                          )
                        }
                      />
                      {topic.label}
                      {topic.discovery_ready === false && (
                        <small>待专项接入</small>
                      )}
                    </label>
                  ))}
              </div>
            </fieldset>
          ))}
        </div>
        <div className="form-actions">
          <button
            type="button"
            className="secondary-button"
            onClick={() => setSelected(topics.map((topic) => topic.id))}
          >
            全选方向
          </button>
          <button
            className="secondary-button"
            disabled={save.isPending || !selected.length}
          >
            <Save size={14} /> 保存偏好
          </button>
          {save.isSuccess && (
            <span role="status" className="inline-notice">
              偏好已保存
            </span>
          )}
        </div>
        <ErrorNotice error={save.error} />
      </form>
    </details>
  );
}

export default function Discover() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const [term, setTerm] = useState("");
  const [sequence, setSequence] = useState<string[]>([]);
  const topic = params.get("topic") || "";
  const [selected, setSelected] = useState<string | null>(null);
  const [history, setHistory] = useState<Project | null>(null);
  const [exposureError, setExposureError] = useState<Error | null>(null);
  const recorded = useRef(new Set<string>());
  const collect = useAction();
  const patch = useArticlePatch();
  const sources = useSources();
  const dashboard = useFlaggedQuery({
    queryKey: ["recommendations", topic, "list"],
    queryFn: ({ signal }) =>
      api<Dashboard>(
        `/recommendations?view=list${topic ? `&topic=${encodeURIComponent(topic)}` : ""}`,
        { signal },
      ),
    refetchOnWindowFocus: false,
  });
  const data = dashboard.data;
  const motion = useResultMotion(
    params.toString(),
    !!data && !dashboard.isPlaceholderData,
    dashboard.isError,
  );
  const activeTopic = data?.topics.find((item) => item.id === topic);
  const requestedTab = params.get("tab") || "featured";
  const visibleSections =
    data?.sections.filter(
      (section) => data.policy?.section_limits[section.id] !== 0,
    ) ?? [];
  const featured = data ? selectFeatured(data) : [];
  const tabItems: SectionTab[] = data
    ? [
        {
          id: "featured",
          label: "精选",
          count: featured.length,
          icon: Sparkles,
        },
        {
          id: "projects",
          label: "项目",
          count: data.projects.length + data.emerging_projects.length,
          icon: Radar,
        },
        ...visibleSections.map((section) => ({
          id: section.id,
          label: sectionLabels[section.id] || section.title,
          count: section.items.length,
          icon:
            sectionIcons[section.id as keyof typeof sectionIcons] || Sparkles,
        })),
      ]
    : [];
  const activeTab = tabItems.some((item) => item.id === requestedTab)
    ? requestedTab
    : "featured";
  const selectedSection = visibleSections.find(
    (section) => section.id === activeTab,
  );
  const changeTab = (id: string) => {
    const next = new URLSearchParams(params);
    next.set("view", "curated");
    if (id === "featured") next.delete("tab");
    else next.set("tab", id);
    motion.prepare(next.toString(), "tab");
    setParams(next);
  };
  useEffect(() => {
    if (!data || typeof IntersectionObserver === "undefined") return;
    const candidates = new Map(
      data.sections
        .flatMap((section) => section.items)
        .map((item) => [item.article.id, item.exposure]),
    );
    const observer = new IntersectionObserver(
      (entries) => {
        const items: { article_id: string; revision_hash: string }[] = [];
        for (const entry of entries) {
          const id = (entry.target as HTMLElement).dataset.articleId;
          const exposure = id ? candidates.get(id) : undefined;
          if (
            !entry.isIntersecting ||
            entry.intersectionRatio < 0.5 ||
            !id ||
            !exposure
          )
            continue;
          const key = `${id}:${exposure.revision_hash}`;
          if (recorded.current.has(key)) continue;
          recorded.current.add(key);
          items.push({ article_id: id, revision_hash: exposure.revision_hash });
        }
        if (items.length)
          void api("/recommendations/seen", {
            method: "POST",
            body: JSON.stringify({ items }),
          })
            .then(() => setExposureError(null))
            .catch((error: Error) => {
              items.forEach((item) =>
                recorded.current.delete(
                  `${item.article_id}:${item.revision_hash}`,
                ),
              );
              setExposureError(error);
            });
      },
      { threshold: 0.5 },
    );
    document
      .getElementById("recommendation-panel")
      ?.querySelectorAll('[data-testid="recommendation-item"]')
      .forEach((element) => observer.observe(element));
    return () => observer.disconnect();
  }, [data, activeTab]);
  const open = (id: string) => {
    const ids =
      activeTab === "featured"
        ? featured.map((entry) =>
            entry.kind === "project"
              ? entry.project.article_id
              : entry.item.article.id,
          )
        : activeTab === "projects"
          ? [...(data?.projects || []), ...(data?.emerging_projects || [])].map(
              (p) => p.article_id,
            )
          : selectedSection?.items.map((r) => r.article.id) || [];
    setSequence([...new Set(ids)]);
    select(id);
  };
  const select = (id: string) => {
    setSelected(id);
    patch.mutate({ path: `/articles/${id}`, body: { is_read: true } });
  };
  return (
    <>
      <section className="page-heading discovery-heading">
        <div className="discovery-search-block">
          <h1>技术推荐</h1>
          <form
            className="search-field discovery-search"
            role="search"
            onSubmit={(e) => {
              e.preventDefault();
              const next = new URLSearchParams();
              if (term.trim()) next.set("q", term.trim());
              if (topic) next.set("topic", topic);
              navigate({ pathname: "/feed", search: next.toString() });
            }}
          >
            <Search size={19} />
            <input
              aria-label="搜索资讯库"
              placeholder={
                activeTopic
                  ? `在${activeTopic.label}中搜索`
                  : "搜索论文、模型、开源项目…"
              }
              maxLength={200}
              value={term}
              onChange={(e) => setTerm(e.target.value)}
            />
            <button
              type="submit"
              className="icon-button"
              aria-label="搜索资讯库内容"
              title="搜索"
            >
              <ArrowRight size={17} />
            </button>
          </form>
        </div>
        <div className="heading-actions">
          <Link className="text-link" to="/">
            全部动态 <ArrowRight size={15} />
          </Link>
          <Link className="text-link" to="/?panel=inbox">
            <Inbox size={16} />
            研究收件箱
          </Link>
          <Link
            className="text-link"
            to={topic ? `/feed?topic=${encodeURIComponent(topic)}` : "/feed"}
          >
            {topic ? "该方向资讯" : "最新资讯"} <ArrowRight size={15} />
          </Link>
          <button
            className="primary-button"
            disabled={
              collect.isPending ||
              !sources.data?.some((source) => source.enabled)
            }
            onClick={() => collect.mutate({ path: "/collect" })}
          >
            <RefreshCw size={15} /> 更新情报
          </button>
        </div>
      </section>
      <ErrorNotice error={dashboard.error || collect.error || patch.error} />
      {collect.isSuccess && (
        <div className="notice" role="status">
          采集已提交。<Link to="/tasks">查看任务</Link>
        </div>
      )}
      {dashboard.isPending && <Empty title="正在读取技术推荐" busy />}
      {data && (
        <>
          <div className="discovery-toolbar">
            <TopicNavigation
              topics={data.topics}
              onNavigate={(next) => motion.prepare(next, "list")}
            />
            <span>更新于 {dateTime(data.generated_at)}</span>
          </div>
          <SectionTabs
            label="推荐栏目"
            panelId="recommendation-panel"
            items={tabItems}
            value={activeTab}
            onChange={changeTab}
          />
          <ErrorNotice error={exposureError} />
          <div
            ref={motion.ref}
            id="recommendation-panel"
            aria-busy={dashboard.isFetching}
            role="tabpanel"
            aria-labelledby={sectionTabId("recommendation-panel", activeTab)}
            tabIndex={0}
          >
            {activeTab === "featured" && (
              <section
                className="recommend-section featured-section"
                aria-labelledby="featured-heading"
              >
                <div className="recommend-heading">
                  <div>
                    <h2 id="featured-heading">
                      <Sparkles size={18} />
                      {activeTopic
                        ? `${activeTopic.label} · 精选推荐`
                        : "精选推荐"}
                    </h2>
                  </div>
                  <span className="section-count">{featured.length} 条</span>
                </div>
                {featured.length ? (
                  <div className="featured-list">
                    <StreamHead featured />
                    {featured.map((entry) => (
                      <FeaturedReadingRow
                        key={
                          entry.kind === "project"
                            ? entry.project.article_id
                            : entry.item.article.id
                        }
                        entry={entry}
                        topics={data.topics}
                        onOpen={open}
                      />
                    ))}
                  </div>
                ) : (
                  <Empty
                    title="当前主题暂无推荐内容"
                    detail="当前主题暂无符合条件的内容。"
                  />
                )}
              </section>
            )}
            {activeTab === "projects" &&
              [
                {
                  id: "rising",
                  title: "短期增长异动",
                  window: "近期获星速度、相对增幅与加速",
                  items: data.projects,
                  empty: "暂未观测到明显增长",
                },
                {
                  id: "new",
                  title: "新项目观察",
                  window: "近 30 天创建 · 与增长异动分开观察",
                  items: data.emerging_projects,
                  empty: "暂未发现近 30 天新项目",
                },
              ].map((section) => (
                <section
                  className="recommend-section"
                  key={section.id}
                  aria-labelledby={`projects-${section.id}`}
                  data-testid={`projects-${section.id}`}
                >
                  <div className="recommend-heading">
                    <div>
                      <h2 id={`projects-${section.id}`}>
                        <Radar size={18} />
                        {activeTopic
                          ? `${activeTopic.label} · ${section.title}`
                          : section.title}
                      </h2>
                      <span>{section.window}</span>
                    </div>
                    <Link
                      to={`/projects?pool=${section.id}${topic ? `&topic=${encodeURIComponent(topic)}` : ""}`}
                    >
                      查看项目 <ArrowRight size={14} />
                    </Link>
                  </div>
                  {section.items.length ? (
                    <div className="project-grid">
                      {section.items.map((project) => (
                        <ProjectItem
                          key={project.id}
                          project={project}
                          topics={data.topics}
                          onOpen={open}
                          onHistory={setHistory}
                        />
                      ))}
                    </div>
                  ) : (
                    <Empty title={section.empty} />
                  )}
                </section>
              ))}
            {selectedSection && (
              <section
                className="recommend-section"
                aria-labelledby={`section-${selectedSection.id}`}
              >
                <div className="recommend-heading">
                  <div>
                    <h2 id={`section-${selectedSection.id}`}>
                      {activeTopic
                        ? `${activeTopic.label} · ${selectedSection.title}`
                        : selectedSection.title}
                    </h2>
                    <span>{selectedSection.window}</span>
                  </div>
                  {selectedSection.id === "models" ? (
                    <Link
                      to={`/feed?content_type=models${topic ? `&topic=${encodeURIComponent(topic)}` : ""}`}
                    >
                      全部模型资讯 <ArrowRight size={14} />
                    </Link>
                  ) : (
                    <span className="section-count">
                      {selectedSection.items.length}
                    </span>
                  )}
                </div>
                {selectedSection.items.length ? (
                  <div className="featured-list">
                    <StreamHead featured />
                    {selectedSection.items.map((item) => (
                      <FeaturedReadingRow
                        key={item.article.id}
                        entry={{
                          kind: "article",
                          item,
                          section: selectedSection,
                        }}
                        topics={data.topics}
                        onOpen={open}
                      />
                    ))}
                  </div>
                ) : (
                  <Empty title="当前主题暂无符合条件的内容" />
                )}
              </section>
            )}
          </div>
          {activeTab === "featured" && (
            <LatestStream
              key={topic}
              topic={topic}
              topics={data.topics}
              featuredIds={featured.map((entry) =>
                entry.kind === "project"
                  ? entry.project.article_id
                  : entry.item.article.id,
              )}
            />
          )}
          <Interests topics={data.topics} initial={data.interests} />
          {(data.coverage.project_candidates_truncated ||
            data.coverage.article_candidates_truncated) && (
            <p className="notice">
              推荐栏目共享最多 {data.coverage.candidate_limit}{" "}
              条候选预算，项目候选单独设限；更多内容可在资讯库检索。
            </p>
          )}
        </>
      )}
      <ArticleDetail
        id={selected}
        sequence={sequence}
        onClose={() => setSelected(null)}
        onSelect={select}
      />
      <ProjectHistory project={history} onClose={() => setHistory(null)} />
    </>
  );
}
