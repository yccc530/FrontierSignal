import { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { useArticleStream, useScrollLoad } from "../lib/articleStream";
import { useArticlePatch } from "../lib/articleFlags";
import type { Topic } from "../lib/api";
import { ArticleLine, StreamEnd, StreamHead } from "./ReadingStream";
import { ErrorNotice } from "./common";
import ArticleDetail from "./ArticleDetail";

export default function LatestStream({
  topic,
  topics,
  featuredIds,
}: {
  topic: string;
  topics: Topic[];
  featuredIds: string[];
}) {
  const [armed, setArmed] = useState(false),
    [id, setId] = useState<string | null>(null),
    [sequence, setSequence] = useState<string[]>([]);
  const start = useScrollLoad(!armed, () => setArmed(true));
  const params = new URLSearchParams({ technical: "true" });
  if (topic) params.set("topic", topic);
  const stream = useArticleStream(params, 1, false, false, armed);
  const visible = stream.items.filter((a) => !featuredIds.includes(a.id));
  const patch = useArticlePatch();
  const select = (next: string) => {
    setId(next);
    if (!stream.items.find((a) => a.id === next)?.is_read)
      patch.mutate({ path: `/articles/${next}`, body: { is_read: true } });
  };
  return (
    <section className="latest-stream" aria-label="继续浏览最新资讯">
      <div className="research-section-title" ref={start}>
        <h2>最新资讯</h2>
        <Link
          className="text-link"
          to={{ pathname: "/feed", search: params.toString() }}
        >
          进入资讯库
          <ArrowRight size={15} />
        </Link>
      </div>
      {!armed ? (
        <button className="secondary-button" onClick={() => setArmed(true)}>
          载入最新资讯
        </button>
      ) : (
        <>
          <ErrorNotice error={stream.error || patch.error} />
          {!stream.data && stream.isPending && (
            <p role="status">正在读取资讯…</p>
          )}
          {!stream.data && stream.isError && (
            <button
              className="secondary-button"
              onClick={() => void stream.refetch()}
            >
              重试加载
            </button>
          )}
          {!!visible.length && <StreamHead />}
          {visible.map((a) => (
            <ArticleLine
              key={a.id}
              article={a}
              topics={topics}
              onOpen={(article) => {
                setSequence(visible.map((i) => i.id));
                select(article.id);
              }}
              busy={patch.isPending}
              onPatch={(key, body) =>
                patch.mutateAsync({ path: `/articles/${key}`, body })
              }
            />
          ))}
          {stream.data && (
            <StreamEnd
              count={visible.length}
              total={Math.max(
                0,
                (stream.total || 0) - (stream.items.length - visible.length),
              )}
              more={stream.hasNextPage}
              loading={stream.isFetchingNextPage}
              failed={stream.isFetchNextPageError}
              paused={!!id || stream.isRefetching || stream.isPlaceholderData}
              load={() => void stream.fetchNextPage({ cancelRefetch: false })}
            />
          )}
        </>
      )}
      <ArticleDetail
        id={id}
        sequence={sequence}
        onClose={() => setId(null)}
        onSelect={select}
      />
    </section>
  );
}
