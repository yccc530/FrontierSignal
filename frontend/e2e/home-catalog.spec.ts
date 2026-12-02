import { expect, test } from "@playwright/test";
import type { CatalogPage } from "../src/lib/catalog";

test.describe("隔离库存首页", () => {
  test.skip(process.env.FS_CATALOG_E2E !== "1", "需要已填充的隔离预览库");

  test("首页包含真实项目，页码、排序和搜索可恢复", async ({
    page,
    request,
  }) => {
    const json = async (query: string): Promise<CatalogPage> => {
      const res = await request.get(`/api/catalog?${query}`);
      expect(res.ok()).toBe(true);
      return res.json();
    };
    const initial = await json("");
    const rows = page.getByTestId("catalog-row");
    await page.goto("/#/");
    await expect(rows).toHaveCount(30);
    await expect(rows.first()).toHaveAttribute(
      "data-article-id",
      initial.items[0].id,
    );
    await expect(rows.first()).toContainText("GitHub");
    await expect(
      page.getByRole("navigation", { name: "主导航" }).getByRole("link"),
    ).toHaveCount(7);
    const pager = page.getByRole("navigation", { name: "顶部分页" });
    await pager.getByRole("link", { name: "第 2 页", exact: true }).click();
    const second = await json("page=2");
    await expect(rows.first()).toHaveAttribute(
      "data-article-id",
      second.items[0].id,
    );
    expect(initial.items.map((r) => r.id)).not.toContain(second.items[0].id);
    await page.reload();
    await expect(
      pager.getByRole("link", { name: "第 2 页", exact: true }),
    ).toHaveAttribute("aria-current", "page");
    const last = Math.ceil(initial.total / 30);
    await page.getByLabel("跳转页码").fill(String(last));
    await page.getByRole("button", { name: "跳转", exact: true }).click();
    await expect(pager.getByRole("button", { name: "下一页" })).toBeDisabled();
    await expect(rows).toHaveCount(initial.total - (last - 1) * 30);
    await page.getByRole("button", { name: "累计 Stars", exact: true }).click();
    await expect(page).toHaveURL(/board=projects/);
    const stars = await json("section=projects&sort=stars");
    await expect(rows.first()).toHaveAttribute(
      "data-article-id",
      stars.items[0].id,
    );
    expect(stars.items.map((r) => r.stars!)).toEqual(
      stars.items.map((r) => r.stars!).sort((a, b) => b - a),
    );
    const metric = page.locator(".catalog-metric").first();
    await expect(metric).toContainText(
      stars.items[0].stars!.toLocaleString("zh-CN"),
    );
    await page.getByRole("button", { name: "降序，切换为升序" }).click();
    const low = await json("section=projects&sort=stars&direction=asc");
    await expect(rows.first()).toHaveAttribute(
      "data-article-id",
      low.items[0].id,
    );
    await page.getByRole("button", { name: "项目热度", exact: true }).click();
    const heat = await json("section=projects&sort=heat");
    await expect(
      page.getByText(`GitHub 日榜 · ${heat.heat_day} (UTC)`),
    ).toBeVisible();
    await expect(rows.first()).toHaveAttribute(
      "data-article-id",
      heat.items[0].id,
    );
    const search = page.getByRole("textbox", { name: "搜索当前目录" });
    await search.fill(stars.items[0].repository!);
    await search.press("Enter");
    await expect(rows.first()).toContainText(stars.items[0].repository!);
    await page.reload();
    await expect(search).toHaveValue(stars.items[0].repository!);
    await search.fill("unmatched-frontend-catalog-911ec20");
    await search.press("Enter");
    await expect(
      page.getByRole("heading", { name: "没有匹配的资料" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "清除搜索" }).click();
    await expect(rows).toHaveCount(30);
  });

  test("新增项目口径、勾收藏和右侧阅读器", async ({ page, request }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/#/");
    await page
      .getByRole("navigation", { name: "项目目录" })
      .getByRole("link", { name: "新增项目" })
      .click();
    await expect(page.getByRole("heading", { name: "新增项目" })).toBeVisible();
    await page.getByRole("button", { name: "仓库新建", exact: true }).click();
    await page.getByLabel("新增项目时间范围").selectOption("90");
    await page.getByLabel("每页条数").selectOption("50");
    const data: CatalogPage = await (
      await request.get(
        "/api/catalog?section=new&basis=created&days=90&page_size=50",
      )
    ).json();
    const rows = page.getByTestId("catalog-row");
    await expect(rows).toHaveCount(data.items.length);
    const item = data.items[5];
    const next = data.items[6];
    const row = rows.nth(5);
    await expect(row).toHaveAttribute("data-article-id", item.id);
    const opener = row.locator(".catalog-title");
    await opener.scrollIntoViewIfNeeded();
    try {
      await row
        .getByRole("button", {
          name: item.is_favorite ? "取消收藏" : "收藏",
          exact: true,
        })
        .click();
      await expect
        .poll(
          async () =>
            (await (await request.get(`/api/articles/${item.id}/state`)).json())
              .is_favorite,
        )
        .toBe(!item.is_favorite);
      await opener.click();
      const dialog = page.getByRole("dialog");
      await expect(
        dialog.getByRole("navigation", { name: "列表连续阅读" }),
      ).toContainText(`6 / ${data.items.length}`);
      await dialog.getByRole("button", { name: "下一篇", exact: true }).click();
      await expect(
        dialog.getByRole("navigation", { name: "列表连续阅读" }),
      ).toContainText(`7 / ${data.items.length}`);
      await page.keyboard.press("Escape");
      await expect(opener).toBeFocused();
      await page.reload();
      await expect(
        page.getByRole("button", { name: "仓库新建", exact: true }),
      ).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByLabel("新增项目时间范围")).toHaveValue("90");
      await expect(page.getByLabel("每页条数")).toHaveValue("50");
    } finally {
      for (const r of [item, next])
        expect(
          (
            await request.patch(`/api/articles/${r.id}?view=flags`, {
              headers: { "X-FrontierSignal": "1" },
              data: { is_favorite: r.is_favorite, is_read: r.is_read },
            })
          ).ok(),
        ).toBe(true);
    }
    expect(errors).toEqual([]);
  });
});

test("读取目录失败后可以原地重试", async ({ page }) => {
  let fail = true;
  await page.route("**/api/catalog?**", (route) =>
    route.fulfill(
      fail
        ? { status: 503, json: { detail: "目录读取中断" } }
        : {
            json: {
              items: [],
              total: 0,
              page: 1,
              page_size: 30,
              counts: {},
              sort: "mixed",
              heat_day: "2026-11-18",
            },
          },
    ),
  );
  await page.goto("/#/");
  await expect(page.getByRole("alert")).toContainText("目录读取中断");
  fail = false;
  await page.getByRole("button", { name: "重试读取目录" }).click();
  await expect(
    page.getByRole("heading", { name: "没有匹配的资料" }),
  ).toBeVisible();
});
