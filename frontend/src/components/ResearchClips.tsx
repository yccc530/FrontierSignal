import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRight,
  BookOpenText,
  Pencil,
  Quote,
  Search,
} from "lucide-react";
import { api, dateTime } from "../lib/api";
import { useCollections, writeResearch } from "../lib/research";
import { ErrorNotice, IconButton } from "./common";
import { ResearchDialog, QuickCollection } from "./ResearchTools";

type RangeAnchor = { start: number; end: number };
type Clip = RangeAnchor & {
  id: string;
  title: string;
  edition_id: string;
  quote: string;
  note: string;
  stance: string;
  created_at: string;
};
export function EditionDialog({
  id,
  anchor,
  close,
}: {
  id: string;
  anchor: RangeAnchor;
  close: () => void;
}) {
  const edition = useQuery({
    queryKey: ["research-edition", id],
    queryFn: ({ signal }) =>
      api<{ title: string; body: string; reading_revision: string }>(
        `/research/editions/${id}`,
        { signal },
      ),
    staleTime: Infinity,
  });
  const mark = useRef<HTMLElement>(null);
  useEffect(() => {
    mark.current?.scrollIntoView({ block: "center" });
  }, [edition.data, anchor.start]);
  const text = Array.from(edition.data?.body || "");
  return (
    <ResearchDialog title="摘录原始版本" close={close}>
      <ErrorNotice error={edition.error} />
      {edition.data && (
        <>
          <h3>{edition.data.title}</h3>
          <small>
            阅读版本 {edition.data.reading_revision.slice(0, 12)} · 字符{" "}
            {anchor.start + 1}–{anchor.end}
          </small>
          <div className="edition-body reading-body">
            {text.slice(0, anchor.start).join("")}
            <mark ref={mark}>
              {text.slice(anchor.start, anchor.end).join("")}
            </mark>
            {text.slice(anchor.end).join("")}
          </div>
        </>
      )}
    </ResearchDialog>
  );
}
type Original = {
  id: string;
  revision?: string | null;
  title: string | null;
  body: string;
  author: string | null;
};
export function OriginalText({
  direct,
  ...props
}: Original & { direct?: boolean }) {
  const [open, setOpen] = useState(false);
  if (direct) return <PassageContent key={props.revision} {...props} open />;
  return (
    <details
      className="detail-section"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>查看原始标题与正文</summary>
      <PassageContent key={props.revision} {...props} open={open} />
    </details>
  );
}
function PassageContent({
  id,
  revision,
  title,
  body,
  author,
  open,
}: Original & { open: boolean }) {
  const ref = useRef<HTMLDivElement>(null),
    client = useQueryClient();
  const [picked, setPicked] = useState<
      (RangeAnchor & { quote: string }) | null
    >(null),
    [form, setForm] = useState(false),
    [target, setTarget] = useState(""),
    [note, setNote] = useState(""),
    [stance, setStance] = useState("支持"),
    [message, setMessage] = useState("");
  const collections = useCollections(form);
  const pin = useQuery({
    queryKey: ["research-edition-pin", id, revision],
    enabled: open && !!revision && !!body,
    staleTime: Infinity,
    retry: false,
    queryFn: () =>
      writeResearch(`/materials/${id}/edition`, "POST", {
        reading_revision: revision,
      }),
  });
  const save = useMutation({
    mutationFn: () =>
      writeResearch(`/materials/${id}/clips`, "POST", {
        ...picked,
        reading_revision: revision,
        collection_id: target,
        note,
        stance,
      }),
    onSuccess: () => {
      setMessage("原文摘录已存入专题");
      setForm(false);
      setNote("");
      setPicked(null);
      for (const key of [
        "research-clips",
        "research-collection",
        "research-collections",
        "research-material",
      ])
        void client.invalidateQueries({ queryKey: [key] });
    },
  });
  function capture() {
    const selection = window.getSelection();
    if (!ref.current || !selection?.rangeCount) {
      setPicked(null);
      return;
    }
    const range = selection.getRangeAt(0);
    if (
      range.collapsed ||
      !ref.current.contains(range.commonAncestorContainer)
    ) {
      setPicked(null);
      return;
    }
    const prefix = range.cloneRange();
    prefix.selectNodeContents(ref.current);
    prefix.setEnd(range.startContainer, range.startOffset);
    const quote = range.toString(),
      start = Array.from(prefix.toString()).length,
      length = Array.from(quote).length;
    setPicked(
      length <= 4000 && quote.trim()
        ? { start, end: start + length, quote }
        : null,
    );
    setMessage(length > 4000 ? "每条摘录最多 4000 字" : "");
  }
  return (
    <>
      <h3>{title || "来源未提供标题"}</h3>
      <div
        className="reading-body"
        ref={ref}
        tabIndex={0}
        onPointerUp={capture}
        onKeyUp={capture}
      >
        {body || "该来源仅提供标题，请通过原文链接阅读。"}
      </div>
      {author && <p className="muted">作者：{author}</p>}
      {body && (
        <div className="clip-actionbar">
          <button
            className="secondary-button"
            disabled={!picked || !revision}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setForm(true);
              setMessage("");
            }}
          >
            <Quote size={15} />
            摘录所选原文
          </button>
        </div>
      )}
      {message && <p role="status">{message}</p>}
      <ErrorNotice error={pin.error} />
      {form && picked && (
        <ResearchDialog title="保存原文摘录" close={() => setForm(false)}>
          <div className="research-form">
            <blockquote>{picked.quote}</blockquote>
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
            <label>
              证据立场
              <select
                value={stance}
                onChange={(e) => setStance(e.target.value)}
              >
                {["支持", "反驳", "适用条件"].map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            <label>
              个人解释
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={2000}
              />
            </label>
            <ErrorNotice error={save.error || collections.error} />
            <button
              className="primary-button"
              disabled={!target || save.isPending}
              onClick={() => save.mutate()}
            >
              保存摘录
            </button>
          </div>
        </ResearchDialog>
      )}
    </>
  );
}
export function ClipShelf({ collectionId }: { collectionId: string }) {
  const [q, setQ] = useState(""),
    [page, setPage] = useState(1),
    [opened, setOpened] = useState<Clip | null>(null),
    [edit, setEdit] = useState<Clip | null>(null);
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: (c: Clip) =>
      writeResearch(`/clips/${c.id}`, "PATCH", {
        stance: c.stance,
        note: c.note,
      }),
    onSuccess: async () => {
      setEdit(null);
      await Promise.all(
        [
          "research-clips",
          "research-collection",
          "research-collections",
          "research-compare",
        ].map((k) => client.invalidateQueries({ queryKey: [k] })),
      );
    },
  });
  const data = useQuery({
    queryKey: ["research-clips", collectionId, q, page],
    queryFn: ({ signal }) =>
      api<{ items: Clip[]; total: number }>(
        `/research/collections/${collectionId}/clips?${new URLSearchParams({ q, page: String(page) })}`,
        { signal },
      ),
  });
  return (
    <section className="clip-shelf">
      <div className="research-section-title">
        <h2>
          原文摘录 <small>{data.data?.total ?? "…"}</small>
        </h2>
        <label className="research-search">
          <Search size={15} />
          <input
            aria-label="检索摘录"
            placeholder="原文、立场或个人解释"
            value={q}
            maxLength={200}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
          />
        </label>
      </div>
      <ErrorNotice error={data.error} />
      {data.data?.items.map((r) => (
        <article className="material-row" key={r.id}>
          <div className="research-line">
            <b>{r.stance}</b>
            <small>{r.title}</small>
            <small className="research-time">{dateTime(r.created_at)}</small>
          </div>
          <blockquote>{r.quote}</blockquote>
          {r.note && <p>个人解释 · {r.note}</p>}
          <button className="text-button" onClick={() => setOpened(r)}>
            <BookOpenText size={15} />
            查看固定原文
          </button>
          <button className="text-button" onClick={() => setEdit({ ...r })}>
            <Pencil size={15} />
            编辑标注
          </button>
        </article>
      ))}
      {data.data?.total === 0 && (
        <p className="muted">
          {q ? "没有匹配的摘录" : "暂无摘录。可在阅读器的原始正文中选取段落。"}
        </p>
      )}
      {(data.data?.total || 0) > 20 && (
        <div className="pagination">
          <IconButton
            label="上一页摘录"
            disabled={page === 1}
            onClick={() => setPage(page - 1)}
          >
            <ArrowLeft size={15} />
          </IconButton>
          <span>{page}</span>
          <IconButton
            label="下一页摘录"
            disabled={page * 20 >= (data.data?.total || 0)}
            onClick={() => setPage(page + 1)}
          >
            <ArrowRight size={15} />
          </IconButton>
        </div>
      )}
      {opened && (
        <EditionDialog
          id={opened.edition_id}
          anchor={opened}
          close={() => setOpened(null)}
        />
      )}
      {edit && (
        <ResearchDialog title="编辑摘录标注" close={() => setEdit(null)}>
          <div className="research-form">
            <blockquote>{edit.quote}</blockquote>
            <label>
              证据立场
              <select
                value={edit.stance}
                onChange={(e) => setEdit({ ...edit, stance: e.target.value })}
              >
                {["支持", "反驳", "适用条件"].map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            <label>
              个人解释
              <textarea
                maxLength={2000}
                value={edit.note}
                onChange={(e) => setEdit({ ...edit, note: e.target.value })}
              />
            </label>
            <ErrorNotice error={save.error} />
            <button
              className="primary-button"
              disabled={save.isPending}
              onClick={() => save.mutate(edit)}
            >
              保存标注
            </button>
          </div>
        </ResearchDialog>
      )}
    </section>
  );
}
