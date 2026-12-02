import {
  ArrowUpRight,
  Bookmark,
  Eye,
  GitFork,
  History,
  MessageSquare,
  Sparkles,
  Star,
  Blocks,
  TrendingUp,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import {
  api,
  dateTime,
  type ArticleList,
  type Project,
  type StarGrowth,
  type Topic,
} from "../lib/api";
import { useArticlePatch } from "../lib/articleFlags";
import FeedbackButton from "./FeedbackButton";
import { summaryText } from "../lib/chineseSummary";
import { trackingErrors } from "../lib/messages";
import { Empty, ErrorNotice, IconButton, ReadIndicator } from "./common";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";

export function Metrics({ article }: { article: ArticleList }) {
  const metrics = article.metrics || {};
  return (
    <div className="intelligence-metrics">
      {article.source.kind === "arxiv" &&
        (typeof metrics.citations?.count === "number" ? (
          <a
            href={metrics.citations.url}
            target="_blank"
            rel="noreferrer"
            title={`${metrics.citations.provider} · 观测于 ${dateTime(metrics.citations.observed_at || null)}${metrics.citations.status === "stale" ? " · 最近刷新失败，保留上次观测" : ""}`}
          >
            被引 {metrics.citations.count.toLocaleString()} 次{" "}
            <ArrowUpRight size={13} />
          </a>
        ) : (
          <span title={metrics.citations?.error || "尚未查询或引用索引未收录"}>
            被引次数未知
          </span>
        ))}
      {typeof metrics.points === "number" && (
        <span>{metrics.points.toLocaleString()} points</span>
      )}
      {typeof metrics.comments_count === "number" && (
        <span>
          <MessageSquare size={14} /> {metrics.comments_count.toLocaleString()}{" "}
          条评论
        </span>
      )}
      {typeof metrics.downloads === "number" && (
        <span>下载 {metrics.downloads.toLocaleString()}</span>
      )}
      {typeof metrics.likes === "number" && (
        <span>喜欢 {metrics.likes.toLocaleString()}</span>
      )}
      {metrics.categories?.slice(0, 4).map((category) => (
        <span key={category}>{category}</span>
      ))}
    </div>
  );
}

export function Growth({
  label,
  growth,
}: {
  label: string;
  growth: StarGrowth;
}) {
  const value = growth.value;
  return (
    <div
      title={`${growth.reason}${growth.window_hours !== null ? `；实际跨度 ${growth.window_hours} 小时` : ""}`}
    >
      <dt>{label}净增</dt>
      <dd className={value !== null && value > 0 ? "growth-positive" : ""}>
        {value === null ? (
          <span className="unknown-growth">待积累</span>
        ) : (
          `${value > 0 ? "+" : ""}${value.toLocaleString()}`
        )}
      </dd>
    </div>
  );
}

export function ProjectItem({
  project,
  topics,
  onOpen,
  onHistory,
  infrastructureView = false,
  pick,
}: {
  project: Project;
  topics: Topic[];
  onOpen: (id: string) => void;
  onHistory: (project: Project) => void;
  infrastructureView?: boolean;
  pick?: React.ReactNode;
}) {
  const patch = useArticlePatch();
  const { momentum } = project;
  const signal = momentum.signal;
  const { label, icon: MomentumIcon } = {
    surging: { label: "加速上升", icon: TrendingUp },
    rising: { label: "快速增长", icon: ArrowUpRight },
    new: { label: "新项目观察", icon: Sparkles },
    watching: { label: "持续跟踪", icon: Eye },
  }[momentum.status];
  return (
    <article
      className={`project-item ${project.is_read ? "is-read" : ""}`}
      data-testid="project-item"
      data-momentum={momentum.status}
    >
      <div className="project-heading">
        {pick}
        <span className="source-mark source-github">GH</span>
        <button
          className="project-name"
          onClick={() => onOpen(project.article_id)}
        >
          {project.name.includes("/") ? (
            <>
              {project.name.slice(0, project.name.indexOf("/") + 1)}
              <wbr />
              {project.name.slice(project.name.indexOf("/") + 1)}
            </>
          ) : (
            project.name
          )}
        </button>
        <ReadIndicator read={project.is_read} />
        <Tooltip>
          <TooltipTrigger asChild>
            <a
              className="icon-button"
              href={project.url}
              target="_blank"
              rel="noreferrer"
              aria-label={`打开 ${project.name} GitHub`}
            >
              <ArrowUpRight size={17} />
            </a>
          </TooltipTrigger>
          <TooltipContent>打开 GitHub</TooltipContent>
        </Tooltip>
      </div>
      <div className="momentum-meta">
        {infrastructureView ? (
          <span className="momentum-state momentum-watching">
            <Blocks size={14} />
            常用基础设施
          </span>
        ) : (
          <>
            <span className={`momentum-state momentum-${momentum.status}`}>
              <MomentumIcon size={14} aria-hidden="true" />
              {label}
            </span>
            {momentum.acceleration !== null && (
              <span>速度 {momentum.acceleration.toFixed(2)} 倍</span>
            )}
            {momentum.is_new && <span>创建 {momentum.age_days} 天</span>}
          </>
        )}
        {project.official_organization && (
          <span title={project.official_organization.basis}>
            官方组织 · {project.official_organization.label}
          </span>
        )}
      </div>
      <p className="project-description">
        {summaryText(
          project.summary_zh,
          project.analysis_status,
          project.analysis_error,
          project.local_brief,
        )}
      </p>
      <div className="technical-tags">
        {project.topics.slice(0, 3).map((id) => (
          <span key={id}>
            {topics.find((topic) => topic.id === id)?.label || id}
          </span>
        ))}
        {project.language && (
          <span className="language-tag">{project.language}</span>
        )}
      </div>
      <dl
        className={`project-numbers${infrastructureView ? " project-numbers-infrastructure" : ""}`}
      >
        {infrastructureView ? (
          <>
            <div>
              <dt>
                <Star size={14} />
                累计 Stars
              </dt>
              <dd>{project.stars.toLocaleString()}</dd>
            </div>
            <div>
              <dt>最近代码维护</dt>
              <dd className="project-maintenance">
                {project.pushed_at
                  ? new Date(project.pushed_at).toLocaleDateString("zh-CN")
                  : "未知"}
              </dd>
            </div>
            <div>
              <dt>许可证声明</dt>
              <dd className="project-maintenance">
                {project.license && project.license !== "NOASSERTION"
                  ? project.license
                  : "未知"}
              </dd>
            </div>
          </>
        ) : (
          <>
            <div
              className="project-metric-primary"
              title={
                signal
                  ? `${dateTime(signal.start_at)} 至 ${dateTime(signal.end_at)}`
                  : "暂无有效增长证据"
              }
            >
              <dt>{signal?.label || "短期增长"}</dt>
              <dd
                className={signal && signal.value > 0 ? "growth-positive" : ""}
              >
                {signal ? (
                  `${signal.value > 0 ? "+" : ""}${signal.value.toLocaleString()}`
                ) : (
                  <span className="unknown-growth">待观测</span>
                )}
              </dd>
            </div>
            <div>
              <dt title="观测窗口内每小时平均 Stars 变化">平均 / 小时</dt>
              <dd>
                {signal ? (
                  signal.rate_per_hour.toFixed(2)
                ) : (
                  <span className="unknown-growth">未知</span>
                )}
              </dd>
            </div>
            <div>
              <dt>
                <Star size={14} /> 累计 Stars
              </dt>
              <dd>{project.stars.toLocaleString()}</dd>
            </div>
          </>
        )}
      </dl>
      {project.reasons.length > 0 && (
        <p className="project-reason-preview">
          <strong>关注理由</strong>
          {project.reasons[0]}
        </p>
      )}
      <details className="recommendation-reasons">
        <summary>
          {infrastructureView
            ? "收录与维护依据"
            : `增长依据 · ${project.recommendation_score.toFixed(0)} 分`}
        </summary>
        {infrastructureView && (
          <p>累计指标，不代表近期增长；维护者登记不等于独立质量认证。</p>
        )}
        {project.official_organization && (
          <p>
            <a
              target="_blank"
              rel="noreferrer"
              href={project.official_organization.evidence_url}
            >
              官方账号身份依据
            </a>{" "}
            · 核验于 {project.official_organization.verified_at}
          </p>
        )}
        <ul>
          {project.reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
        {project.code_evidence.map((value) => (
          <p key={value}>{value}</p>
        ))}
        {signal && (
          <p>
            统计窗口 {dateTime(signal.start_at)} 至 {dateTime(signal.end_at)}
            {signal.relative_percent !== null &&
              ` · ${signal.relative_label} ${signal.relative_percent}%`}
          </p>
        )}
        <dl className="project-numbers project-numbers-detail">
          <Growth label="约24h " growth={project.growth_24h} />
          <Growth label="约7d " growth={project.growth_7d} />
        </dl>
        <p>
          创建 {dateTime(project.created_at)} · 采样{" "}
          {dateTime(project.observed_at)}
        </p>
        {project.sampling_tier && (
          <p>
            {project.sampling_tier === "watch"
              ? "高频观察池"
              : project.sampling_tier === "disabled"
                ? "普通项目库 · 未启用巡检"
                : "普通项目库 · 低频巡检"}
            {project.tracking &&
              ` · 下次可尝试 ${dateTime(project.tracking.next_attempt_at)}`}
          </p>
        )}
        {project.tracking?.error_code && (
          <p className="muted">
            {trackingErrors[project.tracking.error_code] ||
              project.tracking.error_code}
            {project.tracking.http_status
              ? ` · HTTP ${project.tracking.http_status}`
              : ""}
          </p>
        )}
        <p>
          <GitFork size={12} /> {project.forks.toLocaleString()} forks ·{" "}
          {project.license || "未声明许可证"}
        </p>
        {project.latest_release && (
          <a
            href={project.latest_release.html_url}
            target="_blank"
            rel="noreferrer"
          >
            版本 {project.latest_release.tag_name} ·{" "}
            {dateTime(project.latest_release.published_at)}
          </a>
        )}
      </details>
      <div className="project-footer">
        <span>代码更新 {dateTime(project.pushed_at)}</span>
        <div>
          <IconButton
            label={`${project.name} Stars 历史`}
            onClick={() => onHistory(project)}
          >
            <History size={16} />
          </IconButton>
          <FeedbackButton
            label={`${project.is_favorite ? "取消收藏" : "收藏"} ${project.name}`}
            active={project.is_favorite}
            disabled={patch.isPending}
            onClick={() =>
              patch.mutateAsync({
                path: `/articles/${project.article_id}`,
                body: { is_favorite: !project.is_favorite },
              })
            }
          >
            <Bookmark
              size={16}
              fill={project.is_favorite ? "currentColor" : "none"}
            />
          </FeedbackButton>
        </div>
      </div>
      <ErrorNotice error={patch.error} />
    </article>
  );
}

export function ProjectHistory({
  project,
  onClose,
}: {
  project: Project | null;
  onClose: () => void;
}) {
  const history = useQuery({
    queryKey: ["project-history", project?.id],
    queryFn: ({ signal }) =>
      api<{ observed_at: string; stars: number; forks: number }[]>(
        `/projects/${project?.id}/history`,
        { signal },
      ),
    enabled: !!project,
  });
  return (
    <Dialog
      open={!!project}
      onOpenChange={(value) => {
        if (!value) onClose();
      }}
    >
      <DialogContent className="history-dialog">
        <DialogHeader>
          <DialogTitle>{project?.name} · Stars 历史</DialogTitle>
          <DialogDescription>最近 30 天的实际观测</DialogDescription>
        </DialogHeader>
        <ErrorNotice error={history.error} />
        {history.isPending ? (
          <Empty title="正在读取快照" busy />
        ) : history.data?.length ? (
          <div className="history-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>采样时间</th>
                  <th>累计 Stars</th>
                  <th>Forks</th>
                </tr>
              </thead>
              <tbody>
                {[...history.data].reverse().map((row) => (
                  <tr key={row.observed_at}>
                    <td>{dateTime(row.observed_at)}</td>
                    <td>{row.stars.toLocaleString()}</td>
                    <td>{row.forks.toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title="尚无快照" />
        )}
        {history.data?.length === 1 && (
          <p className="muted">仅有首次观测，暂不能计算 24 小时或 7 天增长。</p>
        )}
      </DialogContent>
    </Dialog>
  );
}
