import { useContext, useEffect, useState } from "react";
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRight,
  BookOpenText,
  FilePenLine,
  FilePlus2,
  FolderOpen,
  Pencil,
  Search,
  Trash2,
} from "lucide-react";
import { dateTime } from "../lib/api";
import { briefLabels } from "../lib/chineseSummary";
import {
  useCollectionPage,
  useSelection,
  writeResearch,
} from "../lib/research";
import { OverlayContext } from "../lib/overlayContext";
import {
  Empty,
  ErrorNotice,
  IconButton,
  sourceLabel,
} from "../components/common";
import {
  BatchBar,
  NameDialog,
  Pick,
  ResearchDialog,
} from "../components/ResearchTools";
import { MaterialEditor } from "../components/ResearchLibrary";
import { ClipShelf } from "../components/ResearchClips";
import { ReportComposer, ReportList } from "./ResearchReports";

export function PageTurn({
  page,
  total,
  change,
}: {
  page: number;
  total: number;
  change: (p: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / 20));
  return pages > 1 ? (
    <div className="pagination">
      <IconButton
        label="上一页"
        disabled={page <= 1}
        onClick={() => change(page - 1)}
      >
        <ArrowLeft size={16} />
      </IconButton>
      <span>
        第 {page} / {pages} 页
      </span>
      <IconButton
        label="下一页"
        disabled={page >= pages}
        onClick={() => change(page + 1)}
      >
        <ArrowRight size={16} />
      </IconButton>
    </div>
  ) : null;
}

export default function ResearchCollection() {
  const { id = "" } = useParams(),
    [params, setParams] = useSearchParams(),
    navigate = useNavigate(),
    client = useQueryClient();
  const overlay = useContext(OverlayContext);
  const q = params.get("q") || "",
    page = Math.max(1, Number(params.get("page")) || 1);
  const data = useCollectionPage(id, q, page),
    detail = data.data;
  const selection = useSelection(detail?.items.map((i) => i.id) || []);
  const [dialog, setDialog] = useState<"rename" | "delete" | "report" | null>(
      null,
    ),
    [editing, setEditing] = useState<string | null>(null);
  function change(key: string, value: string) {
    const next = new URLSearchParams(params);
    next.delete("sel");
    if (key !== "page") next.delete("page");
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  }
  useEffect(() => {
    if (!detail) return;
    const last = Math.max(1, Math.ceil(detail.total / 20));
    if (page > last)
      setParams(
        (p) => {
          const n = new URLSearchParams(p);
          n.set("page", String(last));
          n.delete("sel");
          return n;
        },
        { replace: true },
      );
  }, [detail, page, setParams]);
  return (
    <>
      <Link className="text-link research-back" to="/favorites">
        <ArrowLeft size={15} />
        我的收藏
      </Link>
      <section className="page-heading">
        <div>
          <div className="eyebrow">
            <FolderOpen size={15} />
            研究专题
          </div>
          <h1>{detail?.collection.name || "专题资料"}</h1>
          <p>
            {detail
              ? `更新于 ${dateTime(detail.collection.updated_at)}`
              : "正在读取专题"}
          </p>
        </div>
        <div className="heading-actions">
          <IconButton
            label="重命名专题"
            disabled={!detail}
            onClick={() => setDialog("rename")}
          >
            <Pencil size={16} />
          </IconButton>
          <IconButton
            label="删除专题"
            disabled={!detail}
            onClick={() => setDialog("delete")}
          >
            <Trash2 size={16} />
          </IconButton>
          <button
            className="primary-button"
            disabled={!detail}
            onClick={() => setDialog("report")}
          >
            <FilePlus2 size={16} />
            生成研究报告
          </button>
        </div>
      </section>
      <ErrorNotice error={data.error} />
      <div className="research-columns">
        <section>
          <div className="research-section-title">
            <h2>
              专题资料 <small>{detail?.total ?? "—"}</small>
            </h2>
            <label className="research-search">
              <Search size={16} />
              <input
                aria-label="检索专题资料"
                value={q}
                maxLength={200}
                onChange={(e) => change("q", e.target.value)}
                placeholder="标题、笔记或个人标签"
              />
            </label>
          </div>
          <BatchBar selection={selection} collectionId={id} />
          {detail?.items.map((item) => (
            <article className="material-row" key={item.id}>
              <div className="research-line">
                <Pick
                  selection={selection}
                  id={item.id}
                  title={item.title_zh || item.title || item.id}
                />
                <small>{sourceLabel(item.source)}</small>
                <small className="research-time">
                  {dateTime(
                    [item.added_at, item.annotated_at || ""].sort().at(-1)!,
                  )}
                </small>
              </div>
              <button
                className="article-title"
                onClick={() => overlay?.read(item.id)}
              >
                {item.title_zh || item.title || "无标题资料"}
              </button>
              {(item.summary_zh || (item.brief_text && item.brief_kind)) && (
                <p className="article-preview">
                  {item.summary_zh ||
                    `${briefLabels[item.brief_kind!]} · ${item.brief_text}`}
                </p>
              )}
              {item.note && (
                <p className="material-note">
                  <FilePenLine size={15} />
                  {item.note}
                </p>
              )}
              <div className="research-line">
                {item.tags.map((tag) => (
                  <button
                    className="subtle-tag"
                    key={tag}
                    onClick={() => change("q", tag)}
                  >
                    {tag}
                  </button>
                ))}
                <button
                  className="text-button"
                  onClick={() => setEditing(item.id)}
                >
                  <Pencil size={14} />
                  编辑笔记
                </button>
                <button
                  className="text-button"
                  onClick={() => overlay?.read(item.id)}
                >
                  <BookOpenText size={15} />
                  阅读资料
                </button>
              </div>
            </article>
          ))}
          {detail?.total === 0 && (
            <Empty
              title={q ? "没有匹配的资料" : "专题暂无资料"}
              detail={
                q
                  ? undefined
                  : "在资讯库、项目库或收藏列表中勾选资料，点击「加入专题」。"
              }
            />
          )}
          <PageTurn
            page={page}
            total={detail?.total || 0}
            change={(p) => change("page", String(p))}
          />
          <ClipShelf key={id} collectionId={id} />
        </section>
        <aside className="report-shelf">
          <h2>专题报告</h2>
          <ReportList collectionId={id} />
        </aside>
      </div>
      {editing && (
        <ResearchDialog title="编辑研究资料" close={() => setEditing(null)}>
          <MaterialEditor id={editing} />
        </ResearchDialog>
      )}
      {dialog === "report" && (
        <ReportComposer
          collectionId={id}
          selected={
            detail?.items.filter((i) => selection.ids.includes(i.id)) || []
          }
          close={() => setDialog(null)}
        />
      )}
      {detail && (dialog === "rename" || dialog === "delete") && (
        <NameDialog
          title={dialog === "rename" ? "重命名专题" : "删除专题"}
          initial={detail.collection.name}
          remove={dialog === "delete"}
          close={() => setDialog(null)}
          description={
            dialog === "delete"
              ? `删除「${detail.collection.name}」及其成员关系？资料、笔记及已保存的报告将保留。`
              : undefined
          }
          submit={async (name) => {
            if (dialog === "delete") {
              await writeResearch(`/collections/${id}`, "DELETE");
              navigate("/favorites", { replace: true });
            } else await writeResearch(`/collections/${id}`, "PATCH", { name });
            await Promise.all([
              client.invalidateQueries({ queryKey: ["research-collections"] }),
              client.invalidateQueries({
                queryKey: ["research-collection", id],
              }),
              client.invalidateQueries({ queryKey: ["research-material"] }),
              client.invalidateQueries({ queryKey: ["research-reports"] }),
            ]);
          }}
        />
      )}
    </>
  );
}
