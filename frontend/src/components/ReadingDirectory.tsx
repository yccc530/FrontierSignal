import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { ChevronDown, Hash, Search } from "lucide-react";
import { api, type Topic } from "../lib/api";
import { readingCategories } from "../lib/readingDirectory";
import { catalogBoard, isCatalogSection } from "../lib/catalog";
import { ErrorNotice } from "./common";

export default function ReadingDirectory({
  slot,
}: {
  slot: (node: HTMLDivElement | null) => void;
}) {
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const inLibrary = pathname === "/feed" || pathname === "/favorites";
  const inCatalog =
    pathname === "/" &&
    !params.has("tab") &&
    !params.has("panel") &&
    params.get("view") !== "curated";
  const [term, setTerm] = useState("");
  const [topicsOpen, setTopicsOpen] = useState(false);
  const topics = useQuery({
    queryKey: ["topics"],
    queryFn: ({ signal }) => api<Topic[]>("/topics", { signal }),
    enabled: topicsOpen,
    staleTime: 300000,
  });
  const destination = (key: string, value: string) => {
    if (inCatalog && key === "content_type")
      return {
        pathname: "/",
        search: catalogBoard(
          params,
          isCatalogSection(value) ? value : "all",
        ).toString(),
      };
    const next = new URLSearchParams(
      inLibrary || inCatalog ? params : undefined,
    );
    for (const k of ["page", "sel"]) next.delete(k);
    if (value) next.set(key, value);
    else next.delete(key);
    return {
      pathname: inLibrary || inCatalog ? pathname : "/feed",
      search: next.toString(),
    };
  };
  const filtered = (Array.isArray(topics.data) ? topics.data : []).filter((t) =>
    `${t.id} ${t.label} ${t.group || ""}`
      .toLowerCase()
      .includes(term.trim().toLowerCase()),
  );
  return (
    <div className="reading-directory">
      <details open className="directory-section">
        <summary>
          内容分类 <ChevronDown size={15} />
        </summary>
        {inLibrary ? (
          <div ref={slot} />
        ) : (
          <nav aria-label="内容分类">
            {readingCategories
              .filter((c) => !inCatalog || c.id !== "projects")
              .map(({ id, label, icon: Icon }) => (
                <Link
                  className="directory-link"
                  key={id}
                  data-category={id}
                  aria-current={
                    inCatalog && (params.get("board") || "") === id
                      ? "page"
                      : undefined
                  }
                  to={destination("content_type", id)}
                >
                  {Icon && <Icon size={16} />}
                  <span>
                    {id ? label : inCatalog ? "全部动态" : "全部资讯"}
                  </span>
                </Link>
              ))}
          </nav>
        )}
      </details>
      <details
        className="directory-section"
        onToggle={(e) => setTopicsOpen(e.currentTarget.open)}
      >
        <summary>
          技术方向 <ChevronDown size={15} />
        </summary>
        {topicsOpen && (
          <>
            <label className="directory-search">
              <Search size={14} />
              <input
                aria-label="查找侧栏技术方向"
                placeholder="查找方向"
                value={term}
                onChange={(e) => setTerm(e.target.value)}
              />
            </label>
            <nav aria-label="按技术方向浏览">
              <Link className="directory-link" to={destination("topic", "")}>
                全部方向
              </Link>
              {filtered.map((t) => (
                <Link
                  className="directory-link"
                  aria-current={
                    (inLibrary || inCatalog) && params.get("topic") === t.id
                      ? "page"
                      : undefined
                  }
                  key={t.id}
                  to={destination("topic", t.id)}
                >
                  <Hash size={14} />
                  {t.label}
                </Link>
              ))}
            </nav>
            <ErrorNotice error={topics.error} />
            {!topics.isPending && !topics.error && !filtered.length && (
              <small>没有匹配的方向</small>
            )}
          </>
        )}
      </details>
    </div>
  );
}
