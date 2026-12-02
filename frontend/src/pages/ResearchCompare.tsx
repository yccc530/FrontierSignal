import { useContext, useState } from "react";
import {
  Link,
  useLocation,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowUpRight, BookOpenText, X } from "lucide-react";
import { OverlayContext } from "../lib/overlayContext";
import { writeResearch, type Evidence } from "../lib/research";
import { EditionDialog } from "../components/ResearchClips";
import {
  Empty,
  ErrorNotice,
  IconButton,
  sourceLabel,
} from "../components/common";

export function SourceLink({ url }: { url: string | null }) {
  return url && /^https?:\/\//i.test(url) ? (
    <a className="text-link" href={url} target="_blank" rel="noreferrer">
      打开来源
      <ArrowUpRight size={14} />
    </a>
  ) : (
    <small className="muted">来源链接未知</small>
  );
}

export default function ResearchCompare() {
  type Clip = {
    id: string;
    collection_id: string;
    collection_name: string;
    quote: string;
    note: string;
    stance: string;
    edition_id: string;
    start: number;
    end: number;
    total: number;
  };
  const [opened, setOpened] = useState<Clip | null>(null);
  const [params, setParams] = useSearchParams(),
    location = useLocation(),
    navigate = useNavigate();
  const parent = location.pathname.replace(/\/compare$/, "");
  const group = /^\/favorites\/collections\/([^/]+)$/.exec(parent)?.[1];
  const original = params.get("back") || parent;
  const ids = [
    ...new Set((params.get("ids") || "").split(",").filter(Boolean)),
  ];
  const back = (values: string[]) => {
    const p = new URLSearchParams(original.split("?", 2)[1]);
    if (values.length) p.set("sel", values.join(","));
    else p.delete("sel");
    return `${parent}?${p}`;
  };
  const overlay = useContext(OverlayContext);
  const valid = ids.length >= 2 && ids.length <= 4;
  const data = useQuery({
    queryKey: ["research-compare", ids, group],
    queryFn: () =>
      writeResearch<(Evidence & { clips?: Clip[] })[]>("/compare", "POST", {
        ids,
        collection_id: group,
      }),
    enabled: valid,
    staleTime: 15000,
  });
  const rows = data.data || [];
  function remove(id: string) {
    const left = ids.filter((i) => i !== id);
    if (left.length < 2) navigate(back(left), { replace: true });
    else
      setParams({ ids: left.join(","), back: back(left) }, { replace: true });
  }
  const fields = [...new Set(rows.flatMap((row) => Object.keys(row.fields)))];
  function cell(value: string | null | undefined, applies = true) {
    return applies ? (
      value || <span className="muted">未知</span>
    ) : (
      <span className="muted">不适用</span>
    );
  }
  return (
    <>
      <Link className="text-link research-back" to={back(ids)}>
        <ArrowLeft size={15} />
        返回所选列表
      </Link>
      <section className="page-heading">
        <div>
          <div className="eyebrow">研究对照</div>
          <h1>资料对比</h1>
          <p>{ids.length} 条所选资料</p>
        </div>
      </section>
      <ErrorNotice error={data.error} />
      {!valid ? (
        <Empty title="请选择 2–4 条资料" />
      ) : data.isPending ? (
        <Empty title="正在读取对比字段" busy />
      ) : (
        rows.length > 0 && (
          <div className="comparison-scroll">
            <table className="comparison-table">
              <thead>
                <tr>
                  <th scope="col">对比字段</th>
                  {rows.map((row) => (
                    <th scope="col" key={row.id}>
                      <div className="research-line">
                        <span className="subtle-tag">{row.kind}</span>
                        <IconButton
                          label={`移除 ${row.title}`}
                          onClick={() => remove(row.id)}
                        >
                          <X size={15} />
                        </IconButton>
                      </div>
                      <h2>{row.title}</h2>
                      <small>{sourceLabel(row.source)}</small>
                      <div className="research-line">
                        <SourceLink url={row.url} />
                        <button
                          className="text-button"
                          onClick={() => overlay?.read(row.id)}
                        >
                          <BookOpenText size={15} />
                          阅读资料
                        </button>
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.some((r) => r.clips?.length) && (
                  <tr>
                    <th scope="row">个人原文摘录</th>
                    {rows.map((r) => (
                      <td key={r.id}>
                        {r.clips?.length
                          ? r.clips.map((c) => (
                              <details key={c.id}>
                                <summary>
                                  {c.stance} · {c.quote.slice(0, 80)}
                                </summary>
                                <p>{c.quote}</p>
                                {c.note && <p>个人解释 · {c.note}</p>}
                                <button
                                  className="text-button"
                                  onClick={() => setOpened(c)}
                                >
                                  <BookOpenText size={15} />
                                  查看固定原文
                                </button>
                                <Link
                                  className="text-link"
                                  to={`/favorites/collections/${c.collection_id}`}
                                >
                                  {c.collection_name}
                                </Link>
                              </details>
                            ))
                          : "暂无摘录"}
                        {(r.clips?.[0]?.total || 0) > 3 && (
                          <small>
                            显示最近 3 条，共 {r.clips![0].total} 条
                          </small>
                        )}
                      </td>
                    ))}
                  </tr>
                )}
                {fields.map((f) => (
                  <tr key={f}>
                    <th scope="row">{f}</th>
                    {rows.map((r) => (
                      <td key={r.id}>
                        {cell(r.fields[f], Object.hasOwn(r.fields, f))}
                      </td>
                    ))}
                  </tr>
                ))}
                {(
                  [
                    ["excerpt", "来源正文摘录"],
                    ["summary", "已有中文摘要"],
                    ["analysis", "已有分析与证据说明"],
                    ["note", "个人笔记"],
                  ] as const
                ).map(([f, label]) => (
                  <tr key={f}>
                    <th scope="row">{label}</th>
                    {rows.map((r) => (
                      <td key={r.id}>
                        {r[f] && r[f].length > 450 ? (
                          <details>
                            <summary>{r[f].slice(0, 220)}… 展开</summary>
                            <p>{r[f]}</p>
                          </details>
                        ) : (
                          cell(r[f])
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}
      {opened && (
        <EditionDialog
          id={opened.edition_id}
          anchor={opened}
          close={() => setOpened(null)}
        />
      )}
    </>
  );
}
