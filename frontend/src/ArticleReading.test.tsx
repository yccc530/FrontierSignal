import "@testing-library/jest-dom/vitest";
import { afterEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import ArticleDetail from "./components/ArticleDetail";
import { TooltipProvider } from "./components/ui/tooltip";
import {
  makeArticle,
  makeDashboard,
  makeProject,
  makeRecommendation,
} from "./test-fixtures";
import { api, type ArticleDetail as Detail, type Dashboard } from "./lib/api";
import { useArticlePatch, useFlaggedQuery } from "./lib/articleFlags";

const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.forEach((client) => client.clear());
  clients.length = 0;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function detail(id = "one", revision = "v1"): Detail {
  return {
    ...makeArticle(id),
    reading_revision: revision,
    title_zh: `${id} 中文标题 ${revision}`,
    summary_zh: `${id} 中文摘要 ${revision}`,
    body: `${id} original ${revision}`,
    evidence: `evidence ${revision}`,
    raw_versions: 1,
    attempts: [],
    related: [
      {
        id: "related",
        title: `related ${revision}`,
        title_zh: null,
        source: "fixture",
        method: "same_url",
        similarity: 1,
      },
    ],
    summary_processing: {
      can_retry: false,
      rounds: 1,
      round_limit: 3,
      next_attempt_at: null,
    },
  };
}

function stateOf(value: Detail) {
  const {
    id,
    reading_revision,
    is_read,
    is_favorite,
    status,
    analysis_error,
    summary_processing,
  } = value;
  return {
    id,
    reading_revision,
    is_read,
    is_favorite,
    status,
    analysis_error,
    summary_processing,
  };
}

function workspace() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Infinity, gcTime: Infinity },
    },
  });
  clients.push(client);
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>
      <TooltipProvider>{children}</TooltipProvider>
    </QueryClientProvider>
  );
  return { client, wrapper };
}

it("pins title, original, summary and related content until the reader requests the new revision", async () => {
  let latest = detail();
  let fullReads = 0;
  const fetch = vi.fn(async (path: string) => {
    if (path.endsWith("/state")) return Response.json(stateOf(latest));
    if (path === "/api/articles/one") {
      fullReads++;
      return Response.json(latest);
    }
    return Response.json(path.endsWith("/categories") ? [] : {});
  });
  vi.stubGlobal("fetch", fetch);
  const { client, wrapper } = workspace();
  render(<ArticleDetail id="one" onClose={() => {}} onSelect={() => {}} />, {
    wrapper,
  });
  expect(await screen.findByText("one 中文摘要 v1")).toBeVisible();
  fireEvent.click(screen.getByText("查看原始标题与正文"));
  latest = detail("one", "v2");
  await act(() =>
    client.invalidateQueries({ queryKey: ["article-state", "one"] }),
  );
  expect(await screen.findByText("内容已更新")).toBeVisible();
  expect(screen.getByText("one original v1")).toBeVisible();
  expect(screen.getByText("related v1")).toBeVisible();
  expect(screen.queryByText("one 中文摘要 v2")).not.toBeInTheDocument();
  expect(fullReads).toBe(1);
  act(() =>
    client.setQueryData(["article", "one"], {
      ...latest,
      body: "unrequested cache change",
    }),
  );
  expect(screen.getByText("one original v1")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "读取新版本" }));
  expect(await screen.findByText("one 中文摘要 v2")).toBeVisible();
  expect(screen.getByText("one original v2")).toBeVisible();
  expect(screen.getByText("evidence v2")).toBeVisible();
  expect(screen.getByText("related v2")).toBeVisible();
  expect(fullReads).toBe(2);
  await waitFor(() =>
    expect(screen.queryByText("内容已更新")).not.toBeInTheDocument(),
  );
});

it("keeps the opened content readable after state and explicit refresh failures", async () => {
  let failState = false;
  let failFull = false;
  let latest = detail();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string) => {
      if (path.endsWith("/state"))
        return Response.json(
          failState ? { detail: "Unavailable" } : stateOf(latest),
          { status: failState ? 503 : 200 },
        );
      if (path === "/api/articles/one")
        return Response.json(failFull ? { detail: "Unavailable" } : latest, {
          status: failFull ? 503 : 200,
        });
      return Response.json(path.endsWith("/categories") ? [] : {});
    }),
  );
  const { client, wrapper } = workspace();
  render(<ArticleDetail id="one" onClose={() => {}} onSelect={() => {}} />, {
    wrapper,
  });
  await screen.findByText("one 中文摘要 v1");
  failState = true;
  await act(() =>
    client.invalidateQueries({ queryKey: ["article-state", "one"] }),
  );
  expect(
    await screen.findByText("暂时无法检查更新，当前内容仍可阅读"),
  ).toBeVisible();
  failState = false;
  latest = detail("one", "v2");
  await act(() =>
    client.invalidateQueries({ queryKey: ["article-state", "one"] }),
  );
  failFull = true;
  fireEvent.click(await screen.findByRole("button", { name: "读取新版本" }));
  await screen.findByText("Unavailable");
  expect(screen.getByText("one 中文摘要 v1")).toBeVisible();
});

it("aborts an old article request on selection change and stops polling after close", async () => {
  let finishOld!: (response: Response) => void;
  let oldSignal: AbortSignal | null | undefined;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, init?: RequestInit) => {
      if (path === "/api/articles/one") {
        oldSignal = init?.signal;
        return new Promise<Response>((resolve) => {
          finishOld = resolve;
        });
      }
      if (path.endsWith("/state")) return Response.json(stateOf(detail("two")));
      if (path === "/api/articles/two") return Response.json(detail("two"));
      return Response.json(path.endsWith("/categories") ? [] : {});
    }),
  );
  const { client, wrapper } = workspace();
  const view = render(
    <ArticleDetail id="one" onClose={() => {}} onSelect={() => {}} />,
    { wrapper },
  );
  await waitFor(() => expect(oldSignal).toBeDefined());
  view.rerender(
    <ArticleDetail id="two" onClose={() => {}} onSelect={() => {}} />,
  );
  expect(await screen.findByText("two 中文摘要 v1")).toBeVisible();
  expect(oldSignal?.aborted).toBe(true);
  await act(async () => finishOld(Response.json(detail("one"))));
  expect(screen.queryByText("one 中文摘要 v1")).not.toBeInTheDocument();
  view.rerender(
    <ArticleDetail id={null} onClose={() => {}} onSelect={() => {}} />,
  );
  await waitFor(() =>
    expect(
      client.getQueryCache().find({ queryKey: ["article-state", "two"] }),
    ).toBeUndefined(),
  );
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

function FlagControls({ favorite }: { favorite: boolean }) {
  const patch = useArticlePatch();
  return (
    <button
      onClick={() =>
        patch.mutate({
          path: "/articles/one",
          body: favorite ? { is_favorite: true } : { is_read: true },
        })
      }
    >
      {favorite ? "favorite" : "read"}
    </button>
  );
}
function FlagView() {
  const query = useFlaggedQuery({
    queryKey: ["recommendations", "audio", "list"],
    queryFn: () => api<Dashboard>("/recommendations?view=list&topic=audio"),
  });
  const article = query.data?.sections[0].items[0].article;
  return <p>{`favorite=${article?.is_favorite};read=${article?.is_read}`}</p>;
}

it("cancels a cached stale read before a flag write and retains the confirmed snapshot on failure", async () => {
  const { client, wrapper } = workspace();
  const key = ["recommendations", "audio", "list"];
  const confirmed = makeDashboard();
  client.setQueryData(key, confirmed);
  let oldSignal: AbortSignal | undefined,
    finishOld!: (value: Dashboard) => void;
  let finishWrite!: (response: Response) => void;
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Promise<Response>((resolve) => {
          finishWrite = resolve;
        }),
    ),
  );
  const background = client
    .fetchQuery({
      queryKey: key,
      staleTime: 0,
      queryFn: ({ signal }) => {
        oldSignal = signal;
        return new Promise<Dashboard>((resolve) => {
          finishOld = resolve;
        });
      },
    })
    .catch(() => undefined);
  render(<FlagControls favorite />, { wrapper });
  fireEvent.click(screen.getByText("favorite"));
  await waitFor(() => expect(finishWrite).toBeDefined());
  expect(oldSignal?.aborted).toBe(true);
  await act(async () =>
    finishWrite(Response.json({ detail: "真实保存错误" }, { status: 503 })),
  );
  await waitFor(() => expect(client.isMutating()).toBe(0));
  finishOld(makeDashboard({ generated_at: "stale" }));
  await background;
  expect(client.getQueryData(key)).toEqual(confirmed);
});

it("reports clipboard success only after the write resolves and exposes a real failure", async () => {
  const { wrapper } = workspace();
  const writeText = vi
    .fn()
    .mockRejectedValueOnce(new Error("剪贴板拒绝访问"))
    .mockResolvedValue(undefined);
  vi.stubGlobal(
    "navigator",
    new Proxy(navigator, {
      get: (target, key) =>
        key === "clipboard" ? { writeText } : Reflect.get(target, key, target),
    }),
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string) =>
      Response.json(
        path.endsWith("/state")
          ? stateOf(detail())
          : path.endsWith("/one")
            ? detail()
            : path.endsWith("/categories")
              ? []
              : {},
      ),
    ),
  );
  render(<ArticleDetail id="one" onClose={() => {}} onSelect={() => {}} />, {
    wrapper,
  });
  fireEvent.click(await screen.findByRole("button", { name: "复制原文链接" }));
  expect(await screen.findByText("剪贴板拒绝访问")).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "已复制原文链接" }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "复制原文链接" }));
  expect(
    await screen.findByRole("button", { name: "已复制原文链接" }),
  ).toBeEnabled();
  expect(writeText).toHaveBeenLastCalledWith(detail().original_url);
});

it("does not block flag writes on an uncanceled initial body request", async () => {
  const { client, wrapper } = workspace();
  let finishBody!: (response: Response) => void;
  let writes = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, init?: RequestInit) => {
      if (init?.method === "PATCH") {
        writes++;
        return Response.json({ id: "one", is_favorite: true, is_read: true });
      }
      if (path === "/api/articles/one")
        return new Promise<Response>((resolve) => {
          finishBody = resolve;
        });
      throw new Error("Unexpected request");
    }),
  );
  function PendingBody() {
    useFlaggedQuery({
      queryKey: ["article", "one"],
      queryFn: ({ signal }) => api<Detail>("/articles/one", { signal }),
    });
    return (
      <>
        <FlagControls favorite />
        <FlagControls favorite={false} />
      </>
    );
  }
  render(<PendingBody />, { wrapper });
  await waitFor(() => expect(finishBody).toBeDefined());
  fireEvent.click(screen.getByText("favorite"));
  fireEvent.click(screen.getByText("read"));
  await waitFor(() => expect(client.isMutating()).toBe(0));
  expect(writes).toBe(2);
  expect(client.isFetching({ queryKey: ["article", "one"] })).toBe(1);
  await act(async () => finishBody(Response.json(detail())));
});

it("serializes writes across hooks, rolls back only the failed field and never refetches recommendations", async () => {
  const { client, wrapper } = workspace();
  const dashboard = makeDashboard();
  dashboard.sections = [
    {
      id: "papers",
      title: "Papers",
      window: "14d",
      items: [makeRecommendation("one"), makeRecommendation("two")],
    },
  ];
  dashboard.projects = [makeProject("one")];
  for (const topic of ["audio", "llm"])
    client.setQueryData(["recommendations", topic, "list"], dashboard);
  client.setQueryData(["projects", "page=1"], {
    items: [makeProject("one")],
    total: 1,
  });
  client.setQueryData(["article", "one"], detail());
  let finishFirst!: (response: Response) => void;
  let writes = 0;
  const fetch = vi.fn(async (_path: string, init?: RequestInit) => {
    if (init?.method !== "PATCH") throw new Error("Unexpected read");
    writes++;
    if (writes === 1)
      return new Promise<Response>((resolve) => {
        finishFirst = resolve;
      });
    return Response.json({ id: "one", is_read: true, is_favorite: false });
  });
  vi.stubGlobal("fetch", fetch);
  render(
    <>
      <FlagView />
      <FlagControls favorite />
      <FlagControls favorite={false} />
    </>,
    { wrapper },
  );
  fireEvent.click(screen.getByText("favorite"));
  fireEvent.click(screen.getByText("read"));
  expect(await screen.findByText("favorite=true;read=true")).toBeVisible();
  expect(writes).toBe(1);
  await act(async () =>
    finishFirst(Response.json({ detail: "Failed" }, { status: 503 })),
  );
  expect(await screen.findByText("favorite=false;read=true")).toBeVisible();
  await waitFor(() => expect(client.isMutating()).toBe(0));
  expect(writes).toBe(2);
  expect(
    fetch.mock.calls.every(([path]) => path === "/api/articles/one?view=flags"),
  ).toBe(true);
  for (const topic of ["audio", "llm"]) {
    const value = client.getQueryData<Dashboard>([
      "recommendations",
      topic,
      "list",
    ])!;
    expect(value.sections[0].items.map((item) => item.article.id)).toEqual([
      "one",
      "two",
    ]);
    expect(value.sections[0].items[0].article.is_read).toBe(true);
    expect(value.projects[0].is_read).toBe(true);
  }
  expect(client.getQueryData<Detail>(["article", "one"])?.body).toBe(
    "one original v1",
  );
  expect(
    client.getQueryData<{ items: { is_read: boolean }[] }>([
      "projects",
      "page=1",
    ])?.items[0].is_read,
  ).toBe(true);
});
