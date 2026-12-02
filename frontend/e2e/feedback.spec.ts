import { expect, test, type Page } from "@playwright/test";
import { desktopWidths, interactionFixture } from "./interaction-fixtures";

type Entry = { id: string; target: string; duration: number; delay: number };
async function observe(page: Page) {
  await page.addInitScript(() => {
    const entries: Entry[] = [];
    Object.assign(window, { feedbackLog: entries, readerEntries: 0 });
    const original = Element.prototype.animate;
    Element.prototype.animate = function (frames, options) {
      if (typeof options === "object" && options.id?.startsWith("feedback-"))
        entries.push({
          id: options.id,
          target: this.className.toString(),
          duration: Number(options.duration),
          delay: Number(options.delay || 0),
        });
      return original.call(this, frames, options);
    };
    document.addEventListener("animationstart", (event) => {
      if (event.animationName === "reader-in")
        (window as unknown as { readerEntries: number }).readerEntries++;
    });
  });
}
const entries = (page: Page, id?: string) =>
  page.evaluate(
    (name) =>
      (window as unknown as { feedbackLog: Entry[] }).feedbackLog.filter(
        (row) => !name || row.id === `feedback-${name}`,
      ),
    id,
  );
const settle = (page: Page) =>
  page.evaluate(async () => {
    await Promise.all(
      document
        .getAnimations()
        .map((animation) => animation.finished.catch(() => {})),
    );
  });

test("recommendation topics and project scope use local motion without page transitions", async ({
  page,
}) => {
  const fixture = await interactionFixture(page);
  await observe(page);
  await page.goto("/#/?view=curated");
  await page.getByRole("tab", { name: /^论文/ }).click();
  await expect.poll(async () => (await entries(page, "tab")).length).toBe(1);
  await page
    .getByRole("navigation", { name: "技术方向" })
    .getByRole("link", { name: "大模型", exact: true })
    .click();
  await expect
    .poll(async () => (await entries(page, "list")).length)
    .toBeGreaterThan(0);
  await page
    .getByRole("navigation", { name: "主导航" })
    .getByRole("link", { name: "开源项目", exact: true })
    .click();
  await expect(page.getByTestId("project-item")).toHaveCount(1);
  await page.getByRole("button", { name: /^全部项目/ }).click();
  await expect.poll(async () => (await entries(page, "tab")).length).toBe(2);
  const count = (await entries(page, "list")).length;
  await page
    .getByRole("combobox", { name: "项目技术主题" })
    .selectOption("llm");
  await expect
    .poll(async () => (await entries(page, "list")).length)
    .toBeGreaterThan(count);
  await page
    .getByTestId("project-item")
    .getByRole("button", { name: /^收藏 / })
    .click();
  await expect.poll(async () => (await entries(page, "action")).length).toBe(1);
  expect(fixture.errors).toEqual([]);
});

test("pagination animates only visible rows and retains the selected page", async ({
  page,
}) => {
  const fixture = await interactionFixture(page);
  await observe(page);
  fixture.overrides.push(async (route, url) => {
    if (url.pathname !== "/api/articles") return false;
    const pageNumber = Number(url.searchParams.get("page") || 1);
    await route.fulfill({
      json: {
        items: fixture.rows.map((row) => ({
          ...row,
          title_zh: `第 ${pageNumber} 页 ${row.title_zh}`,
        })),
        total: 40,
        page: pageNumber,
        page_size: 20,
      },
    });
    return true;
  });
  await page.goto("/#/feed");
  await page.getByRole("button", { name: "下一页", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "第 2 页 阅读条目 one", exact: true }),
  ).toBeAttached();
  await expect(page).toHaveURL(/page=2/);
  await expect
    .poll(async () => (await entries(page, "list")).length)
    .toBeGreaterThan(0);
  expect((await entries(page, "list")).length).toBeLessThanOrEqual(6);
  expect(fixture.errors).toEqual([]);
});

for (const width of desktopWidths) {
  test(`local feedback and stable reader at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 950 });
    const fixture = await interactionFixture(page);
    await observe(page);
    await page.goto("/#/feed");
    await expect(page.getByTestId("article-row")).toHaveCount(20);
    expect(await entries(page)).toEqual([]);
    await page.getByRole("tab", { name: "论文", exact: true }).click();
    await expect.poll(async () => (await entries(page, "tab")).length).toBe(1);
    await page.getByRole("textbox", { name: "搜索资讯" }).fill("阅读条目");
    await page.getByRole("textbox", { name: "搜索资讯" }).press("Enter");
    await expect
      .poll(async () => (await entries(page, "list")).length)
      .toBeGreaterThan(0);
    const list = await entries(page, "list");
    expect(list.length).toBeLessThanOrEqual(6);
    expect(
      Math.max(...list.map((row) => row.duration + row.delay)),
    ).toBeLessThanOrEqual(250);
    await settle(page);
    await page
      .getByRole("button", { name: "阅读条目 one", exact: true })
      .click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.locator(".summary-text")).toBeVisible();
    await settle(page);
    expect(await entries(page, "reading")).toEqual([]);
    const listWidth = await page
      .locator(".feed-list")
      .evaluate((node) => node.getBoundingClientRect().width);
    await dialog.locator(".related-row").click();
    await expect(
      dialog.getByRole("heading", { name: "阅读条目 two", exact: true }),
    ).toBeFocused();
    await expect
      .poll(async () => (await entries(page, "reading")).length)
      .toBe(1);
    await settle(page);
    expect(
      await dialog.locator(".detail-scroll").evaluate((node) => node.scrollTop),
    ).toBe(0);
    expect(
      await page.evaluate(
        () => (window as unknown as { readerEntries: number }).readerEntries,
      ),
    ).toBe(1);
    expect(
      await page
        .locator(".feed-list")
        .evaluate((node) => node.getBoundingClientRect().width),
    ).toBe(listWidth);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      ),
    ).toBe(false);
    expect(
      await dialog.evaluate((node) => node.scrollWidth > node.clientWidth),
    ).toBe(false);
    await page.screenshot({ path: `../.runtime/feedback-reader-${width}.png` });
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "阅读条目 one", exact: true }),
    ).toBeFocused();
    expect(fixture.errors).toEqual([]);
    expect(
      fixture.calls.some((call) =>
        ["/collect", "/analyze"].includes(call.path),
      ),
    ).toBe(false);
  });
}

test("slow filter requests keep content, latest selection wins, polling and POP do not replay", async ({
  page,
}) => {
  const fixture = await interactionFixture(page);
  await observe(page);
  await page.clock.install();
  let release!: () => void;
  const delayed = new Promise<void>((done) => {
    release = done;
  });
  fixture.overrides.push(async (route, url) => {
    if (
      url.pathname !== "/api/articles" ||
      url.searchParams.get("content_type") !== "papers"
    )
      return false;
    await delayed;
    await route
      .fulfill({ json: { items: [], total: 0, page: 1, page_size: 20 } })
      .catch(() => {});
    return true;
  });
  await page.goto("/#/feed");
  await expect(page.getByTestId("article-row")).toHaveCount(20);
  await page.getByRole("tab", { name: "论文", exact: true }).click();
  await expect
    .poll(() =>
      fixture.calls.some(
        (call) =>
          call.path === "/articles" &&
          call.query.includes("content_type=papers"),
      ),
    )
    .toBe(true);
  expect(await entries(page, "tab")).toEqual([]);
  await expect(page.getByTestId("article-row")).toHaveCount(20);
  await page.getByRole("tab", { name: "工具", exact: true }).click();
  release();
  await expect.poll(async () => (await entries(page, "tab")).length).toBe(1);
  await expect(page.getByTestId("article-row")).toHaveCount(20);
  const reads = fixture.calls.filter(
    (call) => call.path === "/articles",
  ).length;
  await page.clock.runFor(31000);
  await expect
    .poll(
      () => fixture.calls.filter((call) => call.path === "/articles").length,
    )
    .toBeGreaterThan(reads);
  expect(await entries(page, "tab")).toHaveLength(1);
  await page.goBack();
  await expect(
    page.getByRole("tab", { name: "论文", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  expect(await entries(page, "tab")).toHaveLength(1);
  expect(fixture.errors).toEqual([]);
});

test("flag feedback waits for acknowledgment and failure rolls back without success motion", async ({
  page,
}) => {
  const fixture = await interactionFixture(page);
  await observe(page);
  let release!: () => void;
  const delayed = new Promise<void>((done) => {
    release = done;
  });
  let fail = false;
  fixture.overrides.push(async (route, url) => {
    if (
      url.pathname !== "/api/articles/one" ||
      route.request().method() !== "PATCH"
    )
      return false;
    if (fail) {
      await route.fulfill({ status: 503, json: { detail: "写入被拒绝" } });
      return true;
    }
    await delayed;
    return false;
  });
  await page.goto("/#/feed");
  const row = page.getByTestId("article-row").first();
  await row.getByRole("button", { name: "收藏", exact: true }).click();
  await expect(
    row.getByRole("button", { name: "取消收藏", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  expect(await entries(page, "action")).toEqual([]);
  release();
  await expect.poll(async () => (await entries(page, "action")).length).toBe(1);
  fail = true;
  await row.getByRole("button", { name: "取消收藏", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("写入被拒绝");
  await expect(
    row.getByRole("button", { name: "取消收藏", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  expect(await entries(page, "action")).toHaveLength(1);
  expect(fixture.errors).toEqual([]);
});

test("manual revision and clipboard feedback use actual results, not state polling", async ({
  page,
}) => {
  const fixture = await interactionFixture(page);
  await observe(page);
  await page.clock.install();
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async () => {
          if ((window as unknown as { copyFails: boolean }).copyFails)
            throw new Error("剪贴板不可用");
        },
      },
    });
  });
  await page.goto("/#/feed");
  await page.getByRole("button", { name: "阅读条目 one", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator(".summary-text")).toBeVisible();
  const previous = await dialog.locator(".summary-text").innerText();
  Object.assign(fixture.details.get("one")!, {
    reading_revision: "v2",
    summary_zh: "新的可核对摘要",
    title_zh: "更新后的标题",
  });
  await page.clock.runFor(31000);
  await expect(
    dialog.getByRole("button", { name: "读取新版本" }),
  ).toBeVisible();
  expect(await entries(page, "update")).toEqual([]);
  await expect(dialog.locator(".summary-text")).toHaveText(previous);
  await dialog.getByRole("button", { name: "读取新版本" }).click();
  await expect(dialog.locator(".summary-text")).toHaveText("新的可核对摘要");
  await expect.poll(async () => (await entries(page, "update")).length).toBe(2);
  await dialog
    .getByRole("button", { name: "复制原文链接", exact: true })
    .click();
  await expect(
    dialog.getByRole("button", { name: "已复制原文链接" }),
  ).toBeVisible();
  await expect.poll(async () => (await entries(page, "action")).length).toBe(1);
  await page.clock.runFor(1900);
  await page.evaluate(() => Object.assign(window, { copyFails: true }));
  await dialog
    .getByRole("button", { name: "复制原文链接", exact: true })
    .click();
  await expect(dialog.getByRole("alert")).toContainText("剪贴板不可用");
  expect(await entries(page, "action")).toHaveLength(1);
  expect(fixture.errors).toEqual([]);
});

test("dynamic reduced motion cancels local effects and allows immediate reader close", async ({
  page,
}) => {
  const fixture = await interactionFixture(page);
  await observe(page);
  await page.goto("/#/feed");
  await page.getByRole("tab", { name: "论文", exact: true }).click();
  await expect.poll(async () => (await entries(page, "tab")).length).toBe(1);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document
            .getAnimations()
            .filter((animation) => animation.id.startsWith("feedback-")).length,
      ),
    )
    .toBe(0);
  await page.getByRole("tab", { name: "工具", exact: true }).click();
  expect(await entries(page, "tab")).toHaveLength(1);
  await page.getByRole("button", { name: "阅读条目 one", exact: true }).click();
  await page.getByRole("dialog").locator(".related-row").click();
  await expect(
    page
      .getByRole("dialog")
      .getByRole("heading", { name: "阅读条目 two", exact: true }),
  ).toBeVisible();
  expect(await entries(page, "reading")).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator("body")).not.toHaveAttribute("data-scroll-locked");
  expect(fixture.errors).toEqual([]);
});
