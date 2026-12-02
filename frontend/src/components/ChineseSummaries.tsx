import { useQuery } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { api, dateTime, type SummaryCoverage } from "../lib/api";
import { useAction } from "../lib/hooks";
import { useVisible } from "../lib/interaction";
import { ErrorNotice } from "./common";
import { Switch } from "./ui/switch";

export default function ChineseSummaries() {
  const visible = useVisible();
  const query = useQuery({
    queryKey: ["chinese-summaries"],
    queryFn: ({ signal }) =>
      api<SummaryCoverage>("/chinese-summaries", { signal }),
    refetchInterval: (query) =>
      visible
        ? query.state.data?.processing || query.state.data?.local?.busy
          ? 5000
          : 30000
        : false,
    refetchOnWindowFocus: "always",
  });
  const save = useAction("PATCH");
  const retry = useAction<{ queued: number }>();
  const prepare = useAction();
  const data = query.data;
  const local = data?.local;
  return (
    <section className="settings-section" aria-label="中文摘要">
      <div className="section-label">
        中文摘要
        <span>
          {data
            ? data.automatic
              ? "模型分析已启用"
              : "模型自动处理未启用"
            : "正在读取进度"}
        </span>
      </div>
      <ErrorNotice
        error={query.error || save.error || retry.error || prepare.error}
      />
      {data && (
        <>
          {local && (
            <section aria-label="本地中文预读">
              <div className="section-label">
                全库中文摘要
                {local.ready != null &&
                  ` · ${local.ready.toLocaleString()} / ${data.total.toLocaleString()}`}
                <span>
                  {local.error
                    ? "处理失败"
                    : !local.installed
                      ? "语言包未安装"
                      : local.busy
                        ? "正在准备"
                        : local.pending
                          ? "等待处理"
                          : "本轮已完成"}
                </span>
              </div>
              <dl className="summary-counts" aria-label="资料阅读覆盖">
                {(
                  [
                    ["已有模型摘要", local.analysis],
                    ["正文译摘与摘录", local.translation + local.source],
                    [
                      "同链接资料与讨论",
                      (local.linked ?? 0) + (local.comment ?? 0),
                    ],
                    [
                      "来源声明与版本",
                      local.facts + local.dataset + local.release,
                    ],
                    ["条目摘要（仅来源记录）", local.record ?? 0],
                    ...(local.title
                      ? [["标题预读", local.title] as const]
                      : []),
                    ["待准备", local.pending],
                    ["缺少可用译摘", local.unavailable],
                  ] as const
                ).map(([name, value]) => (
                  <div key={name}>
                    <dt>{name}</dt>
                    <dd>{value.toLocaleString()}</dd>
                  </div>
                ))}
              </dl>
              {Boolean(local.record) && (
                <a
                  className="text-button"
                  href="#/feed?summary_scope=record&technical=all"
                >
                  查看仅有条目摘要的资料
                </a>
              )}
              {local.error && (
                <p role="alert" className="inline-error">
                  {local.error}
                </p>
              )}
              {!local.installed ? (
                <p className="muted">
                  安装语言包{" "}
                  <code>uv run python scripts/install_translation.py</code>
                </p>
              ) : (
                (local.pending > 0 || local.error) && (
                  <button
                    className="secondary-button"
                    disabled={local.busy || prepare.isPending}
                    onClick={() =>
                      prepare.mutate({ path: "/chinese-summaries/prepare" })
                    }
                  >
                    <RefreshCw size={14} />
                    立即准备本地预读
                  </button>
                )
              )}
              {prepare.isSuccess && <p role="status">已唤醒本地预读队列</p>}
            </section>
          )}
          <div className="switch-line">
            <label htmlFor="all-chinese-summaries">全部资讯生成中文摘要</label>
            <Switch
              id="all-chinese-summaries"
              checked={data.policy.all_content}
              disabled={save.isPending}
              onCheckedChange={(all_content) =>
                save.mutate({
                  path: "/chinese-summaries",
                  body: { all_content },
                })
              }
            />
          </div>
          <p className="muted">
            以下为模型分析进度。全量分析包含历史补采和已筛除内容，使用已配置模型并产生调用用量。
          </p>
          <dl className="summary-counts" aria-label="中文摘要处理进度">
            {(
              [
                ["已就绪", data.ready],
                ["待生成", data.queued],
                ["处理中", data.processing],
                ["等待重试", data.retrying],
                ["失败待重试", data.failed],
                ["暂缓", data.deferred + data.excluded],
              ] as const
            ).map(([label, count]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{count.toLocaleString()}</dd>
              </div>
            ))}
          </dl>
          <p className="muted">
            共 {data.total.toLocaleString()} 条 · 每批最多 {data.batch_size} 条
            {data.last_success_at &&
              ` · 最近成功 ${dateTime(data.last_success_at)}`}
          </p>
          {data.failed > 0 && (
            <button
              className="secondary-button"
              disabled={
                retry.isPending || (data.requeueable ?? data.failed) === 0
              }
              title={
                (data.requeueable ?? data.failed) === 0
                  ? "等待重试冷却到期"
                  : "每条增加一轮处理额度"
              }
              onClick={() =>
                retry.mutate({
                  path: "/chinese-summaries/retry",
                  body: { limit: 30 },
                })
              }
            >
              <RefreshCw size={14} /> 重试未完成摘要（最多 30 条）
            </button>
          )}
          {retry.isSuccess && (
            <p role="status">
              已重新排队 {retry.data.queued} 条，每条增加一轮处理额度。
            </p>
          )}
        </>
      )}
    </section>
  );
}
