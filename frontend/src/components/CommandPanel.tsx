import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  ArrowDownToLine,
  Code2,
  FileText,
  History,
  Sparkles,
} from "lucide-react";
import { api, type ArticleListPage, type Project } from "../lib/api";
import { navigation } from "../lib/navigation";
import { useSettings, useStats } from "../lib/hooks";
import { ErrorNotice } from "./common";
export type RecentReading = { id: string; title: string };
type Option = {
  id: string;
  title: string;
  detail: string;
  icon: typeof FileText;
  run: () => void;
  disabled?: boolean;
};

export default function CommandPanel({
  recent,
  read,
  navigate,
  submit,
  pending,
  error,
  active,
}: {
  recent: RecentReading[];
  read: (id: string) => void;
  navigate: (path: string) => void;
  submit: (path: string) => void;
  pending: boolean;
  error: Error | null;
  active: boolean;
}) {
  const [input, setInput] = useState(""),
    [search, setSearch] = useState("");
  const [composing, setComposing] = useState(false),
    [selected, setSelected] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const client = useQueryClient(),
    settings = useSettings(),
    stats = useStats();
  useLayoutEffect(() => {
    if (active) field.current?.focus({ preventScroll: true });
  }, [active]);
  useEffect(() => {
    void client.cancelQueries({ queryKey: ["command-search"] });
    if (!active || composing) return;
    const timer = setTimeout(() => setSearch(input.trim()), 220);
    return () => clearTimeout(timer);
  }, [input, composing, active, client]);
  const results = useQuery({
    queryKey: ["command-search", search],
    queryFn: async ({ signal }) => {
      const q = encodeURIComponent(search);
      const [articles, projects] = await Promise.all([
        api<ArticleListPage>(`/articles?view=list&page_size=6&q=${q}`, {
          signal,
        }),
        api<{ items: Project[] }>(`/projects?pool=all&page_size=5&q=${q}`, {
          signal,
        }),
      ]);
      return { articles: articles.items, projects: projects.items, search };
    },
    enabled: active && !!search && !composing && input.trim() === search,
    placeholderData: keepPreviousData,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const [last, setLast] = useState(results.data);
  useEffect(() => {
    if (results.data) setLast(results.data);
  }, [results.data]);
  const data = results.data || last;
  const options: Option[] = [
    ...navigation
      .filter((item) => !input.trim() || item.label.includes(input.trim()))
      .map((item) => ({
        id: `nav-${item.to}`,
        title: item.label,
        detail: "导航",
        icon: item.icon,
        run: () => navigate(item.to),
      })),
    ...(!input.trim()
      ? recent.map((item) => ({
          id: `recent-${item.id}`,
          title: item.title,
          detail: "最近阅读",
          icon: History,
          run: () => read(item.id),
        }))
      : []),
    ...(input.trim() && data
      ? [
          ...data.articles.map((item) => ({
            id: `article-${item.id}`,
            title: item.title_zh || item.title || "无标题内容",
            detail: "资讯",
            icon: FileText,
            run: () => read(item.id),
          })),
          ...data.projects.map((item) => ({
            id: `project-${item.id}`,
            title: item.name,
            detail: "项目",
            icon: Code2,
            run: () => read(item.article_id),
          })),
        ]
      : []),
    ...[
      {
        id: "collect",
        title: "采集最新资讯",
        detail: "提交采集任务",
        icon: ArrowDownToLine,
        run: () => submit("/collect"),
        disabled: pending || !stats.data?.enabled_sources,
      },
      {
        id: "analyze",
        title: "分析待处理",
        detail: "提交分析任务",
        icon: Sparkles,
        run: () => submit("/analyze"),
        disabled: pending || !settings.data?.llm_configured,
      },
    ].filter((item) => !input.trim() || item.title.includes(input.trim())),
  ];
  const current = options.find((item) => item.id === selected) || options[0];
  const loading =
    active &&
    !!input.trim() &&
    (input.trim() !== search || results.isFetching || composing);
  return (
    <>
      <input
        ref={field}
        className="command-input"
        role="combobox"
        aria-label="搜索导航、资讯或项目"
        aria-controls="command-results"
        aria-expanded="true"
        aria-autocomplete="list"
        aria-activedescendant={current ? `command-${current.id}` : undefined}
        value={input}
        maxLength={200}
        onChange={(event) => {
          setInput(event.target.value);
          setSelected("");
        }}
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={() => setComposing(false)}
        data-composing={composing || undefined}
        onKeyDown={(event) => {
          if (
            composing ||
            event.nativeEvent.isComposing ||
            event.keyCode === 229
          )
            return;
          if (
            ["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key) &&
            options.length
          ) {
            event.preventDefault();
            const index = options.indexOf(current);
            const next =
              event.key === "Home"
                ? 0
                : event.key === "End"
                  ? options.length - 1
                  : (index +
                      (event.key === "ArrowDown" ? 1 : -1) +
                      options.length) %
                    options.length;
            setSelected(options[next].id);
            document
              .getElementById(`command-${options[next].id}`)
              ?.scrollIntoView?.({ block: "nearest" });
          } else if (event.key === "Enter") {
            event.preventDefault();
            if (current && !current.disabled && active) current.run();
          }
        }}
      />
      <div className="command-status" role="status">
        {pending
          ? "正在提交任务"
          : loading
            ? "正在查询"
            : input.trim()
              ? data?.search === search && !results.isError
                ? "资讯与项目的有界搜索结果"
                : "保留上次查询结果"
              : "导航与最近阅读"}
      </div>
      <ErrorNotice error={results.error || error} />
      {results.isError && (
        <button
          className="secondary-button"
          disabled={loading}
          onClick={() => results.refetch()}
        >
          重试搜索
        </button>
      )}
      <div
        id="command-results"
        className="command-results"
        role="listbox"
        aria-label="匹配结果"
        aria-busy={loading}
      >
        {options.map((item) => (
          <button
            type="button"
            role="option"
            tabIndex={-1}
            aria-selected={current?.id === item.id}
            aria-disabled={item.disabled || undefined}
            id={`command-${item.id}`}
            key={item.id}
            className="command-option"
            onMouseDown={(event) => event.preventDefault()}
            onPointerMove={() => setSelected(item.id)}
            onClick={() => {
              if (!item.disabled && active) item.run();
            }}
          >
            <item.icon size={17} />
            <span>
              {item.title}
              <small>{item.detail}</small>
            </span>
          </button>
        ))}
        {!options.length && !loading && !results.isError && (
          <p className="muted">没有匹配结果</p>
        )}
      </div>
    </>
  );
}
