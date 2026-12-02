import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { GitCompareArrows, ScanText } from "lucide-react";
import { api, dateTime } from "../lib/api";
import type { ReportDetail } from "../lib/research";
import { ErrorNotice } from "./common";

type Impact = {
  ref: number;
  label: string;
  before: unknown;
  after: unknown;
  version: string | null;
  conclusions: string[];
};
function printable(value: unknown) {
  return value == null
    ? "当前来源无法确认该段或字段"
    : typeof value === "string"
      ? value
      : JSON.stringify(value, null, 2);
}
export function ReportHistory({
  report,
  select,
  onRevise,
}: {
  report: ReportDetail;
  select: (n: number) => void;
  onRevise: (adopt: Record<number, string>) => void;
}) {
  const [left, setLeft] = useState(
      report.revisions.find((r) => r.number !== report.revision)?.number || 1,
    ),
    [diff, setDiff] = useState(false),
    [checking, setChecking] = useState(false),
    [adopt, setAdopt] = useState<Record<number, string>>({});
  const path = `/research/reports/${report.id}`,
    current = report.revision || 1;
  const comparison = useQuery({
    queryKey: ["report-differences", report.id, left, current],
    queryFn: ({ signal }) =>
      api<{ lines: string[]; changed_citations: number[] }>(
        `${path}/differences?left=${left}&right=${current}`,
        { signal },
      ),
    enabled: diff && left !== current,
  });
  const impact = useQuery({
    queryKey: ["report-impacts", report.id, current],
    queryFn: ({ signal }) =>
      api<Impact[]>(`${path}/impacts?revision=${current}`, { signal }),
    enabled: checking,
  });
  return (
    <section className="history-panel">
      <div className="research-section-title">
        <h2>报告版本</h2>
        <select
          aria-label="阅读报告版本"
          value={current}
          onChange={(e) => select(Number(e.target.value))}
        >
          {report.revisions.map((r) => (
            <option value={r.number} key={r.number}>
              V{r.number} · {dateTime(r.created_at)}
            </option>
          ))}
        </select>
      </div>
      <div className="research-actions">
        {report.revisions.length > 1 && (
          <button
            className="text-button"
            aria-expanded={diff}
            onClick={() => setDiff(!diff)}
          >
            <GitCompareArrows size={15} />
            比较版本
          </button>
        )}
        <button
          className="text-button"
          onClick={() => {
            setChecking(true);
            setAdopt({});
            void impact.refetch();
          }}
        >
          <ScanText size={15} />
          检查引用变化
        </button>
      </div>
      {diff && (
        <div className="history-results">
          <label>
            对照版本{" "}
            <select
              value={left}
              onChange={(e) => setLeft(Number(e.target.value))}
            >
              {report.revisions
                .filter((r) => r.number !== current)
                .map((r) => (
                  <option key={r.number} value={r.number}>
                    V{r.number}
                  </option>
                ))}
            </select>{" "}
            与 V{current}
          </label>
          <ErrorNotice error={comparison.error} />
          {comparison.data && (
            <>
              <pre>{comparison.data.lines.join("\n") || "两版正文相同"}</pre>
              {comparison.data.changed_citations.length > 0 && (
                <p>
                  引用版本变化 ·{" "}
                  {comparison.data.changed_citations
                    .map((n) => `S${n}`)
                    .join("、")}
                </p>
              )}
            </>
          )}
        </div>
      )}
      {checking && (
        <div className="history-results" aria-live="polite">
          <ErrorNotice error={impact.error} />
          {impact.isFetching && <p>正在核对已引用的内容</p>}
          {impact.data?.length === 0 && <p>当前来源与本版引用内容一致</p>}
          {impact.data?.map((row) => (
            <article className="material-row" key={row.ref}>
              <b>
                [S{row.ref}] {row.label}
              </b>
              <div className="evidence-pair">
                <div>
                  <small>本版引用</small>
                  <pre>{printable(row.before)}</pre>
                </div>
                <div>
                  <small>当前来源</small>
                  <pre>{printable(row.after)}</pre>
                </div>
              </div>
              <strong>引用这一证据的结论</strong>
              {row.conclusions.map((c) => (
                <p key={c}>{c}</p>
              ))}
              {current === report.revisions[0]?.number && row.version && (
                <label>
                  <input
                    type="checkbox"
                    checked={!!adopt[row.ref]}
                    onChange={(e) =>
                      setAdopt((prev) => {
                        const next = { ...prev };
                        if (e.target.checked) next[row.ref] = row.version!;
                        else delete next[row.ref];
                        return next;
                      })
                    }
                  />
                  新修订采用此证据
                </label>
              )}
            </article>
          ))}
          {current === report.revisions[0]?.number && !!impact.data?.length && (
            <button
              className="secondary-button"
              onClick={() => onRevise(adopt)}
            >
              修订相关结论
            </button>
          )}
        </div>
      )}
    </section>
  );
}
