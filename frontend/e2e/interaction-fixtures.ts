import { expect, type Page, type Route } from "@playwright/test";
import {
  makeArticle,
  makeDashboard,
  makeProject,
  makeRecommendation,
} from "../src/test-fixtures";
import type { ArticleDetail, TaskRun } from "../src/lib/api";

export const desktopWidths = [1024, 1280, 1440, 1920];
export function reading(id: string): ArticleDetail {
  return {
    ...makeArticle(id),
    reading_revision: "v1",
    title_zh: `阅读条目 ${id}`,
    summary_zh: "可核对的中文摘要。".repeat(30),
    body: "original body\n".repeat(300),
    evidence: "来源证据",
    attempts: [],
    raw_versions: 1,
    related:
      id === "one"
        ? [
            {
              id: "two",
              title: "阅读条目 two",
              title_zh: null,
              source: "fixture",
              method: "same_url",
              similarity: 1,
            },
          ]
        : [],
    summary_processing: {
      can_retry: false,
      rounds: 1,
      round_limit: 3,
      next_attempt_at: null,
    },
  };
}
export async function interactionFixture(page: Page) {
  const rows = Array.from({ length: 20 }, (_, i) =>
    reading(i ? `row-${i}` : "one"),
  );
  const details = new Map(
    [...rows, reading("two")].map((row) => [row.id, row]),
  );
  const tasks: TaskRun[] = [];
  const calls: {
    path: string;
    method: string;
    query: string;
    body?: unknown;
  }[] = [];
  const errors: string[] = [];
  const overrides: ((route: Route, url: URL) => Promise<boolean>)[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (
      message.type() === "error" &&
      !message.text().startsWith("Failed to load resource:")
    )
      errors.push(message.text());
  });
  const dashboard = makeDashboard({
    sections: [
      {
        id: "papers",
        title: "前沿论文",
        window: "近 14 天",
        items: [makeRecommendation("one", { article: details.get("one")! })],
      },
    ],
  });
  await page.route("**/api/**", async (route) => {
    const request = route.request(),
      url = new URL(request.url()),
      path = url.pathname.replace(/^\/api/, "");
    const method = request.method();
    calls.push({
      path,
      method,
      query: url.search,
      body: method === "GET" ? undefined : request.postDataJSON(),
    });
    for (const override of overrides) if (await override(route, url)) return;
    if (method === "PATCH" && /^\/articles\/[^/]+$/.test(path)) {
      const item = details.get(path.split("/")[2])!;
      if (!item)
        return route.fulfill({ status: 404, json: { detail: "记录已失效" } });
      Object.assign(item, request.postDataJSON());
      return route.fulfill({
        json: {
          id: item.id,
          is_read: item.is_read,
          is_favorite: item.is_favorite,
        },
      });
    }
    if (path === "/recommendations/seen")
      return route.fulfill({ json: { recorded: 1 } });
    if (
      method === "POST" &&
      /^\/research\/materials\/[^/]+\/edition$/.test(path)
    )
      return route.fulfill({ json: { id: `edition-${path.split("/")[3]}` } });
    if (method === "POST" && ["/collect", "/analyze"].includes(path)) {
      const task: TaskRun = {
        id: `task-${tasks.length}`,
        kind: path.slice(1),
        source_id: null,
        status: "queued",
        created_at: "2026-11-13T12:00:00Z",
        started_at: null,
        finished_at: null,
        added: 0,
        updated: 0,
        duplicates: 0,
        filtered: 0,
        failed: 0,
        error: null,
      };
      tasks.push(task);
      return route.fulfill({ json: task });
    }
    expect(method, `unexpected write ${path}`).toBe("GET");
    if (path === "/articles") {
      const q = url.searchParams.get("q");
      const items = q
        ? rows
            .filter((row) => (row.title_zh + row.title).includes(q))
            .slice(0, 6)
        : rows;
      return route.fulfill({
        json: {
          items: items.map(
            ({
              body: _body,
              attempts: _attempts,
              related: _related,
              raw_versions: _versions,
              ...item
            }) => item,
          ),
          total: items.length,
          page: 1,
          page_size: 20,
        },
      });
    }
    const article = path.match(/^\/articles\/([^/]+)(\/state|\/raw)?$/);
    if (article) {
      const value = details.get(article[1]);
      if (!value)
        return route.fulfill({ status: 404, json: { detail: "记录已失效" } });
      if (article[2] === "/raw")
        return route.fulfill({ json: [{ original: "x".repeat(2000) }] });
      if (article[2] === "/state") {
        const {
          id,
          reading_revision,
          is_read,
          is_favorite,
          status,
          analysis_error,
          summary_processing,
        } = value;
        return route.fulfill({
          json: {
            id,
            reading_revision,
            is_read,
            is_favorite,
            status,
            analysis_error,
            summary_processing,
          },
        });
      }
      return route.fulfill({ json: value });
    }
    const responses: Record<string, unknown> = {
      "/health": { status: "ok" },
      "/stats": {
        total: rows.length,
        unread: rows.filter((row) => !row.is_read).length,
        analyzed: 0,
        favorites: rows.filter((row) => row.is_favorite).length,
        active_tasks: tasks.filter((task) =>
          ["running", "queued"].includes(task.status),
        ).length,
        enabled_sources: 1,
      },
      "/sources": [makeArticle("one").source],
      "/categories": [],
      "/publishers": [],
      "/topics": dashboard.topics,
      "/research/views": [],
      "/research/watches": [],
      "/research/collections": [],
      "/settings": {
        llm_configured: true,
        llm_key_configured: false,
        llm_model: "fixture",
        scheduler_enabled: false,
      },
      "/tasks": tasks,
      "/recommendations": dashboard,
      "/recommendation-policy": dashboard.policy,
      "/preferences": { topics: dashboard.interests },
      "/projects": {
        items: url.searchParams.has("q") ? [] : [makeProject("one")],
        total: 1,
        counts: {},
        truncated: false,
      },
      "/chinese-summaries": {
        policy: { all_content: false },
        processing: 0,
        total: 0,
      },
      "/discovery/github-tracking": { items: [], truncated: false },
      "/discovery/coverage": { topics: [], sources: [] },
      "/discovery/runtime": null,
      "/discovery/audit": { sources: [], backfills: [] },
      "/projects/one/history": [],
      "/discovery/budget": {},
      "/discovery/github-catalog": {
        fixed_repositories: [],
        organizations: [],
      },
    };
    expect(path in responses, `unhandled fixture ${path}`).toBe(true);
    return route.fulfill({ json: responses[path] });
  });
  return { rows, details, calls, tasks, errors, overrides };
}

export async function animationLog(page: Page) {
  await page.addInitScript(() => {
    const original = Element.prototype.animate;
    const log: { element: string; first: unknown }[] = [];
    Object.assign(window, { motionLog: log });
    Element.prototype.animate = function (frames, options) {
      log.push({
        element: this.className,
        first: Array.isArray(frames) ? frames[0] : frames,
      });
      return original.call(this, frames, options);
    };
  });
}
export async function pageMotions(page: Page) {
  return page.evaluate(() =>
    (
      window as unknown as {
        motionLog: { element: string; first: { transform?: string } }[];
      }
    ).motionLog.filter((row) => row.element === "page-content"),
  );
}
