import { useContext, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Check,
  FolderInput,
  Inbox,
  RefreshCw,
  Undo2,
  X,
} from "lucide-react";
import { api, dateTime } from "../lib/api";
import { OverlayContext } from "../lib/overlayContext";
import {
  resultMessage,
  useBatch,
  useCollections,
  writeResearch,
} from "../lib/research";
import { Empty, ErrorNotice } from "../components/common";
import { QuickCollection, ResearchDialog } from "../components/ResearchTools";
import { PageTurn } from "./ResearchCollection";

const names = {
  match: "新匹配资料",
  body: "来源正文更新",
  card: "模型卡更新",
  metrics: "项目指标变化",
};
type Event = {
  id: string;
  article_id: string;
  title: string;
  kind: keyof typeof names;
  created_at: string;
  views: Record<string, string>;
  details: { before: unknown; after: unknown };
};
function observation(value: unknown, kind: Event["kind"]) {
  if (
    kind === "metrics" &&
    value &&
    typeof value === "object" &&
    "observed_at" in value &&
    "stars" in value &&
    "forks" in value
  )
    return `${value.stars} Stars · ${value.forks} Forks · ${dateTime(String(value.observed_at))}`;
  if (typeof value === "string") return value;
  return JSON.stringify(value, null, 2);
}
export default function ResearchInbox() {
  const [status, setStatus] = useState("open"),
    [kind, setKind] = useState(""),
    [page, setPage] = useState(1),
    [adding, setAdding] = useState<Event | null>(null),
    [target, setTarget] = useState(""),
    [notice, setNotice] = useState("");
  const client = useQueryClient(),
    overlay = useContext(OverlayContext),
    collections = useCollections(!!adding),
    batch = useBatch();
  const data = useQuery({
    queryKey: ["research-inbox", status, kind, page],
    queryFn: ({ signal }) =>
      api<{ items: Event[]; total: number }>(
        `/research/inbox?status=${status}&page=${page}${kind ? `&kind=${kind}` : ""}`,
        { signal },
      ),
    refetchInterval: 60000,
  });
  const refresh = () =>
    client.invalidateQueries({ queryKey: ["research-inbox"] });
  const scan = useMutation({
    mutationFn: () =>
      writeResearch<{ created: number; checked: number }>(
        "/inbox/scan",
        "POST",
      ),
    onSuccess: (r) => {
      setNotice(`已检查 ${r.checked} 个关注视图，新增 ${r.created} 条提醒`);
      return refresh();
    },
  });
  const act = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) =>
      writeResearch(`/inbox/${id}`, "PATCH", { status }),
    onSuccess: () => {
      setPage(1);
      return refresh();
    },
  });
  return (
    <>
      <Link className="text-link research-back" to="/">
        <ArrowLeft size={15} />
        技术推荐
      </Link>
      <section className="page-heading">
        <div>
          <div className="eyebrow">
            <Inbox size={16} />
            持续关注
          </div>
          <h1>研究收件箱</h1>
        </div>
        <button
          className="secondary-button"
          disabled={scan.isPending}
          onClick={() => scan.mutate()}
        >
          <RefreshCw size={15} />
          检查更新
        </button>
      </section>
      <div className="research-section-title">
        <div className="research-actions">
          {Object.entries({
            open: "待处理",
            handled: "已处理",
            ignored: "已忽略",
          }).map(([s, label]) => (
            <button
              key={s}
              className="secondary-button"
              aria-pressed={status === s}
              onClick={() => {
                setStatus(s);
                setPage(1);
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <select
          aria-label="提醒类型"
          value={kind}
          onChange={(e) => {
            setKind(e.target.value);
            setPage(1);
          }}
        >
          <option value="">全部变化</option>
          {Object.entries(names).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </div>
      {notice && <p role="status">{notice}</p>}
      <ErrorNotice error={data.error || scan.error || act.error} />
      {data.data?.items.map((r) => (
        <article className="material-row" key={r.id}>
          <div className="research-line">
            <b>{names[r.kind]}</b>
            <small>{Object.values(r.views).join(" · ")}</small>
            <small className="research-time">{dateTime(r.created_at)}</small>
          </div>
          <button
            className="article-title"
            onClick={() => overlay?.read(r.article_id)}
          >
            {r.title || "无标题资料"}
          </button>
          {r.kind !== "match" && (
            <details>
              <summary>查看前后观测</summary>
              <div className="evidence-pair">
                {(["before", "after"] as const).map((s, i) => (
                  <div key={s}>
                    <b>{i ? "本次观测" : "上次观测"}</b>
                    <pre>{observation(r.details[s], r.kind)}</pre>
                  </div>
                ))}
              </div>
            </details>
          )}
          <div className="research-actions">
            <button
              className="text-button"
              onClick={() => {
                setAdding(r);
                setTarget("");
              }}
            >
              <FolderInput size={15} />
              加入专题
            </button>
            {status === "open" ? (
              <>
                <button
                  className="text-button"
                  disabled={act.isPending}
                  onClick={() => act.mutate({ id: r.id, status: "handled" })}
                >
                  <Check size={15} />
                  标为已处理
                </button>
                <button
                  className="text-button"
                  disabled={act.isPending}
                  onClick={() => act.mutate({ id: r.id, status: "ignored" })}
                >
                  <X size={15} />
                  忽略
                </button>
              </>
            ) : (
              <button
                className="text-button"
                onClick={() => act.mutate({ id: r.id, status: "open" })}
              >
                <Undo2 size={15} />
                恢复待处理
              </button>
            )}
          </div>
        </article>
      ))}
      {data.data?.total === 0 && (
        <Empty
          title="暂无匹配提醒"
          detail="在资讯库、项目库或我的收藏打开保存视图，点击「持续关注」。后续匹配与来源变化将在这里显示。"
        />
      )}
      <PageTurn page={page} total={data.data?.total || 0} change={setPage} />
      {adding && (
        <ResearchDialog title="加入专题" close={() => setAdding(null)}>
          <div className="research-form">
            <strong>{adding.title}</strong>
            <label>
              目标专题
              <select
                value={target}
                onChange={(e) => setTarget(e.target.value)}
              >
                <option value="">选择专题</option>
                {collections.data?.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <QuickCollection onCreated={setTarget} />
            <ErrorNotice error={collections.error || batch.error} />
            <button
              className="primary-button"
              disabled={!target || batch.isPending}
              onClick={() =>
                batch.mutate(
                  {
                    action: "add",
                    collection_id: target,
                    ids: [adding.article_id],
                  },
                  {
                    onSuccess: (r) => {
                      setNotice(resultMessage(r));
                      setAdding(null);
                    },
                  },
                )
              }
            >
              加入所选资料
            </button>
          </div>
        </ResearchDialog>
      )}
    </>
  );
}
