import { useContext, useState } from "react";
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Markdown from "react-markdown";
import {
  ArrowLeft,
  ArrowRight,
  BookOpenText,
  Download,
  FilePenLine,
  FileText,
  RotateCcw,
  Save,
  Search,
  Square,
  X,
} from "lucide-react";
import { api, dateTime } from "../lib/api";
import { EvidenceReview, PassageLink } from "../components/ReportReview";
import { ReportHistory } from "../components/ReportHistory";
import {
  useCollectionPage,
  writeResearch,
  type Evidence,
  type Material,
  type Report,
  type ReportDetail,
} from "../lib/research";
import { OverlayContext } from "../lib/overlayContext";
import {
  Empty,
  ErrorNotice,
  IconButton,
  sourceLabel,
} from "../components/common";
import { ResearchDialog } from "../components/ResearchTools";
import { SourceLink } from "./ResearchCompare";

const statusNames: Record<string, string> = {
  review: "待审阅",
  queued: "已提交",
  running: "执行中",
  succeeded: "已完成",
  failed: "失败",
  cancelled: "已取消",
};
const active = (status?: string) => status === "queued" || status === "running";
const kindName = (mode: Report["mode"]) =>
  mode === "ai" ? "AI 研究报告" : "结构化资料汇编";

export function ReportComposer({
  collectionId,
  selected,
  close,
}: {
  collectionId: string;
  selected: Material[];
  close: () => void;
}) {
  const [chosen, setChosen] = useState(
    () => new Map(selected.map((r) => [r.id, r.title_zh || r.title || r.id])),
  );
  const [q, setQ] = useState(""),
    [page, setPage] = useState(1),
    [question, setQuestion] = useState(""),
    [focus, setFocus] = useState("证据与局限");
  const catalog = useCollectionPage(collectionId, q, page),
    client = useQueryClient(),
    navigate = useNavigate();
  const create = useMutation({
    mutationFn: () =>
      writeResearch<{ id: string }>(
        `/collections/${collectionId}/report-drafts`,
        "POST",
        { ids: [...chosen.keys()], question: question.trim(), focus },
      ),
    onSuccess: (r) => {
      void client.invalidateQueries({ queryKey: ["research-reports"] });
      navigate(`/favorites/reports/${r.id}`);
    },
  });
  function toggle(id: string, title: string) {
    setChosen((prev) => {
      const next = new Map(prev);
      if (next.has(id)) next.delete(id);
      else if (next.size < 8) next.set(id, title);
      return next;
    });
  }
  return (
    <ResearchDialog
      title="生成研究报告"
      close={close}
      description="本次固定所选资料及其个人笔记。"
    >
      <form
        className="research-form"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate();
        }}
      >
        <label>
          研究问题
          <input
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            maxLength={500}
            required
            placeholder="这些方法有哪些可复核的证据？"
          />
        </label>
        <div className="research-form-pair">
          <label>
            报告侧重点
            <select value={focus} onChange={(e) => setFocus(e.target.value)}>
              {["证据与局限", "技术路线", "应用条件"].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
        </div>
        <div className="research-section-title">
          <strong>
            参与资料 <small>{chosen.size} / 8</small>
          </strong>
          <label className="research-search">
            <Search size={15} />
            <input
              aria-label="查找报告资料"
              placeholder="查找专题内资料"
              value={q}
              maxLength={200}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }}
            />
          </label>
        </div>
        <div className="report-choices">
          {catalog.data?.items.map((r) => (
            <label key={r.id}>
              <input
                type="checkbox"
                checked={chosen.has(r.id)}
                disabled={!chosen.has(r.id) && chosen.size >= 8}
                onChange={() => toggle(r.id, r.title_zh || r.title || r.id)}
              />
              <span>{r.title_zh || r.title || "无标题资料"}</span>
            </label>
          ))}
          {catalog.data?.items.length === 0 && (
            <p className="muted">没有匹配的资料</p>
          )}
        </div>
        {(catalog.data?.total || 0) > 20 && (
          <div className="research-line">
            <IconButton
              type="button"
              label="上一页资料"
              disabled={page <= 1}
              onClick={() => setPage(page - 1)}
            >
              <ArrowLeft size={14} />
            </IconButton>
            <small>第 {page} 页</small>
            <IconButton
              type="button"
              label="下一页资料"
              disabled={page * 20 >= (catalog.data?.total || 0)}
              onClick={() => setPage(page + 1)}
            >
              <ArrowRight size={14} />
            </IconButton>
          </div>
        )}
        {chosen.size > 0 && (
          <div className="chosen-materials">
            {[...chosen].map(([id, title]) => (
              <button
                type="button"
                key={id}
                title={title}
                onClick={() => toggle(id, title)}
              >
                <span>{title}</span>
                <X size={13} />
              </button>
            ))}
          </div>
        )}
        <ErrorNotice error={catalog.error || create.error} />
        <button
          className="primary-button"
          disabled={
            create.isPending ||
            !question.trim() ||
            chosen.size < 1 ||
            chosen.size > 8
          }
        >
          整理证据并审阅
        </button>
      </form>
    </ResearchDialog>
  );
}

export function ReportList({ collectionId }: { collectionId?: string }) {
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: ["research-reports", collectionId || "all", page],
    queryFn: ({ signal }) =>
      api<{ items: Report[]; total: number }>(
        `/research/reports?${new URLSearchParams({ page: String(page), ...(collectionId ? { collection_id: collectionId } : {}) })}`,
        { signal },
      ),
    refetchInterval: (q) =>
      q.state.data?.items.some((r) => active(r.status)) ? 1500 : false,
  });
  return (
    <>
      <ErrorNotice error={query.error} />
      {query.data?.items.map((r) => (
        <Link
          className="report-list-row"
          to={`/favorites/reports/${r.id}`}
          key={r.id}
        >
          <FileText size={17} />
          <span>
            <strong>{r.question}</strong>
            <small>
              {kindName(r.mode)} · {statusNames[r.status]} · {r.input_count}{" "}
              条资料
            </small>
            <small>{dateTime(r.updated_at)}</small>
          </span>
        </Link>
      ))}
      {query.isPending && <p>正在读取报告…</p>}
      {query.data?.total === 0 && <p className="muted">暂无报告</p>}
      {(query.data?.total || 0) > 20 && (
        <div className="research-line">
          <IconButton
            label="上一页报告"
            disabled={page === 1}
            onClick={() => setPage(page - 1)}
          >
            <ArrowLeft size={15} />
          </IconButton>
          <small>第 {page} 页</small>
          <IconButton
            label="下一页报告"
            disabled={page * 20 >= (query.data?.total || 0)}
            onClick={() => setPage(page + 1)}
          >
            <ArrowRight size={15} />
          </IconButton>
        </div>
      )}
    </>
  );
}

export function ReportArchive() {
  return (
    <>
      <Link className="text-link research-back" to="/favorites">
        <ArrowLeft size={15} />
        我的收藏
      </Link>
      <section className="page-heading">
        <div>
          <div className="eyebrow">个人研究</div>
          <h1>研究报告</h1>
        </div>
      </section>
      <ReportList />
    </>
  );
}

function Snapshot({
  item,
  index,
  close,
}: {
  item: Evidence;
  index: number;
  close: () => void;
}) {
  const overlay = useContext(OverlayContext);
  return (
    <section className="snapshot-sheet" aria-label="固定输入版本">
      <div className="research-section-title">
        <h2>固定输入 [S{index}]</h2>
        <IconButton label="关闭固定输入" onClick={close}>
          <X size={16} />
        </IconButton>
      </div>
      <h3>{item.title}</h3>
      <p>
        {sourceLabel(item.source)} · {item.kind}
      </p>
      <dl>
        <dt>输入指纹</dt>
        <dd>
          <code>{item.version}</code>
        </dd>
        <dt>阅读版本</dt>
        <dd>
          <code>{item.reading_revision}</code>
        </dd>
      </dl>
      <div className="research-actions">
        <SourceLink url={item.url} />
        <PassageLink item={item} />
        <button className="text-button" onClick={() => overlay?.read(item.id)}>
          <BookOpenText size={15} />
          阅读当前资料
        </button>
      </div>
      {item.anchor && (
        <p>
          <b>{item.anchor.label}</b>
          {item.anchor.stance && ` · ${item.anchor.stance}`}
        </p>
      )}
      {Object.entries(item.fields).map(([k, v]) => (
        <div className="snapshot-field" key={k}>
          <b>{k}</b>
          <p>{v || "未知"}</p>
        </div>
      ))}
      {[
        ["来源正文摘录", item.excerpt],
        ["已有中文摘要", item.summary],
        ["已有分析", item.analysis],
        ["个人笔记", item.note],
        ["个人标签", item.tags.join("、")],
      ]
        .filter(([, v]) => v || !item.anchor)
        .map(([k, v]) => (
          <div className="snapshot-field" key={k}>
            <b>{k}</b>
            <p>{v || "未记录"}</p>
          </div>
        ))}
    </section>
  );
}

function ReportBody({
  report,
  onCite,
  selectRevision,
}: {
  report: ReportDetail;
  onCite: (n: number) => void;
  selectRevision: (n: number, saved?: boolean) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null),
    [revision, setRevision] = useState(""),
    [notice, setNotice] = useState("");
  const client = useQueryClient();
  const [adopt, setAdopt] = useState<Record<number, string>>({});
  const latest = report.revision === report.revisions[0]?.number;
  const save = useMutation({
    mutationFn: () =>
      writeResearch<{ updated_at: string; revision: number }>(
        `/reports/${report.id}`,
        "PATCH",
        {
          markdown: draft,
          expected_updated_at: revision,
          adopt,
        },
      ),
    onSuccess: async (r) => {
      setDraft(null);
      setAdopt({});
      await Promise.all([
        client.invalidateQueries({ queryKey: ["research-report", report.id] }),
        client.invalidateQueries({ queryKey: ["research-reports"] }),
        client.invalidateQueries({
          queryKey: ["research-report-state", report.id],
        }),
      ]);
      selectRevision(r.revision, true);
    },
  });
  const references = report.inputs
    .map((_, i) => `[S${i + 1}]: #source-${i + 1}`)
    .join("\n");
  const generatedTitle = `# ${report.question}\n\n${kindName(report.mode)} · ${report.focus}\n\n`;
  const readingText = report.markdown.startsWith(generatedTitle)
    ? report.markdown.slice(generatedTitle.length)
    : report.markdown;
  return (
    <>
      <ReportHistory
        report={report}
        select={selectRevision}
        onRevise={(indexes) => {
          setAdopt(indexes);
          setDraft(report.markdown);
          setRevision(report.updated_at);
          setNotice("");
        }}
      />
      <section className="report-paper">
        <div className="research-section-title">
          <h2>报告正文</h2>
          <div className="research-actions">
            {draft === null ? (
              <>
                {latest && (
                  <button
                    className="text-button"
                    onClick={() => {
                      setDraft(report.markdown);
                      setAdopt({});
                      setRevision(report.updated_at);
                      setNotice("");
                    }}
                  >
                    <FilePenLine size={15} />
                    编辑结论
                  </button>
                )}
                <a
                  className="text-link"
                  download
                  href={`/api/research/reports/${report.id}/markdown?revision=${report.revision}`}
                >
                  <Download size={15} />
                  导出 Markdown
                </a>
              </>
            ) : (
              <>
                <button className="text-button" onClick={() => setDraft(null)}>
                  取消编辑
                </button>
                <button
                  className="primary-button"
                  disabled={save.isPending || !draft.trim()}
                  onClick={() => save.mutate()}
                >
                  <Save size={15} />
                  保存结论
                </button>
              </>
            )}
          </div>
        </div>
        <ErrorNotice error={save.error} />
        {notice && <small role="status">{notice}</small>}
        {draft !== null ? (
          <textarea
            aria-label="报告 Markdown"
            className="markdown-editor"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            maxLength={100000}
          />
        ) : (
          <article className="markdown-body">
            <Markdown
              skipHtml
              components={{
                img: () => null,
                a: ({ href, children }) => {
                  const ref = /^#source-(\d+)$/.exec(href || "");
                  if (ref)
                    return (
                      <button
                        className="cite-link"
                        aria-label={`检查引用 S${ref[1]}`}
                        onClick={() => onCite(Number(ref[1]))}
                      >
                        [{children}]
                      </button>
                    );
                  return href && /^https?:\/\//i.test(href) ? (
                    <a href={href} rel="noreferrer" target="_blank">
                      {children}
                    </a>
                  ) : (
                    <span>{children}</span>
                  );
                },
              }}
            >
              {readingText + "\n\n" + references}
            </Markdown>
          </article>
        )}
      </section>
    </>
  );
}

export default function ReportReading() {
  const [saved, setSaved] = useState(false);
  const { id = "" } = useParams(),
    [params, setParams] = useSearchParams(),
    client = useQueryClient();
  const state = useQuery({
    queryKey: ["research-report-state", id],
    queryFn: ({ signal }) =>
      api<Report>(`/research/reports/${id}?view=state`, { signal }),
    refetchInterval: (q) => (active(q.state.data?.status) ? 700 : false),
  });
  const status = state.data?.status;
  const version = params.get("revision") || "";
  const body = useQuery({
    queryKey: ["research-report", id, version],
    queryFn: ({ signal }) =>
      api<ReportDetail>(
        `/research/reports/${id}${version ? `?revision=${encodeURIComponent(version)}` : ""}`,
        { signal },
      ),
    enabled: !!status && !active(status) && status !== "review",
  });
  const action = useMutation({
    mutationFn: (kind: "retry" | "cancel") =>
      writeResearch(`/reports/${id}/${kind}`, "POST"),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ["research-report-state", id] }),
        client.invalidateQueries({ queryKey: ["research-report", id] }),
        client.invalidateQueries({ queryKey: ["research-reports"] }),
      ]);
    },
  });
  const report = state.data,
    index = Number(params.get("cite")),
    pinned = body.data?.inputs[index - 1];
  function cite(n: number) {
    const next = new URLSearchParams(params);
    if (n) next.set("cite", String(n));
    else next.delete("cite");
    if (body.data?.revision) next.set("revision", String(body.data.revision));
    setParams(next);
    requestAnimationFrame(() =>
      document
        .querySelector(".snapshot-sheet")
        ?.scrollIntoView({ block: "nearest" }),
    );
  }
  return (
    <>
      <Link
        className="text-link research-back"
        to={
          report?.collection_id
            ? `/favorites/collections/${report.collection_id}`
            : "/favorites/reports"
        }
      >
        <ArrowLeft size={15} />
        {report?.collection_id ? "返回研究专题" : "报告列表"}
      </Link>
      <section className="page-heading">
        <div>
          <div className="eyebrow">
            {report ? kindName(report.mode) : "专题报告"}
          </div>
          <h1>{report?.question || "研究报告"}</h1>
          {report && (
            <p>
              {report.focus} · {body.data?.input_count ?? report.input_count}{" "}
              项固定输入 · {dateTime(report.created_at)}
            </p>
          )}
        </div>
      </section>
      <ErrorNotice error={state.error || body.error || action.error} />
      {saved && <p role="status">研究结论已保存</p>}
      {report && (
        <div className="report-state" role="status">
          <strong>{statusNames[report.status]}</strong>
          <span>
            {report.step === statusNames[report.status]
              ? dateTime(report.updated_at)
              : report.step}
          </span>
          {report.error && <span className="inline-error">{report.error}</span>}
          {(active(status) || status === "review") && (
            <button
              className="secondary-button"
              disabled={action.isPending}
              onClick={() => action.mutate("cancel")}
            >
              <Square size={14} />
              {status === "review" ? "暂停审阅" : "取消执行"}
            </button>
          )}
          {(status === "failed" || status === "cancelled") && (
            <button
              className="secondary-button"
              disabled={action.isPending}
              onClick={() => action.mutate("retry")}
            >
              <RotateCcw size={15} />
              {report.step === "审阅已暂停"
                ? "继续审阅"
                : report.mode === "ai"
                  ? "重新调用模型"
                  : "使用固定输入重试"}
            </button>
          )}
        </div>
      )}
      {!report && !state.error && <Empty title="读取报告状态" busy />}
      {report && status === "review" && <EvidenceReview report={report} />}
      {body.data && !active(status) && status !== "review" && (
        <div className="research-columns report-layout">
          <div>
            {status === "succeeded" && (
              <ReportBody
                key={`${id}-${body.data.revision}`}
                report={body.data}
                onCite={cite}
                selectRevision={(n, saved = false) => {
                  setSaved(saved);
                  setParams({ revision: String(n) });
                }}
              />
            )}
            <details className="detail-section">
              <summary>执行记录 · {body.data.attempts.length} 次</summary>
              {body.data.attempts.map((a, i) => (
                <p key={i}>
                  {dateTime(a.started_at)} ·{" "}
                  {a.model
                    ? `${a.model} · 输入 ${a.input_tokens ?? "未知"} / 输出 ${a.output_tokens ?? "未知"} 词元`
                    : "本地汇编"}
                </p>
              ))}
            </details>
          </div>
          <aside className="report-shelf">
            <h2>引用资料</h2>
            {body.data.inputs.map((r, i) => (
              <button
                key={r.version}
                className="citation-row"
                onClick={() => cite(i + 1)}
                aria-pressed={index === i + 1}
              >
                <b>S{i + 1}</b>
                <span>
                  {r.title}
                  <small>
                    {r.anchor?.stance ||
                      r.anchor?.label ||
                      sourceLabel(r.source)}{" "}
                    · {r.version.slice(0, 10)}
                  </small>
                </span>
              </button>
            ))}
            {pinned && (
              <Snapshot item={pinned} index={index} close={() => cite(0)} />
            )}
          </aside>
        </div>
      )}
    </>
  );
}
