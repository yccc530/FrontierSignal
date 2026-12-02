import { useState } from "react";
import { ArrowUpRight, ChevronDown, Star } from "lucide-react";
import { articleTime, dateTime, type Topic } from "../lib/api";
import { type FeaturedItem } from "../lib/featured";
import { summaryText } from "../lib/chineseSummary";
import { ReadIndicator, SourceMark, sourceLabel } from "./common";
import { Metrics } from "./Intelligence";
import ModelFacts from "./ModelFacts";
import ContentFacts from "./ContentFacts";

export default function FeaturedReadingRow({
  entry,
  topics,
  onOpen,
}: {
  entry: FeaturedItem;
  topics: Topic[];
  onOpen: (id: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const article = entry.kind === "article" ? entry.item.article : null;
  const project = entry.kind === "project" ? entry.project : null;
  const source = article?.source || { kind: "github", name: "GitHub" };
  const id = article?.id || project!.article_id;
  const title =
    article?.title_zh || article?.title || project?.name || "无标题资料";
  const reason =
    entry.kind === "article" ? entry.item.reasons : entry.project.reasons;
  const type =
    entry.kind === "article"
      ? entry.section.title
      : entry.project.momentum.is_rising
        ? "增长异动"
        : "新项目观察";
  const topicId = article?.technical_topics?.[0] || project?.topics?.[0];
  const subject = topics.find((t) => t.id === topicId)?.label;
  const url = article?.original_url || project?.url;
  const signal = project?.momentum.signal;
  const read = article?.is_read ?? project!.is_read;
  return (
    <article
      className={`featured-item featured-reading-row ${read ? "is-read" : ""}`}
      data-testid={project ? "project-item" : "recommendation-item"}
      data-article-id={id}
      data-momentum={project?.momentum.status}
    >
      <div className="featured-columns">
        <div className="stream-copy">
          <button className="featured-title" onClick={() => onOpen(id)}>
            {title}
          </button>
          <div className="stream-attributes">
            <ReadIndicator read={read} />
            <span className="stream-kind">{type}</span>
            {subject && <span className="stream-tag">{subject}</span>}
            {entry.kind === "article" &&
              entry.item.exposure?.status === "updated" && (
                <span className="stream-tag">内容已更新</span>
              )}
          </div>
          <p className="stream-preview">
            {summaryText(
              article?.summary_zh || project?.summary_zh || null,
              article?.status || project?.analysis_status || "pending",
              article?.analysis_error || project?.analysis_error || null,
              article?.local_brief || project?.local_brief,
            )}
          </p>
        </div>
        <div className="stream-source">
          <SourceMark kind={source.kind} name={source.name} />
          <span>{sourceLabel(source.name)}</span>
        </div>
        <time className="stream-time">
          {article
            ? articleTime(article)
            : `观测 ${dateTime(project!.observed_at)}`}
        </time>
        <div className="featured-links">
          {url && (
            <a
              className="icon-button"
              title="打开原始来源"
              aria-label={`打开来源 ${title}`}
              href={url}
              rel="noreferrer"
              target="_blank"
            >
              <ArrowUpRight size={16} />
            </a>
          )}
          <button
            className="icon-button row-expand"
            title="推荐依据"
            aria-label={`推荐依据 ${title}`}
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            <ChevronDown size={16} />
          </button>
        </div>
      </div>
      <div className="stream-details" hidden={!expanded}>
        <strong>
          推荐依据
          {entry.kind === "article" && entry.item.related_count > 0
            ? ` · 关联 ${entry.item.related_count} 条报道`
            : ""}
        </strong>
        {reason.map((r) => (
          <p key={r}>{r}</p>
        ))}
        {article && expanded && (
          <>
            <Metrics article={article} />
            <ModelFacts article={article} />
            <ContentFacts article={article} />
            {article.source.kind === "arxiv" && (
              <p>
                {article.author ||
                  article.metrics.authors?.join("、") ||
                  "作者未提供"}
              </p>
            )}
          </>
        )}
        {project && (
          <p>
            <Star size={14} /> 累计 Stars {project.stars.toLocaleString()} ·{" "}
            {signal
              ? `${signal.label} ${signal.value > 0 ? "+" : ""}${signal.value.toLocaleString()}`
              : "短期增长待观测"}
          </p>
        )}
        {entry.kind === "article" && entry.item.exposure?.recent && (
          <small>近期已展示 · 内容未变</small>
        )}
      </div>
    </article>
  );
}
