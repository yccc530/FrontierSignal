import { expect, test } from "@playwright/test";
import {
  makeArticle,
  makeDashboard,
  makeRecommendation,
} from "../src/test-fixtures";
import type { ArticleDetail } from "../src/lib/api";

for (const width of [1024, 1280, 1440, 1920]) {
  test(`reading stays pinned and flag writes do not rerank at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.clock.install();
    const detail: ArticleDetail = {
      ...makeArticle("reading"),
      reading_revision: "v1",
      title_zh: "初始中文标题",
      summary_zh: "初始中文摘要。",
      evidence: "初始证据。",
      body: "Original reading version one.\n".repeat(250),
      raw_versions: 1,
      attempts: [],
      related: [],
      summary_processing: {
        can_retry: false,
        rounds: 1,
        round_limit: 3,
        next_attempt_at: null,
      },
    };
    const dashboard = makeDashboard({
      sections: [
        {
          id: "papers",
          title: "最新前沿论文",
          window: "近 14 天",
          items: [makeRecommendation("reading", { article: { ...detail } })],
        },
      ],
    });
    let fullReads = 0,
      stateReads = 0,
      recommendationReads = 0;
    let rejectFavorite = true;
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/api/**", async (route) => {
      const request = route.request(),
        url = new URL(request.url()),
        path = url.pathname;
      if (request.method() === "PATCH") {
        expect(url.searchParams.get("view")).toBe("flags");
        const flags = request.postDataJSON();
        if (flags.is_favorite && rejectFavorite) {
          rejectFavorite = false;
          return route.fulfill({
            status: 503,
            json: { detail: "暂时无法保存收藏" },
          });
        }
        Object.assign(detail, flags);
        return route.fulfill({
          json: {
            id: detail.id,
            is_read: detail.is_read,
            is_favorite: detail.is_favorite,
          },
        });
      }
      if (request.method() !== "GET")
        return route.fulfill({ json: { recorded: 1 } });
      if (path === "/api/recommendations") {
        recommendationReads++;
        return route.fulfill({ json: dashboard });
      }
      if (path === "/api/articles/reading") {
        fullReads++;
        return route.fulfill({ json: detail });
      }
      if (path === "/api/articles/reading/state") {
        stateReads++;
        const {
          id,
          reading_revision,
          is_read,
          is_favorite,
          status,
          analysis_error,
          summary_processing,
        } = detail;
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
      if (["/api/sources", "/api/categories", "/api/topics"].includes(path))
        return route.fulfill({ json: [] });
      return route.fulfill({ json: {} });
    });
    await page.goto("/#/?tab=papers");
    await page
      .getByRole("button", { name: "初始中文标题", exact: true })
      .click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("初始中文摘要。")).toBeVisible();
    await expect.poll(() => stateReads).toBeGreaterThan(0);
    await expect(
      dialog.getByRole("button", { name: "标为未读" }),
    ).toBeEnabled();
    await dialog.getByText("查看原始标题与正文", { exact: true }).click();
    const scroll = dialog.locator(".detail-scroll");
    await scroll.evaluate((element) => {
      element.scrollTop = 400;
    });
    const before = await scroll.evaluate((element) => element.scrollTop);
    const beforeTop = await scroll.evaluate(
      (element) => element.getBoundingClientRect().top,
    );
    Object.assign(detail, {
      reading_revision: "v2",
      title_zh: "更新后的中文标题",
      summary_zh: "更新后的中文摘要。",
      evidence: "更新后的证据。",
      body: "Updated original version two.\n".repeat(250),
    });
    await page.clock.runFor(30100);
    await expect(dialog.getByText("内容已更新", { exact: true })).toBeVisible();
    expect(
      await scroll.evaluate((element) => element.getBoundingClientRect().top),
    ).toBeCloseTo(beforeTop, 0);
    expect(await scroll.evaluate((element) => element.scrollTop)).toBeCloseTo(
      before,
      0,
    );
    await expect(dialog.locator(".reading-body")).toContainText(
      "Original reading version one.",
    );
    await expect(dialog.getByText("更新后的中文摘要。")).toHaveCount(0);
    expect(fullReads).toBe(1);
    await page.screenshot({ path: `../.runtime/reading-pinned-${width}.png` });
    await dialog.getByRole("button", { name: "收藏", exact: true }).click();
    await expect(dialog.getByText("暂时无法保存收藏")).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: "收藏", exact: true }),
    ).toBeEnabled();
    await dialog.getByRole("button", { name: "收藏", exact: true }).click();
    await expect(
      dialog.getByRole("button", { name: "取消收藏" }),
    ).toBeEnabled();
    expect(fullReads).toBe(1);
    expect(recommendationReads).toBe(1);
    await dialog.getByRole("button", { name: "读取新版本" }).click();
    await expect(
      dialog.getByRole("heading", { name: "更新后的中文标题" }),
    ).toBeVisible();
    await expect(dialog.locator(".reading-body")).toContainText(
      "Updated original version two.",
    );
    await expect(dialog.getByText("内容已更新", { exact: true })).toHaveCount(
      0,
    );
    expect(fullReads).toBe(2);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    const closedReads = stateReads;
    await page.clock.runFor(15100);
    expect(stateReads).toBe(closedReads);
    expect(recommendationReads).toBe(1);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    expect(errors).toEqual([]);
  });
}

for (const filter of ["favorite", "read"]) {
  test(`refills ${filter} filtered pages and repairs an empty last page`, async ({
    page,
  }) => {
    const items = Array.from({ length: 21 }, (_, index) => ({
      ...makeArticle(`row-${index}`),
      is_favorite: true,
    }));
    let listReads = 0,
      recommendationReads = 0;
    await page.route("**/api/**", async (route) => {
      const request = route.request(),
        url = new URL(request.url()),
        path = url.pathname;
      if (request.method() === "PATCH") {
        const item = items.find(
          (value) => path === `/api/articles/${value.id}`,
        )!;
        Object.assign(item, request.postDataJSON());
        return route.fulfill({
          json: {
            id: item.id,
            is_read: item.is_read,
            is_favorite: item.is_favorite,
          },
        });
      }
      if (path === "/api/articles") {
        listReads++;
        const selected = items.filter((item) =>
          filter === "favorite" ? item.is_favorite : !item.is_read,
        );
        const pageNumber = Number(url.searchParams.get("page") || 1);
        return route.fulfill({
          json: {
            items: selected.slice((pageNumber - 1) * 20, pageNumber * 20),
            total: selected.length,
            page: pageNumber,
            page_size: 20,
          },
        });
      }
      if (path === "/api/recommendations") recommendationReads++;
      if (
        [
          "/api/sources",
          "/api/topics",
          "/api/categories",
          "/api/publishers",
        ].includes(path)
      )
        return route.fulfill({ json: [] });
      if (path === "/api/stats")
        return route.fulfill({
          json: {
            favorites: items.filter((item) => item.is_favorite).length,
            unread: items.filter((item) => !item.is_read).length,
          },
        });
      return route.fulfill({ json: {} });
    });
    await page.goto(
      filter === "favorite"
        ? "/#/favorites?page=2"
        : "/#/feed?read=false&page=2",
    );
    await expect(page.getByTestId("article-row")).toHaveCount(1);
    await page
      .getByRole("button", {
        name: filter === "favorite" ? "取消收藏" : "标为已读",
        exact: true,
      })
      .click();
    await expect(page.getByTestId("article-row")).toHaveCount(20);
    await expect(page.getByText("第 1 / 1 页", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "下一页" })).toBeDisabled();
    expect(listReads).toBeGreaterThanOrEqual(3);
    expect(recommendationReads).toBe(0);
  });
}
