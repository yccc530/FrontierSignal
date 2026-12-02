import { expect, test, type Page } from "@playwright/test";
import { interactionFixture, reading } from "./interaction-fixtures";

async function streamFixture(page: Page) {
  const fixture = await interactionFixture(page);
  const rows = Array.from({ length: 52 }, (_, i) =>
    reading(`story-${String(i + 1).padStart(2, "0")}`),
  );
  rows.forEach((row) => fixture.details.set(row.id, row));
  const controls = { failPage: 0, overlap: false };
  fixture.overrides.push(async (route, url) => {
    if (url.pathname !== "/api/articles") return false;
    const query = url.searchParams;
    const number = Number(query.get("page") || 1);
    if (controls.failPage === number) {
      await route.fulfill({
        status: 503,
        json: { detail: "本批资料暂不可用" },
      });
      return true;
    }
    const matches = rows.filter(
      (row, i) =>
        (!query.get("content_type") ||
          query.get("content_type") === (i % 2 ? "models" : "papers")) &&
        (!query.get("q") || row.title_zh!.includes(query.get("q")!)) &&
        (!query.has("read") || row.is_read === (query.get("read") === "true")),
    );
    const start = (number - 1) * 20;
    const batch = matches.slice(start, start + 20);
    if (number === 2 && controls.overlap) batch.unshift(matches[start - 1]);
    const items = batch.map(
      ({ body: _body, attempts: _attempts, related: _related, ...item }) =>
        item,
    );
    await route.fulfill({
      json: { items, total: matches.length, page: number, page_size: 20 },
    });
    return true;
  });
  return { ...fixture, controls };
}

test("curated search and sidebar categories survive refresh and narrow the same list", async ({
  page,
}) => {
  const fixture = await streamFixture(page);
  await page.goto("/#/?view=curated");
  await expect(
    page.getByRole("navigation", { name: "主导航" }).getByRole("link"),
  ).toHaveCount(7);
  const homeSearch = page.getByRole("textbox", {
    name: "搜索资讯库",
    exact: true,
  });
  await homeSearch.fill("story-1");
  await homeSearch.press("Enter");
  const rows = page.getByTestId("article-row");
  await expect(rows).toHaveCount(10);
  await expect(
    page.getByRole("textbox", { name: "搜索资讯", exact: true }),
  ).toHaveValue("story-1");
  const sidebar = page.locator(".sidebar");
  await sidebar.getByRole("tab", { name: "论文" }).click();
  await expect(rows).toHaveCount(5);
  await expect(page).toHaveURL(/content_type=papers/);
  await sidebar.getByText("技术方向", { exact: true }).click();
  await sidebar.getByRole("textbox", { name: "查找侧栏技术方向" }).fill("推理");
  await sidebar.getByRole("link", { name: "推理优化" }).click();
  await expect(page).toHaveURL(/topic=inference/);
  await page
    .getByRole("group", { name: "阅读范围" })
    .getByRole("button", { name: "未读", exact: true })
    .click();
  await page.reload();
  await expect(rows).toHaveCount(5);
  await expect(sidebar.getByRole("tab", { name: "论文" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(
    page.getByRole("textbox", { name: "搜索资讯", exact: true }),
  ).toHaveValue("story-1");
  const filters = new URLSearchParams(
    fixture.calls.filter((c) => c.path === "/articles").at(-1)!.query,
  );
  expect(Object.fromEntries(filters)).toMatchObject({
    q: "story-1",
    content_type: "papers",
    topic: "inference",
    read: "false",
    view: "list",
  });
  expect(fixture.errors).toEqual([]);
});

test("scroll appends unique rows, recovers a failed page, and the original reader returns to the same result", async ({
  page,
}) => {
  const fixture = await streamFixture(page);
  fixture.controls.failPage = 2;
  fixture.controls.overlap = true;
  await page.goto("/#/feed");
  const rows = page.getByTestId("article-row");
  await expect(rows).toHaveCount(20);
  const railTop = (await page.locator(".sidebar").boundingBox())!.y;
  await page.locator(".stream-end").scrollIntoViewIfNeeded();
  const retry = page.getByRole("button", { name: "重试加载" });
  await expect(retry).toBeVisible();
  await expect(rows).toHaveCount(20);
  fixture.controls.failPage = 0;
  await retry.click();
  await expect(rows).toHaveCount(40);
  expect(
    await rows.evaluateAll(
      (nodes) =>
        new Set(nodes.map((n) => n.getAttribute("data-article-id"))).size,
    ),
  ).toBe(40);
  expect((await page.locator(".sidebar").boundingBox())!.y).toBe(railTop);
  const opener = page.getByRole("button", {
    name: "阅读条目 story-26",
    exact: true,
  });
  await opener.scrollIntoViewIfNeeded();
  const position = await page.evaluate(() => window.scrollY);
  await opener.click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("heading", { name: "阅读条目 story-26" }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("navigation", { name: "列表连续阅读" }),
  ).toContainText("26 / 40");
  await dialog.getByRole("button", { name: "原文", exact: true }).click();
  await expect(dialog.locator(".reading-body")).toContainText("original body");
  await dialog.locator(".reader-prose").hover();
  await page.mouse.wheel(0, 800);
  await expect
    .poll(() => dialog.locator(".reader-prose").evaluate((n) => n.scrollTop))
    .toBeGreaterThan(200);
  await dialog.getByRole("button", { name: "下一篇", exact: true }).click();
  await expect(
    dialog.getByRole("heading", { name: "阅读条目 story-27" }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "原文", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  expect(
    await dialog.locator(".reader-prose").evaluate((n) => n.scrollTop),
  ).toBe(0);
  await dialog.getByRole("button", { name: "上一篇", exact: true }).click();
  await expect(
    dialog.getByRole("heading", { name: "阅读条目 story-26" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(opener).toBeFocused();
  await expect
    .poll(() => page.evaluate((y) => Math.abs(window.scrollY - y), position))
    .toBeLessThan(4);
  await page.locator(".stream-end").scrollIntoViewIfNeeded();
  await expect(rows).toHaveCount(52);
  await expect(page.getByText("已到末尾 · 52 条资料")).toBeVisible();
  const previousScroll = await page.evaluate(() => window.scrollY);
  await page
    .locator(".sidebar")
    .getByRole("tab", { name: "模型", exact: true })
    .click();
  await expect(rows).toHaveCount(20);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  await page.goBack();
  await expect(rows).toHaveCount(52);
  await expect
    .poll(() =>
      page.evaluate((y) => Math.abs(window.scrollY - y), previousScroll),
    )
    .toBeLessThan(4);
  expect(fixture.errors).toEqual([]);
});

test("unread reading queue keeps its order as opened records leave the list", async ({
  page,
}) => {
  const fixture = await streamFixture(page);
  await page.goto("/#/feed?read=false");
  await page
    .getByRole("button", { name: "阅读条目 story-01", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("navigation", { name: "列表连续阅读" }),
  ).toContainText("1 / 20");
  await dialog.getByRole("button", { name: "下一篇", exact: true }).click();
  await expect(
    dialog.getByRole("heading", { name: "阅读条目 story-02" }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "下一篇", exact: true }).click();
  await expect(
    dialog.getByRole("heading", { name: "阅读条目 story-03" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("article-row").first()).toContainText(
    "story-04",
  );
  expect(
    fixture.calls.filter((c) => c.method === "PATCH").map((c) => c.path),
  ).toEqual(["/articles/story-01", "/articles/story-02", "/articles/story-03"]);
  expect(fixture.errors).toEqual([]);
});
