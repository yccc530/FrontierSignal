import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpenText, FileCheck2, Plus, Search } from "lucide-react";
import { api } from "../lib/api";
import { useSettings } from "../lib/hooks";
import { writeResearch, type Evidence, type Report } from "../lib/research";
import { ErrorNotice } from "./common";
import { EditionDialog } from "./ResearchClips";
import { ResearchDialog } from "./ResearchTools";

type Review = { candidates: Evidence[]; chosen: string[]; generation: number };
type ClipOption = {
  id: string;
  stance: string;
  quote: string;
  title: string;
  note: string;
};
export function PassageLink({ item }: { item: Evidence }) {
  const [open, setOpen] = useState(false),
    a = item.anchor;
  if (!a?.edition_id || a.start === undefined || a.end === undefined)
    return null;
  return (
    <>
      <button className="text-button" onClick={() => setOpen(true)}>
        <BookOpenText size={15} />
        定位固定原文
      </button>
      {open && (
        <EditionDialog
          id={a.edition_id}
          anchor={{ start: a.start, end: a.end }}
          close={() => setOpen(false)}
        />
      )}
    </>
  );
}
function EvidenceValue({ item }: { item: Evidence }) {
  return (
    <>
      {Object.entries(item.fields).map(([k, v]) => (
        <p key={k}>{v}</p>
      ))}
      {[item.excerpt, item.summary, item.analysis]
        .filter(Boolean)
        .map((text, i) => (
          <blockquote key={i}>{text}</blockquote>
        ))}
      {item.note && <p>个人解释 · {item.note}</p>}
    </>
  );
}
export function EvidenceReview({ report }: { report: Report }) {
  const client = useQueryClient(),
    settings = useSettings();
  const [extra, setExtra] = useState(false),
    [q, setQ] = useState(""),
    [page, setPage] = useState(1),
    [mode, setMode] = useState<Report["mode"]>(report.mode);
  const key = ["research-review", report.id],
    path = `/reports/${report.id}`;
  const data = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api<Review>(`/research${path}/review`, { signal }),
  });
  const review = data.data;
  const persisted = (r: Review) => client.setQueryData(key, r);
  const change = useMutation({
    mutationFn: (chosen: string[]) =>
      writeResearch<Review>(`${path}/review`, "PUT", {
        generation: review!.generation,
        chosen,
      }),
    onSuccess: persisted,
    onError: () => client.invalidateQueries({ queryKey: key }),
  });
  const supplement = useMutation({
    mutationFn: (id: string) =>
      writeResearch<Review>(`${path}/review/clips`, "POST", {
        generation: review!.generation,
        clip_id: id,
      }),
    onSuccess: (r) => {
      persisted(r);
      setExtra(false);
    },
  });
  const approve = useMutation({
    mutationFn: () =>
      writeResearch(`${path}/approve`, "POST", {
        generation: review!.generation,
        chosen: review!.chosen,
        mode,
      }),
    onSuccess: async () => {
      await Promise.all(
        ["research-report-state", "research-report", "research-reports"].map(
          (k) =>
            client.invalidateQueries({
              queryKey: k === "research-reports" ? [k] : [k, report.id],
            }),
        ),
      );
    },
  });
  const clips = useQuery({
    queryKey: ["research-clips", report.collection_id, q, page],
    queryFn: ({ signal }) =>
      api<{ items: ClipOption[]; total: number }>(
        `/research/collections/${report.collection_id}/clips?${new URLSearchParams({ q, page: String(page) })}`,
        { signal },
      ),
    enabled: extra && !!report.collection_id,
  });
  const busy = change.isPending || supplement.isPending || approve.isPending;
  return (
    <section className="review-sheet">
      <div className="research-section-title">
        <h2>
          审阅引用证据 <small>已选 {review?.chosen.length ?? 0} / 24</small>
        </h2>
        {report.collection_id && (
          <button
            className="secondary-button"
            disabled={!review || busy}
            onClick={() => setExtra(true)}
          >
            <Plus size={15} />
            补充专题摘录
          </button>
        )}
      </div>
      <ErrorNotice error={data.error || change.error || approve.error} />
      {review && (
        <>
          {review.candidates.map((item) => {
            const a = item.anchor!,
              checked = review.chosen.includes(a.key);
            return (
              <article className="material-row review-row" key={a.key}>
                <label>
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={busy || (!checked && review.chosen.length >= 24)}
                    onChange={() =>
                      change.mutate(
                        checked
                          ? review.chosen.filter((k) => k !== a.key)
                          : [...review.chosen, a.key],
                      )
                    }
                  />
                  <strong>
                    {a.label}
                    {a.stance ? ` · ${a.stance}` : ""}
                  </strong>
                  <small>{item.title}</small>
                </label>
                <EvidenceValue item={item} />
                <PassageLink item={item} />
              </article>
            );
          })}
          <div className="review-submit research-actions">
            <span role="status">
              {change.isPending ? "正在保存选择" : "审阅选择已保存"}
            </span>
            <select
              aria-label="确认生成方式"
              value={mode}
              onChange={(e) => setMode(e.target.value as Report["mode"])}
            >
              <option value="compilation">本地资料汇编</option>
              <option value="ai" disabled={!settings.data?.llm_configured}>
                AI 研究报告
                {settings.data?.llm_configured ? "" : " · 模型未配置"}
              </option>
            </select>
            <button
              className="primary-button"
              disabled={busy || !review.chosen.length}
              onClick={() => approve.mutate()}
            >
              <FileCheck2 size={15} />
              {mode === "ai" ? "确认并调用模型" : "确认生成本地汇编"}
            </button>
          </div>
          {mode === "ai" && (
            <p className="notice">
              将已确认的证据发送至 {settings.data?.llm_model}
              ，最多调用一次，输出上限 3200 词元。
            </p>
          )}
        </>
      )}
      {extra && (
        <ResearchDialog title="补充专题摘录" close={() => setExtra(false)}>
          <div className="research-form">
            <label className="research-search">
              <Search size={15} />
              <input
                aria-label="查找补充摘录"
                value={q}
                maxLength={200}
                placeholder="搜索反驳、适用条件或原文"
                onChange={(e) => {
                  setQ(e.target.value);
                  setPage(1);
                }}
              />
            </label>
            <ErrorNotice error={clips.error || supplement.error} />
            {clips.data?.items.map((c) => (
              <article className="material-row" key={c.id}>
                <b>
                  {c.stance} · {c.title}
                </b>
                <blockquote>{c.quote}</blockquote>
                <button
                  className="secondary-button"
                  disabled={busy}
                  onClick={() => supplement.mutate(c.id)}
                >
                  纳入本次审阅
                </button>
              </article>
            ))}
            {clips.data?.total === 0 && <p>没有匹配的专题摘录</p>}
            {(clips.data?.total || 0) > 20 && (
              <div className="research-actions">
                <button disabled={page === 1} onClick={() => setPage(page - 1)}>
                  上一页
                </button>
                <span>{page}</span>
                <button
                  disabled={page * 20 >= (clips.data?.total || 0)}
                  onClick={() => setPage(page + 1)}
                >
                  下一页
                </button>
              </div>
            )}
          </div>
        </ResearchDialog>
      )}
    </section>
  );
}
