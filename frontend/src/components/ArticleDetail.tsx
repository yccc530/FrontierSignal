import {
  useContext,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Bookmark,
  Check,
  CheckCheck,
  Copy,
  RefreshCw,
} from "lucide-react";
import {
  api,
  ApiError,
  articleTime,
  dateTime,
  type ArticleDetail as Detail,
  type ArticleState,
} from "../lib/api";
import { useArticlePatch, useFlaggedQuery } from "../lib/articleFlags";
import { OverlayContext } from "../lib/overlayContext";
import { readLocal, useVisible, writeLocal } from "../lib/interaction";
import { useLocalMotion, useResultMotion } from "../lib/contentMotion";
import FeedbackButton from "./FeedbackButton";
import ModelFacts from "./ModelFacts";
import ContentFacts from "./ContentFacts";
import { ReaderNotes } from "./ResearchLibrary";
import { OriginalText } from "./ResearchClips";
import { displayError, validationDiagnostic } from "../lib/messages";
import { briefLabels, summaryText } from "../lib/chineseSummary";
import { useAction, useCategories, useSettings } from "../lib/hooks";
import { Metrics } from "./Intelligence";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import {
  Empty,
  ErrorNotice,
  IconButton,
  SourceMark,
  Status,
  trustNames,
  sourceLabel,
} from "./common";
const relationNames: Record<string, string> = {
  same_url: "相同原文链接",
  same_content: "相同内容",
  title_similarity: "标题相近",
  simhash: "正文相近",
  embedding: "语义相近",
  model_reference: "明确模型引用",
  paper_reference: "明确论文引用",
  resource_reference: "代码或数据集引用",
};
export default function ArticleDetail({
  id,
  onClose,
  onSelect,
  sequence,
}: {
  id: string | null;
  onClose: () => void;
  onSelect: (id: string) => void;
  sequence?: string[];
}) {
  const host = useContext(OverlayContext);
  const owner = useId();
  const callbacks = useRef({ onClose, onSelect });
  callbacks.current = { onClose, onSelect };
  const lastId = useRef(id);
  if (id) lastId.current = id;
  useEffect(() => {
    if (!host) return;
    if (id)
      host.read(id, {
        owner,
        sequence,
        select: (next) => callbacks.current.onSelect(next),
        close: () => callbacks.current.onClose(),
      });
    else host.close(owner);
  }, [host, id, owner, sequence]);
  useEffect(() => () => host?.close(owner), [host, owner]);
  if (host) return null;
  return (
    <Dialog
      open={!!id}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent variant="reader" inert={!id}>
        {lastId.current && (
          <ReaderContent
            id={lastId.current}
            active={!!id}
            sequence={sequence}
            onSelect={onSelect}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

type ReadingProps = {
  id: string;
  onSelect: (id: string) => void;
  active?: boolean;
  sequence?: string[];
  onRead?: (id: string, title: string) => void;
  onMissing?: (id: string) => void;
};

export function ReaderContent({
  id,
  active = true,
  onSelect,
  ...props
}: ReadingProps) {
  const [readyId, setReadyId] = useState<string | null>(null);
  const motion = useResultMotion(id, active && readyId === id, !active);
  const ready = useCallback(() => setReadyId(id), [id]);
  return (
    <div ref={motion.ref} className="reader-content">
      <ArticleReading
        key={id}
        {...props}
        id={id}
        active={active}
        onReady={ready}
        onSelect={(next) => {
          if (next === id) return;
          setReadyId(null);
          motion.prepare(next, "reading");
          onSelect(next);
        }}
      />
    </div>
  );
}

export function ArticleReading({
  id,
  onSelect,
  active = true,
  onRead,
  onMissing,
  onReady,
  sequence,
}: ReadingProps & { onReady?: () => void }) {
  const client = useQueryClient();
  const visible = useVisible();
  const title = useRef<HTMLHeadingElement>(null);
  const summary = useRef<HTMLParagraphElement>(null);
  const updated = useRef({ title: false, summary: false });
  const refresh = useRef(0);
  const motion = useLocalMotion();
  const [snapshot, setSnapshot] = useState<Detail | null>(null);
  const [original, setOriginal] = useState(
    () => readLocal("frontiersignal.readerOriginal") === true,
  );
  const [showRaw, setShowRaw] = useState(false);
  const [copied, setCopied] = useState(false),
    [copying, setCopying] = useState(false);
  const [copyError, setCopyError] = useState<Error | null>(null);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(timer);
  }, [copied]);
  useLayoutEffect(() => {
    if (!snapshot || !active) return;
    onReady?.();
    if (updated.current.title) motion.play(title.current, "update");
    if (updated.current.summary) motion.play(summary.current, "update");
    updated.current = { title: false, summary: false };
  }, [snapshot, active, onReady, motion.play]);
  useLayoutEffect(() => {
    if (!active) motion.cancel();
    return () => {
      refresh.current++;
      motion.cancel();
    };
  }, [active, motion.cancel]);
  const query = useFlaggedQuery({
    queryKey: ["article", id],
    queryFn: ({ signal }) => api<Detail>(`/articles/${id}`, { signal }),
    enabled: active,
    gcTime: 0,
    staleTime: Infinity,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  useEffect(() => {
    if (!snapshot && query.data && !query.isFetching) setSnapshot(query.data);
  }, [snapshot, query.data, query.isFetching]);
  useEffect(() => {
    if (query.error instanceof ApiError && query.error.status === 404)
      onMissing?.(id);
  }, [query.error, id, onMissing]);
  useLayoutEffect(() => {
    if (active) title.current?.focus({ preventScroll: true });
  }, [id, active]);
  useEffect(() => {
    if (snapshot)
      onRead?.(id, snapshot.title_zh || snapshot.title || "无标题内容");
  }, [id, snapshot, onRead]);
  useEffect(() => {
    if (!active)
      for (const key of ["article", "article-state", "raw"])
        void client.cancelQueries({ queryKey: [key, id], exact: true });
  }, [active, id, client]);
  const state = useFlaggedQuery({
    queryKey: ["article-state", id],
    queryFn: ({ signal }) =>
      api<ArticleState>(`/articles/${id}/state`, { signal }),
    enabled: active && !!snapshot,
    gcTime: 0,
    refetchInterval: (query) =>
      !visible || !active
        ? false
        : query.state.data?.status === "processing"
          ? 5000
          : 30000,
    refetchOnWindowFocus: "always",
  });
  const raw = useQuery({
    queryKey: ["raw", id],
    queryFn: ({ signal }) => api<unknown[]>(`/articles/${id}/raw`, { signal }),
    enabled: active && showRaw,
  });
  const categories = useCategories();
  const settings = useSettings();
  const patch = useArticlePatch();
  const retry = useAction();
  const article = snapshot && {
    ...snapshot,
    is_read: state.data?.is_read ?? query.data?.is_read ?? snapshot.is_read,
    is_favorite:
      state.data?.is_favorite ??
      query.data?.is_favorite ??
      snapshot.is_favorite,
    summary_processing:
      state.data?.summary_processing ?? snapshot.summary_processing,
  };
  const hasUpdate =
    !!snapshot?.reading_revision &&
    !!state.data?.reading_revision &&
    snapshot.reading_revision !== state.data.reading_revision;
  const analysisError =
    state.data?.id === id ? state.data.analysis_error : article?.analysis_error;
  const loadLatest = async () => {
    const request = ++refresh.current;
    motion.cancel();
    await client.cancelQueries({ queryKey: ["article-state", id] });
    if (request !== refresh.current) return;
    const result = await query.refetch();
    if (!result.data || result.error || request !== refresh.current) return;
    updated.current = {
      title:
        (snapshot?.title_zh || snapshot?.title) !==
        (result.data.title_zh || result.data.title),
      summary:
        (snapshot?.summary_zh || snapshot?.local_brief?.text) !==
        (result.data.summary_zh || result.data.local_brief?.text),
    };
    setSnapshot(result.data);
    await Promise.all([
      state.refetch(),
      client.invalidateQueries({ queryKey: ["raw", id] }),
    ]);
  };
  const position = sequence?.indexOf(id) ?? -1;
  const originalText = article && (
    <OriginalText
      direct={original}
      id={article.id}
      revision={article.reading_revision}
      title={article.title}
      body={article.body}
      author={article.author}
    />
  );
  return (
    <>
      <DialogHeader>
        <DialogTitle ref={title} tabIndex={-1} className="detail-title">
          {article?.title_zh || article?.title || "资讯详情"}
        </DialogTitle>
        <DialogDescription>
          {article ? sourceLabel(article.source.name) : "正在读取内容"}
        </DialogDescription>
      </DialogHeader>
      <div className="reader-bar">
        <div className="stream-scopes" role="group" aria-label="阅读视图">
          {[false, true].map((mode) => (
            <button
              key={String(mode)}
              aria-pressed={original === mode}
              onClick={() => {
                setOriginal(mode);
                setShowRaw(false);
                writeLocal("frontiersignal.readerOriginal", mode);
              }}
            >
              {mode ? "原文" : "概览"}
            </button>
          ))}
        </div>
        {sequence && position >= 0 && (
          <nav className="reader-sequence" aria-label="列表连续阅读">
            <button
              className="text-button"
              disabled={position === 0}
              onClick={() => onSelect(sequence[position - 1])}
            >
              <ChevronLeft size={16} />
              上一篇
            </button>
            <span>
              {position + 1} / {sequence.length}
            </span>
            <button
              className="text-button"
              disabled={position === sequence.length - 1}
              onClick={() => onSelect(sequence[position + 1])}
            >
              下一篇
              <ChevronRight size={16} />
            </button>
          </nav>
        )}
      </div>
      <div className="reading-update" role="status">
        {hasUpdate ? (
          <>
            <span>内容已更新</span>
            <button
              className="secondary-button"
              disabled={query.isFetching}
              onClick={loadLatest}
            >
              <RefreshCw size={14} />
              读取新版本
            </button>
          </>
        ) : state.isError ? (
          <span className="muted">暂时无法检查更新，当前内容仍可阅读</span>
        ) : (
          <span />
        )}
        {!hasUpdate && (
          <IconButton
            label="刷新详情"
            disabled={query.isFetching}
            onClick={loadLatest}
          >
            <RefreshCw size={14} />
          </IconButton>
        )}
      </div>
      <ErrorNotice
        error={query.error || patch.error || retry.error || copyError}
      />
      {!article && !query.isError ? (
        <Empty title="正在读取内容" busy />
      ) : (
        article &&
        (original ? (
          <div className="detail-scroll reader-prose" key="original">
            {article.original_url && (
              <a
                className="external-button"
                href={article.original_url}
                target="_blank"
                rel="noreferrer"
              >
                打开来源网站 <ArrowUpRight size={14} />
              </a>
            )}
            {originalText}
          </div>
        ) : (
          <div className="detail-scroll">
            <div className="detail-meta">
              <SourceMark
                name={article.source.name}
                kind={article.source.kind}
              />
              <span>{trustNames[article.source.trust]}</span>
              <span>{articleTime(article)}</span>
              <Status value={state.data?.status ?? article.status} />
            </div>
            <div className="detail-actions">
              {article.original_url && (
                <FeedbackButton
                  label={copied ? "已复制原文链接" : "复制原文链接"}
                  disabled={copying}
                  onClick={async () => {
                    if (!article.original_url) return;
                    setCopying(true);
                    setCopyError(null);
                    setCopied(false);
                    try {
                      await navigator.clipboard.writeText(article.original_url);
                      setCopied(true);
                    } catch (error) {
                      setCopyError(
                        error instanceof Error ? error : new Error("复制失败"),
                      );
                      throw error;
                    } finally {
                      setCopying(false);
                    }
                  }}
                >
                  {copied ? <Check size={16} /> : <Copy size={16} />}
                </FeedbackButton>
              )}
              {article.original_url && (
                <a
                  className="external-button"
                  href={article.original_url}
                  target="_blank"
                  rel="noreferrer"
                >
                  打开原文
                  <ArrowUpRight size={14} />
                </a>
              )}
              <FeedbackButton
                label={article.is_favorite ? "取消收藏" : "收藏"}
                active={article.is_favorite}
                disabled={patch.isPending}
                onClick={() =>
                  patch.mutateAsync({
                    path: `/articles/${id}`,
                    body: { is_favorite: !article.is_favorite },
                  })
                }
              >
                <Bookmark
                  size={17}
                  fill={article.is_favorite ? "currentColor" : "none"}
                />
              </FeedbackButton>
              <FeedbackButton
                label={article.is_read ? "标为未读" : "标为已读"}
                active={article.is_read}
                disabled={patch.isPending}
                onClick={() =>
                  patch.mutateAsync({
                    path: `/articles/${id}`,
                    body: { is_read: !article.is_read },
                  })
                }
              >
                {article.is_read ? (
                  <CheckCheck size={18} />
                ) : (
                  <Check size={18} />
                )}
              </FeedbackButton>
              {(article.summary_processing
                ? article.summary_processing.can_retry
                : ["pending", "failed"].includes(article.status)) && (
                <button
                  className="secondary-button"
                  disabled={!settings.data?.llm_configured || retry.isPending}
                  onClick={() =>
                    retry.mutate({ path: `/articles/${id}/retry` })
                  }
                >
                  <RefreshCw size={14} />
                  {analysisError ? "重试分析" : "分析此条"}
                </button>
              )}
            </div>
            <Metrics article={article} />
            <ModelFacts article={article} detailed />
            <ContentFacts article={article} detailed />
            {article.metrics?.authors?.length ? (
              <p className="paper-authors">
                作者：{article.metrics.authors.join(", ")}
              </p>
            ) : null}
            {article.metrics?.updated_at && !article.metrics.model && (
              <p className="paper-authors">
                资源更新 {dateTime(article.metrics.updated_at)}
              </p>
            )}
            {article.metrics?.discussion_url && (
              <a
                className="discussion-link"
                href={article.metrics.discussion_url}
                target="_blank"
                rel="noreferrer"
              >
                HN 原始讨论 <ArrowUpRight size={14} />
              </a>
            )}
            {article.source.kind === "hackernews" && (
              <details>
                <summary>
                  评论采样（{article.metrics?.comments_sample?.length ?? 0} 条 /
                  共 {article.metrics?.comments_count ?? "未知"} 条）
                </summary>
                {article.metrics?.comments_sample?.length ? (
                  article.metrics.comments_sample.map((comment) => (
                    <div className="comment-sample" key={comment.id}>
                      <a
                        href={`https://news.ycombinator.com/item?id=${comment.id}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {comment.author || "匿名作者"} ·{" "}
                        {comment.time
                          ? dateTime(
                              new Date(comment.time * 1000).toISOString(),
                            )
                          : "时间未提供"}
                      </a>
                      <p>{comment.text}</p>
                    </div>
                  ))
                ) : (
                  <p className="muted">当前未保存可用评论样本。</p>
                )}
              </details>
            )}
            <details className="recommendation-reasons">
              <summary>
                技术筛选：{article.technical_eligible ? "通过" : "未通过"} ·{" "}
                {article.technical_score} 分
              </summary>
              <ul>
                {article.technical_reasons?.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            </details>
            {retry.isSuccess && <p className="inline-notice">分析任务已提交</p>}
            {analysisError && (
              <div className="inline-error">{displayError(analysisError)}</div>
            )}
            {article.summary_processing?.next_attempt_at &&
              !article.summary_zh && (
                <p className="muted">
                  下次可尝试{" "}
                  {dateTime(article.summary_processing.next_attempt_at)}
                </p>
              )}
            {article.summary_zh &&
              article.local_brief?.text !== article.summary_zh && (
                <section className="detail-section">
                  <div className="section-label">
                    中文摘要
                    <span>
                      {article.score !== null && `关注度 ${article.score}`}
                    </span>
                  </div>
                  <p ref={summary} className="summary-text">
                    {article.summary_zh}
                  </p>
                  <div className="tag-list">
                    {article.category && (
                      <span className="subtle-tag category-tag">
                        {categories.data?.find((c) => c.id === article.category)
                          ?.label || article.category}
                      </span>
                    )}
                    {article.tags?.map((tag) => (
                      <span key={tag} className="subtle-tag">
                        {tag}
                      </span>
                    ))}
                  </div>
                  <p className="evidence-text">{article.evidence}</p>
                  <small className="muted">
                    {article.analysis_model} · {dateTime(article.analyzed_at)}
                  </small>
                </section>
              )}
            {article.local_brief?.text &&
              (!article.summary_zh ||
                article.summary_zh === article.local_brief.text) && (
                <section className="detail-section" aria-label="中文预读">
                  <div className="section-label">
                    中文摘要
                    <span>
                      {[
                        briefLabels[article.local_brief.kind],
                        article.local_brief.engine,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </div>
                  <p ref={summary} className="summary-text">
                    {article.local_brief.text}
                  </p>
                  {article.local_brief.kind === "record" && (
                    <p className="muted">
                      这段摘要依据已收录的标题和来源记录。原文内容请通过来源链接查看。
                    </p>
                  )}
                  {article.local_brief.passages?.length ? (
                    <details>
                      <summary>
                        {article.local_brief.kind === "title"
                          ? "查看来源标题"
                          : "核对原文片段"}
                      </summary>
                      {article.local_brief.passages.map((text, i) => (
                        <p className="evidence-text" key={i}>
                          {text}
                        </p>
                      ))}
                    </details>
                  ) : null}
                </section>
              )}
            {!article.summary_zh && !article.local_brief?.text && (
              <p className="muted">
                {hasUpdate
                  ? "当前阅读版本尚无中文摘要"
                  : summaryText(
                      null,
                      state.data?.status ?? article.status,
                      analysisError ?? null,
                      article.local_brief,
                    )}
              </p>
            )}
            <ReaderNotes key={`notes-${article.id}`} id={article.id} />
            {originalText}
            {article.related.length > 0 && (
              <section className="detail-section">
                <div className="section-label">
                  关联报道<span>{article.related.length}</span>
                </div>
                {article.related.map((item) => (
                  <button
                    className="related-row"
                    key={item.id}
                    onClick={() => onSelect(item.id)}
                  >
                    <span>{item.title_zh || item.title || "无标题内容"}</span>
                    <small>
                      {sourceLabel(item.source)} ·{" "}
                      {relationNames[item.method] || "相关内容"}
                    </small>
                  </button>
                ))}
              </section>
            )}
            <section className="detail-section">
              <div className="section-label">处理记录</div>
              <p className="muted">
                首次采集 {dateTime(article.collected_at)} · 原始版本{" "}
                {article.raw_versions}
                {article.summary_processing &&
                  ` · 已处理 ${article.summary_processing.rounds} 轮 / 额度 ${article.summary_processing.round_limit} 轮`}
              </p>
              {article.attempts.length === 0 ? (
                <p className="muted">尚无模型调用记录</p>
              ) : (
                article.attempts.map((a) => (
                  <div className="attempt-row" key={a.id}>
                    <Status value={a.status} />
                    <span>{a.model}</span>
                    <small>
                      {dateTime(a.created_at)} · 输入 {a.input_tokens ?? "—"} /
                      输出 {a.output_tokens ?? "—"} 词元
                    </small>
                    {a.error && (
                      <p className="inline-error">{displayError(a.error)}</p>
                    )}
                    {a.error_code && (
                      <small className="muted">
                        {a.error_code}
                        {a.http_status ? ` · HTTP ${a.http_status}` : ""}
                      </small>
                    )}
                    {a.validation_errors?.map((error, index) => (
                      <p key={index} className="muted">
                        {validationDiagnostic(error.field, error.code)}
                      </p>
                    ))}
                  </div>
                ))
              )}
              {article.embedding_error && (
                <p className="inline-error">
                  语义关联：{displayError(article.embedding_error)}
                </p>
              )}
              <details
                onToggle={(event) => setShowRaw(event.currentTarget.open)}
              >
                <summary>原始记录（最近 5 个版本）</summary>
                <ErrorNotice error={raw.error} />
                <pre className="raw-json">
                  {raw.isPending
                    ? "读取中…"
                    : JSON.stringify(raw.data, null, 2)}
                </pre>
              </details>
            </section>
          </div>
        ))
      )}
    </>
  );
}
