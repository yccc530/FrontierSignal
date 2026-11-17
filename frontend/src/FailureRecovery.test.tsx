import "@testing-library/jest-dom/vitest";
import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import ArticleDetail from "./components/ArticleDetail";
import ChineseSummaries from "./components/ChineseSummaries";
import GitHubTracking from "./components/GitHubTracking";
import { TooltipProvider } from "./components/ui/tooltip";
import { makeArticle } from "./test-fixtures";
import type { ArticleDetail as Detail } from "./lib/api";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function workspace(content: React.ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>{content}</TooltipProvider>
    </QueryClientProvider>,
  );
  return client;
}

it("shows field diagnostics and observed failed usage, then submits one allowed retry", async () => {
  const detail: Detail = {
    ...makeArticle("failed"),
    status: "filtered",
    analysis_error: "模型返回内容未通过格式或中文校验",
    raw_versions: 1,
    related: [],
    summary_processing: {
      can_retry: true,
      rounds: 3,
      round_limit: 3,
      next_attempt_at: null,
    },
    attempts: [
      {
        id: "attempt",
        model: "fixture",
        status: "failed",
        created_at: "2026-11-13T01:00:00Z",
        error: "模型返回内容未通过格式或中文校验",
        error_code: "chinese",
        input_tokens: 123,
        output_tokens: 0,
        validation_errors: [{ field: "title_zh", code: "chinese_required" }],
      },
    ],
  };
  const writes: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        writes.push(path);
        detail.summary_processing!.can_retry = false;
        return Response.json({ id: "task", status: "queued" }, { status: 202 });
      }
      if (path === "/api/settings")
        return Response.json({ llm_configured: true });
      if (path === "/api/categories") return Response.json([]);
      return Response.json(detail);
    }),
  );
  const client = workspace(
    <ArticleDetail id="failed" onClose={() => {}} onSelect={() => {}} />,
  );
  expect(await screen.findByText("中文标题：须包含中文")).toBeInTheDocument();
  expect(screen.getByText(/输入 123 \/ 输出 0 词元/)).toBeInTheDocument();
  expect(writes).toEqual([]);
  fireEvent.click(screen.getByRole("button", { name: "重试分析" }));
  await waitFor(() =>
    expect(
      screen.queryByRole("button", { name: "重试分析" }),
    ).not.toBeInTheDocument(),
  );
  expect(writes).toEqual(["/api/articles/failed/retry"]);
  client.clear();
});

it("disables bulk retry when failed records are still cooling", async () => {
  const data = {
    policy: { all_content: false },
    automatic: true,
    batch_size: 5,
    total: 3,
    ready: 0,
    queued: 0,
    processing: 0,
    retrying: 0,
    failed: 3,
    requeueable: 0,
    deferred: 0,
    excluded: 0,
    last_success_at: null,
  };
  const fetch = vi.fn(async () => Response.json(data));
  vi.stubGlobal("fetch", fetch);
  const client = workspace(<ChineseSummaries />);
  expect(
    await screen.findByRole("button", { name: "重试未完成摘要（最多 30 条）" }),
  ).toBeDisabled();
  expect(fetch).toHaveBeenCalledTimes(1);
  client.clear();
});

it("separates shared quota cooldown from repository failures", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({
        items: [
          {
            full_name: "fixture/limited",
            sampling_tier: "watch",
            error_code: "rate_limit",
            http_status: 403,
            error_stage: "repository",
            consecutive_failures: 0,
            last_attempt_at: null,
            last_success_at: null,
            next_attempt_at: "2026-11-13T02:00:00Z",
          },
        ],
        truncated: false,
      }),
    ),
  );
  const client = workspace(<GitHubTracking />);
  expect(
    await screen.findByText("共享额度冷却 · HTTP 403"),
  ).toBeInTheDocument();
  expect(screen.queryByText(/连续失败/)).not.toBeInTheDocument();
  expect(screen.getByText(/下次可尝试/)).toBeInTheDocument();
  client.clear();
});
