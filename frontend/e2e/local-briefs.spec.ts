import { expect, test } from "@playwright/test";
import type { ArticleDetail } from "../src/lib/api";
import type { CatalogPage } from "../src/lib/catalog";

test("persisted paper excerpts can be read and checked against their passages", async ({
  page,
  request,
}) => {
  test.skip(
    process.env.FS_LOCAL_BRIEFS_E2E !== "1",
    "Requires a prepared preview database",
  );
  const catalog: CatalogPage = await (
    await request.get("/api/catalog?section=papers")
  ).json();
  const row = catalog.items.find((item) => item.brief_kind === "translation");
  expect(row).toBeDefined();
  const detailPath = `/api/articles/${row!.id}`;
  const detail: ArticleDetail = await (await request.get(detailPath)).json();
  const brief = detail.local_brief!;
  expect(brief.passages?.length).toBeGreaterThan(0);
  const rowLocator = page.locator(`[data-article-id="${detail.id}"]`);
  const modelCalls: string[] = [];
  page.on("request", (req) => {
    if (
      req.method() === "POST" &&
      /\/api\/(?:analyze|collect|articles\/[^/]+\/retry|chinese-summaries\/prepare)(?:\?|$)/.test(
        req.url(),
      )
    )
      modelCalls.push(req.url());
  });
  try {
    await page.goto("/#/?board=papers");
    await expect(rowLocator).toContainText(row!.excerpt!);
    await page.reload();
    await rowLocator.locator(".catalog-title").click();
    const reader = page.getByRole("dialog");
    await expect(reader.getByText(brief.text!, { exact: true })).toBeVisible();
    await reader.getByText("核对原文片段", { exact: true }).click();
    await expect(
      reader
        .getByRole("region", { name: "中文预读" })
        .getByText(brief.passages![0], { exact: true }),
    ).toBeVisible();
    await reader.getByRole("button", { name: "原文", exact: true }).click();
    await expect(
      reader.getByRole("button", { name: "原文", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Escape");
    await expect(reader).toHaveCount(0);
    await page.goto("/#/settings");
    await expect(
      page.getByRole("region", { name: "本地中文预读" }),
    ).toContainText("条目摘要");
    expect(modelCalls).toEqual([]);
  } finally {
    const current = await (await request.get(`${detailPath}/state`)).json();
    if (current.is_read !== detail.is_read)
      await request.patch(`${detailPath}?view=flags`, {
        headers: { "X-FrontierSignal": "1" },
        data: { is_read: detail.is_read },
      });
  }
});
