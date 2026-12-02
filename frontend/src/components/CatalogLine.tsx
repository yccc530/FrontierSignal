import {
  ArrowUpRight,
  Bookmark,
  BookOpen,
  Download,
  GitFork,
  Star,
  TrendingUp,
} from "lucide-react";
import { dateTime, type Topic } from "../lib/api";
import { briefLabels } from "../lib/chineseSummary";
import {
  sectionNames,
  type CatalogRow,
  type CatalogSort,
} from "../lib/catalog";
import { ReadIndicator, SourceMark, sourceLabel } from "./common";
import FeedbackButton from "./FeedbackButton";

function metric(row: CatalogRow, sort: CatalogSort) {
  if (row.repository) {
    if (sort === "heat")
      return {
        icon: TrendingUp,
        value: row.daily_stars,
        label: "GitHub 昨日获星 (UTC)",
        detail:
          row.daily_stars == null
            ? "未知"
            : `观测 ${dateTime(row.daily_observed_at)}`,
      };
    if (sort === "growth24")
      return {
        icon: TrendingUp,
        value: row.growth,
        label: "约 24h Stars 净增",
        detail:
          row.baseline_at && row.growth_at
            ? `${dateTime(row.baseline_at)} 至 ${dateTime(row.growth_at)}`
            : "缺少可比较的快照",
      };
    if (sort === "forks")
      return {
        icon: GitFork,
        value: row.forks,
        label: "Forks",
        detail: dateTime(row.observed_at),
      };
    return {
      icon: Star,
      value: row.stars,
      label: "累计 Stars",
      detail: dateTime(row.observed_at),
    };
  }
  if (row.section === "papers")
    return { icon: BookOpen, value: row.citations, label: "被引次数" };
  if (row.section === "models" || row.section === "datasets")
    return { icon: Download, value: row.downloads, label: "下载量" };
  if (row.section === "discussions")
    return { icon: TrendingUp, value: row.points, label: "HN points" };
  return null;
}

export default function CatalogLine({
  row,
  sort,
  topics,
  open,
  bookmark,
  busy,
}: {
  row: CatalogRow;
  sort: CatalogSort;
  topics: Topic[];
  open: () => void;
  bookmark: () => Promise<unknown>;
  busy: boolean;
}) {
  const title = row.repository || row.title_zh || row.title || "无标题资料",
    fact = metric(row, sort);
  const labels = (row.topics || []).map(
    (id) => topics.find((t) => t.id === id)?.label || id,
  );
  const date =
    sort === "added"
      ? row.added
      : sort === "created"
        ? row.created_at
        : row.activity;
  const dateLabel =
    sort === "added"
      ? "首次收录"
      : sort === "created"
        ? "仓库创建"
        : row.repository
          ? row.pushed_at
            ? "代码更新"
            : row.created_at
              ? "仓库创建"
              : "首次收录"
          : row.published_at
            ? "来源时间"
            : row.source_updated_at
              ? "来源更新"
              : "首次收录";
  const number = fact?.value;
  return (
    <article
      className={`catalog-row catalog-grid ${row.is_read ? "is-read" : ""}`}
      data-testid="catalog-row"
      data-article-id={row.id}
    >
      <div className="catalog-material">
        <div className="catalog-headline">
          <ReadIndicator read={row.is_read} />
          <button className="catalog-title" onClick={open}>
            {title}
          </button>
        </div>
        <div className="catalog-meta">
          <span className={`catalog-kind kind-${row.section}`}>
            {sectionNames[row.section]}
          </span>
          {row.language && <span>{row.language}</span>}
          {labels.slice(0, row.language ? 1 : 2).map((t) => (
            <span key={t}>{t}</span>
          ))}
          {row.archived && <span>已归档</span>}
          {(row.excerpt || (row.repository && row.title_zh)) && (
            <span className="catalog-excerpt">
              {row.brief_kind &&
                row.brief_kind !== "unavailable" &&
                `${briefLabels[row.brief_kind]} · `}
              {row.excerpt || row.title_zh}
            </span>
          )}
        </div>
      </div>
      <div className="catalog-source">
        <SourceMark kind={row.source_kind} name={row.source_name} />
        <span>{row.repository ? "GitHub" : sourceLabel(row.source_name)}</span>
      </div>
      <span
        className="catalog-metric"
        title={
          fact
            ? `${fact.label}${fact.detail ? ` · ${fact.detail}` : ""}`
            : undefined
        }
      >
        {fact && <fact.icon size={14} />}
        <span
          aria-label={
            fact
              ? `${fact.label} ${number == null ? "未知" : number}`
              : undefined
          }
        >
          {number == null
            ? fact
              ? "未知"
              : "—"
            : `${sort === "growth24" && number > 0 ? "+" : ""}${number.toLocaleString("zh-CN")}`}
        </span>
      </span>
      <time
        className="catalog-time"
        dateTime={date || undefined}
        title={`${dateLabel} ${dateTime(date)}`}
      >
        <span>{date ? dateTime(date).split(" ")[0] : "未知"}</span>
        <small>{dateLabel}</small>
      </time>
      <div className="catalog-actions">
        <FeedbackButton
          active={row.is_favorite}
          label={row.is_favorite ? "取消收藏" : "收藏"}
          disabled={busy}
          onClick={bookmark}
        >
          <Bookmark
            size={15}
            fill={row.is_favorite ? "currentColor" : "none"}
          />
        </FeedbackButton>
        {row.url && (
          <a
            className="icon-button"
            href={row.url}
            aria-label={`打开来源 ${title}`}
            title="打开来源"
            target="_blank"
            rel="noreferrer"
          >
            <ArrowUpRight size={15} />
          </a>
        )}
      </div>
    </article>
  );
}
