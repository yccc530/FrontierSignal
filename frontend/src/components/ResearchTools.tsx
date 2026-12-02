import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import {
  BookmarkPlus,
  Bell,
  CheckCheck,
  Columns3,
  FolderInput,
  FolderMinus,
  Layers,
  Pencil,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { api } from "../lib/api";
import {
  listParams,
  resultMessage,
  useBatch,
  useCollections,
  writeResearch,
  type Scope,
  type SavedView,
  type Selection,
} from "../lib/research";
import { ErrorNotice, IconButton } from "./common";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "./ui/dialog";

export function ResearchDialog({
  title,
  description,
  close,
  children,
}: {
  title: string;
  description?: string;
  close: () => void;
  children: ReactNode;
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        className="research-dialog"
        {...(description ? {} : { "aria-describedby": undefined })}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}
export function NameDialog({
  title,
  initial = "",
  remove = false,
  description,
  close,
  submit,
}: {
  title: string;
  initial?: string;
  remove?: boolean;
  description?: string;
  close: () => void;
  submit: (name: string) => Promise<unknown>;
}) {
  const [name, setName] = useState(initial);
  const mutation = useMutation({ mutationFn: submit, onSuccess: close });
  return (
    <ResearchDialog title={title} close={close} description={description}>
      <form
        className="research-form"
        onSubmit={(e) => {
          e.preventDefault();
          mutation.mutate(name.trim());
        }}
      >
        {!remove && (
          <label>
            名称
            <input
              autoFocus
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </label>
        )}
        <ErrorNotice error={mutation.error} />
        <div className="research-actions">
          <button type="button" className="secondary-button" onClick={close}>
            取消
          </button>
          <button
            className="primary-button"
            disabled={mutation.isPending || !name.trim()}
          >
            {remove ? "确认删除" : "保存"}
          </button>
        </div>
      </form>
    </ResearchDialog>
  );
}

const keys: Record<string, string> = {
  q: "搜索",
  read: "阅读",
  favorite: "收藏",
  sort: "排序",
  pool: "项目范围",
  technical: "技术筛选",
  content_type: "类型",
  has_summary: "中文摘要",
  summary_scope: "摘要依据",
  source: "信源",
  publisher: "团队",
  topic: "主题",
  category: "分类",
  status: "处理",
  days: "最近天数",
  from: "起始",
  to: "截止",
  personal: "笔记或标签",
};
const terms: Record<string, string> = {
  true: "是",
  false: "否",
  models: "模型",
  tools: "工具",
  projects: "项目",
  workflows: "工作流",
  papers: "论文",
  datasets: "数据集",
  rising: "增长异动",
  new: "新项目",
  infrastructure: "常用基础设施",
  all: "全部",
  recommended: "增长动量",
  published: "时间倒序",
  oldest: "最早优先",
  collected: "采集时间",
  score: "重要性",
  technical: "技术相关性",
  citations: "被引次数",
  downloads: "下载量",
  likes: "喜欢数",
  comments: "评论数",
  pending: "待分析",
  analyzed: "已分析",
  failed: "失败",
  filtered: "已过滤",
  growth24: "24h 净增",
  growth7: "7d 净增",
  updated: "最近更新",
  stars: "累计 Stars",
};
export function SavedViews({
  scope,
  labels = {},
}: {
  scope: Scope;
  labels?: Record<string, string>;
}) {
  const [params, setParams] = useSearchParams(),
    client = useQueryClient();
  const views = useQuery({
    queryKey: ["research-views", scope],
    queryFn: ({ signal }) =>
      api<SavedView[]>(`/research/views?scope=${scope}`, { signal }),
  });
  const rows = Array.isArray(views.data) ? views.data : [];
  const active = rows.find((v) => v.id === params.get("saved"));
  const watches = useQuery({
    queryKey: ["research-watches"],
    queryFn: ({ signal }) =>
      api<{ view_id: string }[]>("/research/watches", { signal }),
    enabled: !!active,
  });
  const following = watches.data?.some((w) => w.view_id === active?.id);
  const watch = useMutation({
    mutationFn: () =>
      writeResearch(
        `/views/${active!.id}/watch`,
        following ? "DELETE" : "PUT",
        following
          ? undefined
          : {
              timezone:
                Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
            },
      ),
    onSuccess: () =>
      client.invalidateQueries({ queryKey: ["research-watches"] }),
  });
  const filters = Object.fromEntries(
    [...listParams(params)].filter(([k, v]) => keys[k] && v),
  );
  const dirty =
    active &&
    (Object.keys(active.filters).length !== Object.keys(filters).length ||
      Object.entries(filters).some(([k, v]) => active.filters[k] !== v));
  const [dialog, setDialog] = useState<"new" | "rename" | "delete" | null>(
    null,
  );
  const apply = (view?: SavedView) =>
    setParams(view ? { ...view.filters, saved: view.id } : {});
  const update = useMutation({
    mutationFn: () =>
      writeResearch(`/views/${active!.id}`, "PATCH", { filters }),
    onSuccess: () =>
      client.invalidateQueries({ queryKey: ["research-views", scope] }),
  });
  return (
    <section className="saved-views" aria-label="保存的筛选视图">
      <div className="research-line">
        <Layers size={17} />
        <select
          aria-label="保存的视图"
          value={active?.id || ""}
          onChange={(e) => apply(rows.find((v) => v.id === e.target.value))}
        >
          <option value="">
            {Object.keys(filters).length ? "自定义筛选" : "默认视图"}
          </option>
          {rows.map((v) => (
            <option value={v.id} key={v.id}>
              {v.name}
            </option>
          ))}
        </select>
        <IconButton label="保存当前筛选为视图" onClick={() => setDialog("new")}>
          <Plus size={16} />
        </IconButton>
        {active && (
          <>
            <button
              className="text-button"
              aria-pressed={!!following}
              disabled={watch.isPending || !watches.data || !!dirty}
              onClick={() => watch.mutate()}
            >
              <Bell size={15} />
              {following ? "已持续关注" : "持续关注"}
            </button>
            <IconButton label="重命名视图" onClick={() => setDialog("rename")}>
              <Pencil size={15} />
            </IconButton>
            <IconButton label="删除视图" onClick={() => setDialog("delete")}>
              <Trash2 size={15} />
            </IconButton>
          </>
        )}
        {dirty && (
          <button className="text-button" onClick={() => apply(active)}>
            已修改 · 恢复视图
          </button>
        )}
        <span className="research-divider" />
        {Object.entries(filters).map(([key, v]) => (
          <span key={key} className="subtle-tag">
            {keys[key]} ·{" "}
            {key === "read"
              ? v === "true"
                ? "已读"
                : "未读"
              : labels[v] || terms[v] || v}
          </span>
        ))}
        {!Object.keys(filters).length && (
          <small className="muted">
            {scope === "projects"
              ? "增长异动 · 增长动量优先"
              : scope === "favorites"
                ? "全部收藏"
                : "技术内容 · 最新优先"}
          </small>
        )}
      </div>
      {dirty && (
        <button
          className="text-button"
          disabled={update.isPending}
          onClick={() => update.mutate()}
        >
          更新当前视图
        </button>
      )}
      <ErrorNotice
        error={views.error || update.error || watch.error || watches.error}
      />
      {dialog && (
        <NameDialog
          title={
            dialog === "new"
              ? "保存筛选视图"
              : dialog === "rename"
                ? "重命名视图"
                : "删除筛选视图"
          }
          initial={dialog === "new" ? "" : active?.name}
          remove={dialog === "delete"}
          description={
            dialog === "delete"
              ? `删除「${active?.name}」？当前筛选条件会保留。`
              : undefined
          }
          close={() => setDialog(null)}
          submit={async (name) => {
            if (dialog === "delete") {
              await writeResearch(`/views/${active!.id}`, "DELETE");
              const next = new URLSearchParams(params);
              next.delete("saved");
              setParams(next, { replace: true });
            } else if (dialog === "rename")
              await writeResearch(`/views/${active!.id}`, "PATCH", { name });
            else
              apply(
                await writeResearch<SavedView>("/views", "POST", {
                  scope,
                  name,
                  filters,
                }),
              );
            await client.invalidateQueries({
              queryKey: ["research-views", scope],
            });
          }}
        />
      )}
    </section>
  );
}

export function Pick({
  selection,
  id,
  title,
}: {
  selection: Selection;
  id: string;
  title: string;
}) {
  return (
    <input
      className="research-check"
      type="checkbox"
      aria-label={`选择 ${title}`}
      checked={selection.ids.includes(id)}
      disabled={!selection.available.includes(id) || (selection.ids.length>=100 && !selection.ids.includes(id))}
      onChange={() => selection.toggle(id)}
    />
  );
}
export function BatchBar({
  selection,
  collectionId,
  children,
  loaded = false,
}: {
  selection: Selection;
  collectionId?: string;
  children?: ReactNode;
  loaded?: boolean;
}) {
  const batch = useBatch(),
    [target, setTarget] = useState(""),
    [adding, setAdding] = useState(false);
  const collections = useCollections(adding);
  const [notice, setNotice] = useState("");
  const selected = selection.ids.length;
  function run(action: "read" | "favorite" | "add" | "remove", group?: string) {
    setNotice("");
    batch.mutate(
      { ids: selection.ids, action, collection_id: group },
      {
        onSuccess: (r) => {
          setNotice(resultMessage(r));
          setAdding(false);
        },
      },
    );
  }
  return (
    <div className="batch-bar">
      <div className="research-line">
        <label className="research-pick">
          <input
            type="checkbox"
            aria-label={loaded ? "选择已载入资料" : "选择当前页"}
            title={selection.available.length>100 ? "每批最多选择 100 条，请逐条勾选" : undefined}
            ref={(e) => {
              if (e) e.indeterminate = selected > 0 && !selection.all;
            }}
            checked={selection.all}
            disabled={!selection.available.length || selection.available.length>100 || batch.isPending}
            onChange={() =>
              selection.set(selection.all ? [] : selection.available)
            }
          />
          {loaded ? (selection.available.length>100 ? "每批上限 100 条" : "已载入") : "本页"}
        </label>
        <span className="selection-count">已选 {selected} 条</span>
        {selected > 0 && (
          <>
            <IconButton label="清空选择" onClick={() => selection.set([])}>
              <X size={14} />
            </IconButton>
            <button
              className="text-button"
              disabled={batch.isPending}
              onClick={() => run("read")}
            >
              <CheckCheck size={15} />
              标为已读
            </button>
            <button
              className="text-button"
              disabled={batch.isPending}
              onClick={() => run("favorite")}
            >
              <BookmarkPlus size={15} />
              收藏所选
            </button>
            <button
              className="text-button"
              disabled={batch.isPending}
              onClick={() => {
                setTarget("");
                setAdding(true);
              }}
            >
              <FolderInput size={15} />
              加入专题
            </button>
            {collectionId && (
              <IconButton
                label="移出当前专题"
                disabled={batch.isPending}
                onClick={() => run("remove", collectionId)}
              >
                <FolderMinus size={16} />
              </IconButton>
            )}
          </>
        )}
        {selected >= 2 && selected <= 4 ? (
          <Link className="secondary-button" to={selection.compare}>
            <Columns3 size={15} />
            对比 {selected} 条
          </Link>
        ) : (
          <span className="muted research-hint">对比需选 2–4 条</span>
        )}
        {children}
      </div>
      {notice && <small role="status">{notice}</small>}
      <ErrorNotice error={batch.error} />
      {adding && (
        <ResearchDialog
          title="加入专题"
          close={() => setAdding(false)}
          description={`已选 ${selected} 条资料`}
        >
          <div className="research-form">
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
              disabled={!target || batch.isPending || !selected}
              onClick={() => run("add", target)}
            >
              加入所选资料
            </button>
          </div>
        </ResearchDialog>
      )}
    </div>
  );
}

export function QuickCollection({
  onCreated,
}: {
  onCreated: (key: string) => void;
}) {
  const [name, setName] = useState("");
  const client = useQueryClient();
  const create = useMutation({
    mutationFn: () =>
      writeResearch<{ id: string }>("/collections", "POST", {
        name: name.trim(),
      }),
    onSuccess: async (r) => {
      await client.invalidateQueries({ queryKey: ["research-collections"] });
      setName("");
      onCreated(r.id);
    },
  });
  return (
    <div>
      <div className="research-line">
        <input
          value={name}
          maxLength={80}
          aria-label="新专题名称"
          placeholder="新专题名称"
          onChange={(e) => setName(e.target.value)}
        />
        <button
          className="secondary-button"
          disabled={!name.trim() || create.isPending}
          onClick={() => create.mutate()}
          type="button"
        >
          <Plus size={15} />
          新建专题
        </button>
      </div>
      <ErrorNotice error={create.error} />
    </div>
  );
}
