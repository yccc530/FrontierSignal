import { expect, test } from "@playwright/test";
import {
  makeArticle,
  makeDashboard,
  makeRecommendation,
} from "../src/test-fixtures";
import type { ArticleList } from "../src/lib/api";

for (const width of [1024, 1440]) {
  test(`lightweight lists fetch the full article on open at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1000 });
    const detail = {
      ...makeArticle("list-fixture"),
      title: "Audio research fixture",
      title_zh: "音频研究测试论文",
      summary_zh: "这是一条用于验证列表与详情的中文摘要。",
      body: "Full original body is fetched only when the detail opens.",
      raw_versions: 1,
      related: [],
      attempts: [],
    };
    const light: ArticleList = {
      id: detail.id,
      source_id: detail.source_id,
      source: {
        id: detail.source_id,
        name: "测试来源",
        kind: "arxiv",
        trust: "community",
      },
      title: detail.title,
      title_zh: detail.title_zh,
      summary_zh: detail.summary_zh,
      author: null,
      original_url: detail.original_url,
      published_at: null,
      source_updated_at: null,
      collected_at: detail.collected_at,
      status: "analyzed",
      analysis_error: null,
      is_read: false,
      is_favorite: false,
      category: null,
      score: 60,
      technical_topics: ["audio"],
      metrics: { authors: ["Fixture author"] },
    };
    const dashboard = makeDashboard();
    dashboard.sections = [
      {
        id: "papers",
        title: "最新前沿论文",
        window: "近 14 天",
        items: [makeRecommendation(detail.id, { article: light })],
      },
    ];
    const listViews: string[] = [];
    let detailReads = 0;
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url());
      const path = url.pathname;
      if (route.request().method() === "PATCH") {
        Object.assign(detail, route.request().postDataJSON());
        return route.fulfill({
          json: {
            id: detail.id,
            is_read: detail.is_read,
            is_favorite: detail.is_favorite,
          },
        });
      }
      if (route.request().method() !== "GET")
        return route.fulfill({ json: { recorded: 1 } });
      if (path === "/api/recommendations" || path === "/api/articles") {
        listViews.push(url.searchParams.get("view") || "full");
        return route.fulfill({
          json:
            path === "/api/recommendations"
              ? dashboard
              : {
                  items: [light],
                  total: 1,
                  page: 1,
                  page_size: 20,
                },
        });
      }
      if (path === `/api/articles/${detail.id}`) {
        detailReads += 1;
        return route.fulfill({ json: detail });
      }
      if (path === `/api/articles/${detail.id}/state`)
        return route.fulfill({
          json: {
            id: detail.id,
            is_read: detail.is_read,
            is_favorite: detail.is_favorite,
            reading_revision: "fixture",
            status: detail.status,
          },
        });
      if (["/api/sources", "/api/categories", "/api/publishers"].includes(path))
        return route.fulfill({ json: [] });
      if (path === "/api/topics")
        return route.fulfill({ json: dashboard.topics });
      if (path === "/api/settings")
        return route.fulfill({ json: { llm_configured: false } });
      return route.fulfill({ json: {} });
    });
    await page.goto("/#/?tab=papers");
    await expect(
      page.getByRole("button", { name: detail.title_zh, exact: true }),
    ).toBeVisible();
    expect(detailReads).toBe(0);
    await page
      .getByRole("button", { name: detail.title_zh, exact: true })
      .click();
    await expect(page.getByRole("dialog")).toContainText(detail.summary_zh);
    await page.getByText("查看原始标题与正文", { exact: true }).click();
    await expect(page.getByRole("dialog")).toContainText(detail.body);
    expect(detailReads).toBeGreaterThan(0);
    await page.keyboard.press("Escape");
    await page.goto("/#/feed?topic=audio");
    await expect(page.getByTestId("article-row")).toHaveCount(1);
    await page
      .getByRole("button", { name: detail.title_zh, exact: true })
      .click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.getByText("查看原始标题与正文", { exact: true }).click();
    await expect(page.getByRole("dialog")).toContainText(detail.body);
    expect(listViews.length).toBeGreaterThanOrEqual(2);
    expect(listViews.every((view) => view === "list")).toBe(true);
    expect(errors).toEqual([]);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: `../.runtime/read-list-detail-${width}.png`,
    });
  });
}
