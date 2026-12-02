import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText, Folder, FolderPlus, NotebookPen, Save } from "lucide-react";
import { api, dateTime } from "../lib/api";
import {
  useBatch,
  useCollections,
  writeResearch,
  type Annotation,
  type Collection,
} from "../lib/research";
import { ErrorNotice } from "./common";
import { NameDialog } from "./ResearchTools";

export function CollectionShelf() {
  const collections = useCollections(),
    client = useQueryClient();
  const [create, setCreate] = useState(false);
  return (
    <section className="collection-shelf">
      <div className="research-section-title">
        <h2>
          <Folder size={19} />
          研究专题
        </h2>
        <div className="research-actions">
          <Link className="text-link" to="/favorites/reports">
            <FileText size={15} />
            全部报告
          </Link>
          <button className="secondary-button" onClick={() => setCreate(true)}>
            <FolderPlus size={15} />
            新建专题
          </button>
        </div>
      </div>
      <ErrorNotice error={collections.error} />
      <div className="collection-links">
        {Array.isArray(collections.data) &&
          collections.data.map((c) => (
            <Link key={c.id} to={`/favorites/collections/${c.id}`}>
              <Folder size={17} />
              <strong>{c.name}</strong>
              <span>{c.count} 条</span>
            </Link>
          ))}
        {collections.data?.length === 0 && (
          <p className="muted">暂无研究专题</p>
        )}
      </div>
      {create && (
        <NameDialog
          title="新建研究专题"
          close={() => setCreate(false)}
          submit={async (name) => {
            await writeResearch<Collection>("/collections", "POST", { name });
            await client.invalidateQueries({
              queryKey: ["research-collections"],
            });
          }}
        />
      )}
    </section>
  );
}

function AnnotationForm({ id, data }: { id: string; data: Annotation }) {
  const [note, setNote] = useState(data.note),
    [tags, setTags] = useState(data.tags.join("，"));
  const [notice, setNotice] = useState("");
  const client = useQueryClient(),
    collections = useCollections(),
    batch = useBatch();
  const save = useMutation({
    mutationFn: () =>
      writeResearch<Omit<Annotation, "collections">>(
        `/materials/${id}`,
        "PUT",
        {
          note,
          tags: [
            ...new Set(
              tags
                .split(/[,，\n]/)
                .map((t) => t.trim())
                .filter(Boolean),
            ),
          ],
        },
      ),
    onSuccess: async (result) => {
      client.setQueryData<Annotation>(["research-material", id], (prev) => ({
        ...result,
        collections: prev?.collections || [],
      }));
      await Promise.all([
        client.invalidateQueries({ queryKey: ["research-collection"] }),
        client.invalidateQueries({ queryKey: ["research-collections"] }),
        client.invalidateQueries({
          predicate: (q) =>
            q.queryKey[0] === "articles" &&
            new URLSearchParams(String(q.queryKey[1])).has("personal"),
        }),
      ]);
      setNotice("笔记和标签已保存");
    },
  });
  return (
    <div className="research-form">
      <label>
        个人笔记
        <textarea
          rows={4}
          maxLength={6000}
          value={note}
          onChange={(e) => {
            setNote(e.target.value);
            setNotice("");
          }}
        />
      </label>
      <label>
        个人标签
        <input
          value={tags}
          maxLength={660}
          placeholder="多个标签用逗号分隔"
          onChange={(e) => {
            setTags(e.target.value);
            setNotice("");
          }}
        />
      </label>
      <div className="research-line">
        <button
          className="secondary-button"
          disabled={save.isPending}
          onClick={() => save.mutate()}
        >
          <Save size={15} />
          保存笔记和标签
        </button>
        <small role="status">
          {notice || (data.updated_at ? dateTime(data.updated_at) : "")}
        </small>
      </div>
      {Array.isArray(collections.data) && collections.data.length > 0 && (
        <fieldset>
          <legend>所属专题</legend>
          <div className="collection-links">
            {collections.data.map((c) => (
              <label key={c.id}>
                <input
                  type="checkbox"
                  checked={data.collections.includes(c.id)}
                  disabled={batch.isPending}
                  onChange={(e) =>
                    batch.mutate({
                      action: e.target.checked ? "add" : "remove",
                      collection_id: c.id,
                      ids: [id],
                    })
                  }
                />
                {c.name}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <ErrorNotice error={save.error || batch.error || collections.error} />
    </div>
  );
}

export function MaterialEditor({ id }: { id: string }) {
  const data = useQuery({
    queryKey: ["research-material", id],
    queryFn: ({ signal }) =>
      api<Annotation>(`/research/materials/${id}`, { signal }),
  });
  if (data.error) return <ErrorNotice error={data.error} />;
  if (!data.data) return <p role="status">正在读取个人笔记…</p>;
  return <AnnotationForm key={id} id={id} data={data.data} />;
}

export function ReaderNotes({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  return (
    <details
      className="detail-section research-notes"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>
        <NotebookPen size={16} />
        个人笔记与专题
      </summary>
      {open && <MaterialEditor id={id} />}
    </details>
  );
}
