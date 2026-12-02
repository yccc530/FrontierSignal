import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  ChevronLeft,
  ChevronRight,
  CornerDownLeft,
  MoreHorizontal,
} from "lucide-react";

export default function CatalogPager({
  page,
  pages,
  href,
  jump = false,
}: {
  page: number;
  pages: number;
  href: (n: number) => string;
  jump?: boolean;
}) {
  const [draft, setDraft] = useState(String(page));
  const navigate = useNavigate();
  useEffect(() => setDraft(String(page)), [page]);
  const numbers = [
    ...new Set([
      1,
      page - 1,
      page,
      page + 1,
      pages,
      ...(page <= 2 ? [2, 3] : []),
      ...(page >= pages - 1 ? [pages - 2, pages - 1] : []),
    ]),
  ]
    .filter((n) => n >= 1 && n <= pages)
    .sort((a, b) => a - b);
  return (
    <nav className="catalog-pager" aria-label={jump ? "底部分页" : "顶部分页"}>
      {page > 1 ? (
        <Link
          className="pager-arrow"
          to={href(page - 1)}
          aria-label="上一页"
          title="上一页"
        >
          <ChevronLeft size={16} />
        </Link>
      ) : (
        <button className="pager-arrow" aria-label="上一页" disabled>
          <ChevronLeft size={16} />
        </button>
      )}
      {numbers.map((n, i) => (
        <span className="pager-group" key={n}>
          {i > 0 && n > numbers[i - 1] + 1 && (
            <MoreHorizontal aria-hidden="true" size={15} />
          )}
          <Link
            to={href(n)}
            aria-label={`第 ${n} 页`}
            aria-current={page === n ? "page" : undefined}
          >
            {n}
          </Link>
        </span>
      ))}
      {page < pages ? (
        <Link
          className="pager-arrow"
          to={href(page + 1)}
          aria-label="下一页"
          title="下一页"
        >
          <ChevronRight size={16} />
        </Link>
      ) : (
        <button className="pager-arrow" aria-label="下一页" disabled>
          <ChevronRight size={16} />
        </button>
      )}
      {jump && pages > 1 && (
        <form
          className="pager-jump"
          onSubmit={(e) => {
            e.preventDefault();
            navigate(href(Number(draft)));
          }}
        >
          <label>
            跳至{" "}
            <input
              aria-label="跳转页码"
              type="number"
              min={1}
              max={pages}
              step={1}
              value={draft}
              required
              onChange={(e) => setDraft(e.target.value)}
            />
          </label>
          <button
            type="submit"
            className="icon-button"
            aria-label="跳转"
            title="跳转"
          >
            <CornerDownLeft size={15} />
          </button>
        </form>
      )}
    </nav>
  );
}
