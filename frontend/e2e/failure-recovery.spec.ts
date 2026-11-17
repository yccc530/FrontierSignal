import { expect, test } from "@playwright/test";
import {
  makeArticle,
  makeDashboard,
  makeRecommendation,
} from "../src/test-fixtures";
import type { ArticleDetail } from "../src/lib/api";

for (const width of [1024, 1440, 1920]) {
  test(`failure diagnostics and bounded retry at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1000 });
    const detail: ArticleDetail = {
      ...makeArticle("retry-fixture"),
      title: "摘要重试测试论文",
      status: "failed",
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
          id: "failed",
          status: "failed",
          model: "fixture",
          created_at: "2026-11-13T00:00:00Z",
          error: "模型返回内容未通过格式或中文校验",
          error_code: "chinese",
          input_tokens: 123,
          output_tokens: 0,
          validation_errors: [
            { field: "summary_zh", code: "chinese_required" },
          ],
        },
      ],
    };
    const dashboard = makeDashboard({
      sections: [
        {
          id: "papers",
          title: "最新前沿论文",
          window: "近 14 天",
          items: [makeRecommendation(detail.id, { article: detail })],
        },
      ],
    });
    const errors: string[] = [],
      writes: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/api/**", async (route) => {
      const request = route.request(),
        path = new URL(request.url()).pathname;
      if (path === "/api/recommendations/seen")
        return route.fulfill({ json: { recorded: 1 } });
      if (
        path === `/api/articles/${detail.id}` &&
        request.method() === "PATCH"
      ) {
        expect(request.postDataJSON()).toEqual({ is_read: true });
        detail.is_read = true;
        return route.fulfill({ json: detail });
      }
      if (request.method() !== "GET") {
        writes.push(path);
        expect(path).toBe(`/api/articles/${detail.id}/retry`);
        detail.summary_processing!.can_retry = false;
        return route.fulfill({
          status: 202,
          json: { id: "task", status: "queued" },
        });
      }
      if (
        path === `/api/articles/${detail.id}` ||
        path === `/api/articles/${detail.id}/state`
      )
        return route.fulfill({ json: detail });
      if (path === "/api/recommendations")
        return route.fulfill({ json: dashboard });
      if (path === "/api/topics")
        return route.fulfill({ json: dashboard.topics });
      if (path === "/api/recommendation-policy")
        return route.fulfill({ json: dashboard.policy });
      if (path === "/api/settings")
        return route.fulfill({
          json: {
            llm_configured: true,
            llm_key_configured: true,
            llm_model: "fixture",
            llm_base_url: "https://example.com/v1",
            llm_timeout: 60,
            llm_max_retries: 2,
            llm_batch_size: 5,
            llm_json_mode: false,
            embedding_model: "",
            scheduler_enabled: true,
          },
        });
      if (path === "/api/chinese-summaries")
        return route.fulfill({
          json: {
            policy: { all_content: false },
            automatic: true,
            batch_size: 5,
            total: 10,
            ready: 5,
            queued: 0,
            processing: 0,
            retrying: 0,
            failed: 3,
            requeueable: 0,
            deferred: 1,
            excluded: 1,
            last_success_at: null,
          },
        });
      if (path === "/api/discovery/github-tracking")
        return route.fulfill({
          json: {
            items: [
              {
                full_name: "fixture/unavailable-repository",
                sampling_tier: "watch",
                error_code: "not_found",
                http_status: 404,
                error_stage: "repository",
                consecutive_failures: 2,
                last_attempt_at: "2026-11-13T00:00:00Z",
                last_success_at: null,
                next_attempt_at: "2026-11-13T12:00:00Z",
              },
            ],
            truncated: false,
          },
        });
      if (["/api/sources", "/api/categories", "/api/publishers"].includes(path))
        return route.fulfill({ json: [] });
      return route.fulfill({ json: {} });
    });
    await page.goto("/#/?tab=papers");
    await page
      .getByRole("button", { name: detail.title!, exact: true })
      .click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("中文摘要：须包含中文")).toBeVisible();
    await expect(dialog).toContainText("输入 123 / 输出 0 词元");
    await dialog.screenshot({
      path: `../.runtime/failure-detail-${width}.png`,
    });
    await dialog.getByRole("button", { name: "重试分析" }).click();
    await expect(dialog.getByRole("button", { name: "重试分析" })).toHaveCount(
      0,
    );
    expect(writes).toEqual([`/api/articles/${detail.id}/retry`]);
    await page.keyboard.press("Escape");
    await page.goto("/#/settings");
    await expect(
      page.getByRole("button", { name: "重试未完成摘要（最多 30 条）" }),
    ).toBeDisabled();
    const tracking = page.getByRole("region", {
      name: "GitHub 仓库跟踪",
      exact: true,
    });
    await expect(tracking).toContainText("仓库不可用或无访问权限 · HTTP 404");
    await expect(tracking).toContainText("连续失败 2 次");
    await tracking.scrollIntoViewIfNeeded();
    expect(
      await tracking.evaluate(
        (element) => element.scrollWidth <= element.clientWidth,
      ),
    ).toBeTruthy();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBeTruthy();
    await page.screenshot({
      path: `../.runtime/failure-tracking-${width}.png`,
    });
    expect(errors).toEqual([]);
  });
}
