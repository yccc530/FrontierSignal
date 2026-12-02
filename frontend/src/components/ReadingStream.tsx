import { useState } from "react";
import {
  ArrowDown,
  ArrowUpRight,
  Bookmark,
  Check,
  CheckCheck,
  ChevronDown,
  RotateCcw,
} from "lucide-react";
import {
  articleTime,
  type ArticleList,
  type Category,
  type Topic,
} from "../lib/api";
import type { Selection } from "../lib/research";
import { useScrollLoad } from "../lib/articleStream";
import { readingLine, summaryText } from "../lib/chineseSummary";
import { sourceLabel, SourceMark, ReadIndicator } from "./common";
import { Pick } from "./ResearchTools";
import FeedbackButton from "./FeedbackButton";
import ModelFacts from "./ModelFacts";
import ContentFacts from "./ContentFacts";
import { Metrics } from "./Intelligence";

export function StreamHead({ featured = false }: { featured?: boolean }) {
  return (
    <div
      className={`${featured ? "featured-columns" : "stream-columns"} stream-head`}
      aria-hidden="true"
    >
      <span>标题与主题</span>
      <span>来源</span>
      <span>时间</span>
      <span>操作</span>
    </div>
  );
}

export function ArticleLine({
  article,
  topics,
  categories,
  selection,
  onOpen,
  onPatch,
  busy = false,
}: {
  article: ArticleList;
  topics: Topic[];
  categories?: Category[];
  selection?: Selection;
  onOpen: (article: ArticleList) => void;
  onPatch: (
    id: string,
    flags: { is_favorite?: boolean; is_read?: boolean },
  ) => Promise<unknown>;
  busy?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const kind =
    categories?.find((c) => c.id === article.category)?.label ||
    article.category;
  const labels = (article.technical_topics || [])
    .slice(0, 2)
    .map((id) => topics.find((t) => t.id === id)?.label || id);
  return (
    <article
      className={`article-row stream-row ${article.is_read ? "is-read" : ""}`}
      data-testid="article-row"
      data-article-id={article.id}
    >
      <div className="stream-columns">
        <div className="stream-main">
          {selection && (
            <Pick
              selection={selection}
              id={article.id}
              title={article.title_zh || article.title || article.id}
            />
          )}
          <div className="stream-copy">
            <button className="article-title" onClick={() => onOpen(article)}>
              {article.title_zh || article.title || "无标题内容"}
            </button>
            <p className="stream-preview">
              {readingLine(article.summary_zh || article.local_brief?.text) ||
                summaryText(null, article.status, article.analysis_error, article.local_brief)}
            </p>
            <div className="stream-attributes">
              <ReadIndicator read={article.is_read} />
              {kind && <span className="stream-kind">{kind}</span>}
              {labels
                .filter((t) => t !== kind)
                .map((t) => (
                  <span className="stream-tag" key={t}>
                    {t}
                  </span>
                ))}
            </div>
          </div>
        </div>
        <div className="stream-source">
          <SourceMark name={article.source.name} kind={article.source.kind} />
          <span>{sourceLabel(article.source.name)}</span>
        </div>
        <time className="stream-time">{articleTime(article)}</time>
        <div className="stream-actions">
          <FeedbackButton
            label={article.is_favorite ? "取消收藏" : "收藏"}
            active={article.is_favorite}
            disabled={busy}
            onClick={() =>
              onPatch(article.id, { is_favorite: !article.is_favorite })
            }
          >
            <Bookmark
              size={16}
              fill={article.is_favorite ? "currentColor" : "none"}
            />
          </FeedbackButton>
          <FeedbackButton
            label={article.is_read ? "标为未读" : "标为已读"}
            active={article.is_read}
            disabled={busy}
            onClick={() => onPatch(article.id, { is_read: !article.is_read })}
          >
            {article.is_read ? <CheckCheck size={16} /> : <Check size={16} />}
          </FeedbackButton>
          <button
            className="icon-button row-expand"
            type="button"
            aria-label={expanded ? "收起资料信息" : "展开资料信息"}
            title={expanded ? "收起资料信息" : "展开资料信息"}
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            <ChevronDown size={15} />
          </button>
        </div>
      </div>
      {expanded && (
        <div className="stream-details">
          <p>
            {summaryText(
              article.summary_zh,
              article.status,
              article.analysis_error,
              article.local_brief,
            )}
          </p>
          <Metrics article={article} />
          <ModelFacts article={article} />
          <ContentFacts article={article} />
          {article.score != null && (
            <small className="score-label">关注度 {article.score}</small>
          )}
          {article.original_url && (
            <a
              className="original-link"
              href={article.original_url}
              rel="noreferrer"
              target="_blank"
            >
              查看原文 <ArrowUpRight size={14} />
            </a>
          )}
        </div>
      )}
    </article>
  );
}

export function StreamEnd({
  count,
  total,
  more,
  loading,
  failed,
  paused,
  load,
}: {
  count: number;
  total: number;
  more: boolean;
  loading: boolean;
  failed: boolean;
  paused: boolean;
  load: () => void;
}) {
  const sentinel = useScrollLoad(more && !loading && !failed && !paused, load);
  return (
    <div className="stream-end" ref={sentinel}>
      <span role="status">
        {loading
          ? "正在载入更多资料…"
          : failed
            ? "下一批资料读取失败"
            : more
              ? `已载入 ${count} / ${total} 条`
              : `已到末尾 · ${count} 条资料`}
      </span>
      {(more || failed) && (
        <button
          className="text-button"
          disabled={loading || paused}
          onClick={load}
        >
          {failed ? <RotateCcw size={15} /> : <ArrowDown size={15} />}{" "}
          {failed ? "重试加载" : "加载更多"}
        </button>
      )}
    </div>
  );
}
