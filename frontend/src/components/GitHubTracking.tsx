import { useQuery } from "@tanstack/react-query";
import { api, dateTime, type RepositoryTracking } from "../lib/api";
import { trackingErrors } from "../lib/messages";
import { ErrorNotice } from "./common";
import { useVisible } from "../lib/interaction";

export default function GitHubTracking() {
  const visible = useVisible();
  const query = useQuery({
    queryKey: ["github-tracking"],
    queryFn: ({ signal }) =>
      api<{ items: RepositoryTracking[]; truncated: boolean }>(
        "/discovery/github-tracking?limit=20",
        { signal },
      ),
    refetchInterval: visible ? 30_000 : false,
    refetchOnWindowFocus: "always",
  });
  return (
    <section className="settings-section" aria-label="GitHub 仓库跟踪">
      <div className="section-label">
        GitHub 仓库跟踪<span>失败与冷却</span>
      </div>
      <ErrorNotice error={query.error} />
      {query.isPending && <p className="muted">正在读取跟踪状态</p>}
      {query.data?.items.length === 0 && (
        <p className="muted">暂无仓库跟踪失败记录</p>
      )}
      {query.data?.items.map((row) => (
        <div className="attempt-row" key={row.full_name}>
          <strong className="break-words">{row.full_name}</strong>
          <p>
            {trackingErrors[row.error_code || ""] || row.error_code}
            {row.http_status ? ` · HTTP ${row.http_status}` : ""}
          </p>
          <small>
            {row.sampling_tier === "watch" ? "高频观察" : "普通项目巡检"}
            {row.error_code !== "rate_limit" &&
              ` · 连续失败 ${row.consecutive_failures} 次`}
          </small>
          <p className="muted">下次可尝试 {dateTime(row.next_attempt_at)}</p>
          <small className="muted">
            最近尝试 {dateTime(row.last_attempt_at)} · 最近成功{" "}
            {dateTime(row.last_success_at)}
          </small>
        </div>
      ))}
      {query.data?.truncated && <p className="muted">显示最近 20 条失败记录</p>}
    </section>
  );
}
