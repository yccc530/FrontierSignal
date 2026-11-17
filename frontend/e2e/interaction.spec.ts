import { expect, test } from "@playwright/test";
import {
  animationLog,
  desktopWidths,
  interactionFixture,
  pageMotions,
} from "./interaction-fixtures";

for (const width of desktopWidths) {
  test(`shell, wrapped tabs and reader focus at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 950 });
    const fixture = await interactionFixture(page);
    await animationLog(page);
    await page.goto("/#/feed");
    await expect(page.getByTestId("article-row")).toHaveCount(20);
    expect(await pageMotions(page)).toHaveLength(0);
    expect(
      await page
        .locator(".nav-item")
        .first()
        .evaluate((node) => getComputedStyle(node).display),
    ).toBe("flex");
    const sidebar = page.locator(".sidebar");
    expect((await sidebar.boundingBox())!.width).toBe(width < 1280 ? 76 : 232);
    await page
      .getByRole("button", {
        name: width < 1280 ? "展开侧栏" : "折叠侧栏",
        exact: true,
      })
      .click();
    if (width < 1280)
      await page.getByRole("button", { name: "折叠侧栏", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "展开侧栏", exact: true }),
    ).toHaveAttribute("aria-expanded", "false");
    await page
      .getByRole("navigation", { name: "主导航" })
      .getByRole("link", { name: "运行任务", exact: true })
      .focus();
    await expect(page.getByRole("tooltip")).toContainText("运行任务");
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 1920, height: 950 });
    expect((await sidebar.boundingBox())!.width).toBe(76);
    await page.setViewportSize({ width, height: 950 });
    await page.reload();
    await expect(
      page.getByRole("button", { name: "展开侧栏", exact: true }),
    ).toBeVisible();
    const search = page.getByRole("textbox", { name: "搜索资讯" });
    await search.focus();
    await page.keyboard.press("Control+b");
    expect((await sidebar.boundingBox())!.width).toBe(76);
    await page.getByRole("heading", { level: 1 }).click();
    await page.keyboard.press("Control+b");
    expect((await sidebar.boundingBox())!.width).toBe(232);
    // Force the existing wrapping layout to exercise both axes at every width.
    await page.locator(".section-tabs").evaluate((element) => {
      (element as HTMLElement).style.maxWidth = "320px";
    });
    const tabs = page.getByRole("tablist", { name: "资讯内容分类" });
    await tabs.getByRole("tab", { name: "数据集" }).click();
    await expect(tabs.getByRole("tab", { name: "数据集" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect
      .poll(async () => {
        const selected = await tabs
          .getByRole("tab", { name: "数据集" })
          .boundingBox();
        const indicator = await tabs.locator(".tab-indicator").boundingBox();
        return (
          Math.abs(indicator!.y - (selected!.y + selected!.height - 2)) +
          Math.abs(indicator!.x - selected!.x)
        );
      })
      .toBeLessThan(3);
    expect(await pageMotions(page)).toHaveLength(0);
    await page.evaluate(() => window.scrollTo(0, 500));
    await expect(page.locator(".topbar")).toHaveClass(/is-scrolled/);
    expect((await page.locator(".topbar").boundingBox())!.y).toBe(0);
    expect((await tabs.boundingBox())!.y).toBeGreaterThanOrEqual(56);
    await page.evaluate(() => window.scrollTo(0, 0));
    const opener = page.getByRole("button", {
      name: "阅读条目 one",
      exact: true,
    });
    const listWidth = (await page.locator(".page-content").boundingBox())!
      .width;
    await opener.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("来源证据", { exact: true })).toBeVisible();
    expect((await dialog.boundingBox())!.width).toBeGreaterThanOrEqual(479.99);
    expect((await dialog.boundingBox())!.width).toBeLessThanOrEqual(600.01);
    expect((await page.locator(".page-content").boundingBox())!.width).toBe(
      listWidth,
    );
    await expect(
      dialog.getByRole("heading", { name: "阅读条目 one", exact: true }),
    ).toBeFocused();
    await dialog
      .getByRole("button", { name: "复制原文链接", exact: true })
      .focus();
    const hint = page.locator('[data-slot="tooltip-content"]');
    await expect(hint).toBeVisible();
    expect(
      await hint.evaluate((node) => Number(getComputedStyle(node).zIndex)),
    ).toBeGreaterThan(
      await dialog.evaluate((node) => Number(getComputedStyle(node).zIndex)),
    );
    await dialog
      .getByRole("heading", { name: "阅读条目 one", exact: true })
      .focus();
    await page.screenshot({
      path: `../.runtime/motion-reader-${width}.png`,
      animations: "disabled",
    });
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
    expect(
      await page.locator("body").getAttribute("data-scroll-locked"),
    ).toBeNull();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    expect(
      fixture.calls.filter((call) =>
        ["/collect", "/analyze"].includes(call.path),
      ),
    ).toEqual([]);
    expect(fixture.errors).toEqual([]);
  });
}

test("command search handles IME, cancellation, failure and one modal handoff", async ({
  page,
}) => {
  const fixture = await interactionFixture(page);
  await page.goto("/#/feed");
  await page.getByRole("button", { name: "快速查找", exact: true }).click();
  const input = page.getByRole("combobox");
  await expect(input).toBeFocused();
  await input.dispatchEvent("compositionstart");
  await input.fill("中文");
  await input.press("Enter");
  await input.press("Escape");
  await page.waitForTimeout(300);
  expect(
    fixture.calls.filter((call) => call.query.includes("q=")),
  ).toHaveLength(0);
  await expect(input).toBeVisible();
  await input.dispatchEvent("compositionend");
  await input.fill("one");
  await expect(
    page.getByRole("option", { name: "阅读条目 one 资讯", exact: true }),
  ).toBeVisible();
  const finishSlow: (() => void)[] = [];
  let slowStarted = false;
  fixture.overrides.push(async (route, url) => {
    if (url.searchParams.get("q") === "slow") {
      slowStarted = true;
      await new Promise<void>((resolve) => {
        finishSlow.push(resolve);
      });
      await route.fulfill({ json: { items: [], total: 0 } }).catch(() => {});
      return true;
    }
    if (url.searchParams.get("q") === "failure") {
      await route.fulfill({
        status: 503,
        json: { detail: "搜索服务暂不可用" },
      });
      return true;
    }
    return false;
  });
  await input.fill("failure");
  await expect(
    page.getByText("搜索服务暂不可用", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("option", { name: "阅读条目 one 资讯", exact: true }),
  ).toBeVisible();
  await input.fill("slow");
  await expect.poll(() => slowStarted).toBe(true);
  await input.fill("row-1");
  await expect(
    page.getByRole("option", { name: "阅读条目 row-1 资讯", exact: true }),
  ).toBeVisible();
  finishSlow.forEach((finish) => finish());
  await page.waitForTimeout(100);
  await expect(
    page.getByRole("option", { name: "阅读条目 row-1 资讯", exact: true }),
  ).toBeVisible();
  await input.press("ArrowDown");
  await input.press("Home");
  await input.press("Enter");
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await expect(
    page.getByRole("heading", { name: "阅读条目 row-1", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Control+k");
  await expect(input).toBeFocused();
  await expect(
    page.getByRole("option", { name: "阅读条目 row-1 最近阅读", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "快速查找", exact: true }),
  ).toBeFocused();
  expect(await page.locator('[data-slot="dialog-overlay"]').count()).toBe(0);
  expect(fixture.errors).toEqual([]);
});

test("pathname transitions, neutral POP and cached history restoration", async ({
  page,
}) => {
  const fixture = await interactionFixture(page);
  await animationLog(page);
  await page.goto("/#/feed");
  await expect(page.getByTestId("article-row")).toHaveCount(20);
  await page.evaluate(() => window.scrollTo(0, 1600));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(1600);
  await page
    .getByRole("navigation", { name: "主导航" })
    .getByRole("link", { name: "运行任务", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "运行任务", exact: true }),
  ).toBeFocused();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  expect(await pageMotions(page)).toHaveLength(1);
  await page.goBack();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(1600);
  expect((await pageMotions(page)).at(-1)!.first.transform).toBe(
    "translateX(0px)",
  );
  const count = (await pageMotions(page)).length;
  await page.getByRole("tab", { name: "论文", exact: true }).click();
  expect(await pageMotions(page)).toHaveLength(count);
  expect(fixture.errors).toEqual([]);
});

for (const interrupt of [false, true]) {
  test(`uncached POP waits for content and respects new scroll intent (${interrupt})`, async ({
    page,
  }) => {
    await page.clock.install();
    const fixture = await interactionFixture(page);
    await page.goto("/#/feed");
    await expect(page.getByTestId("article-row")).toHaveCount(20);
    await page.evaluate(() => window.scrollTo(0, 1600));
    await page.clock.runFor(50);
    await page
      .getByRole("navigation", { name: "主导航" })
      .getByRole("link", { name: "运行任务", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "运行任务", exact: true }),
    ).toBeVisible();
    // Let TanStack Query evict the inactive list; this is a real cache miss on POP.
    await page.clock.runFor(301000);
    let release!: () => void;
    fixture.overrides.push(async (_route, url) => {
      if (url.pathname !== "/api/articles") return false;
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return false;
    });
    await page.goBack();
    await expect.poll(() => typeof release).toBe("function");
    await expect(page.getByText("正在读取资讯", { exact: true })).toBeVisible();
    if (interrupt) await page.mouse.wheel(0, 120);
    await page.clock.runFor(100);
    const chosen = await page.evaluate(() => window.scrollY);
    release();
    await expect(page.getByTestId("article-row")).toHaveCount(20);
    await page.clock.runFor(100);
    expect(await page.evaluate(() => window.scrollY)).toBe(
      interrupt ? chosen : 1600,
    );
    expect(fixture.errors).toEqual([]);
  });
}

test("reduced motion changes during exit clean locks and rapid reopen honors final intent", async ({
  page,
}) => {
  const fixture = await interactionFixture(page);
  await animationLog(page);
  await page.goto("/#/feed");
  await page.getByRole("button", { name: "阅读条目 one", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "阅读条目 one", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator('[data-slot="dialog-overlay"]')).toHaveCount(0);
  expect(
    await page.locator("body").getAttribute("data-scroll-locked"),
  ).toBeNull();
  await page.getByRole("button", { name: "快速查找", exact: true }).click();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("combobox")).toBeFocused();
  await page
    .getByRole("option", { name: "阅读条目 one 最近阅读", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "阅读条目 one", exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () =>
        document
          .getAnimations()
          .filter((animation) => animation.playState === "running").length,
    ),
  ).toBe(0);
  await page.keyboard.press("Escape");
  await page
    .getByRole("navigation", { name: "主导航" })
    .getByRole("link", { name: "运行任务", exact: true })
    .click();
  expect(await pageMotions(page)).toHaveLength(0);
  expect(fixture.errors).toEqual([]);
});

test("task commands require explicit selection, reject duplicate submission and track real terminal status", async ({
  page,
}) => {
  const fixture = await interactionFixture(page);
  await page.goto("/#/feed");
  await page.getByRole("button", { name: "快速查找", exact: true }).click();
  expect(fixture.calls.filter((call) => call.method === "POST")).toHaveLength(
    0,
  );
  await page.getByRole("combobox").fill("采集");
  await page
    .getByRole("option", { name: "采集最新资讯 提交采集任务", exact: true })
    .dblclick();
  await expect(
    page.getByRole("status").filter({ hasText: "任务已提交" }),
  ).toBeVisible();
  expect(fixture.calls.filter((call) => call.path === "/collect")).toHaveLength(
    1,
  );
  fixture.tasks[0].status = "partial";
  fixture.tasks[0].error = "夹具中的上游失败";
  await expect(
    page.getByRole("alert").filter({ hasText: "任务部分失败" }),
  ).toBeVisible({ timeout: 7000 });
  await page.waitForTimeout(6200);
  await expect(
    page.getByRole("alert").filter({ hasText: "夹具中的上游失败" }),
  ).toBeVisible();
  expect(fixture.errors).toEqual([]);
});

test("reader switches internally, preserves snapshot during polling and stops hidden or closed requests", async ({
  page,
}) => {
  await page.clock.install();
  const fixture = await interactionFixture(page);
  fixture.details.get("one")!.status = "processing";
  await page.goto("/#/feed");
  await page.getByRole("button", { name: "阅读条目 one", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("来源证据", { exact: true })).toBeVisible();
  const stateReads = () =>
    fixture.calls.filter((call) => call.path === "/articles/one/state").length;
  await expect.poll(stateReads).toBeGreaterThan(0);
  await page.clock.runFor(300);
  await page.evaluate(() => {
    Object.assign(window, { readerAnimations: [] });
    document.addEventListener("animationstart", (event) => {
      if ((event as AnimationEvent).animationName.startsWith("reader-"))
        (
          window as unknown as { readerAnimations: string[] }
        ).readerAnimations.push((event as AnimationEvent).animationName);
    });
  });
  const initial = stateReads();
  fixture.details.get("one")!.reading_revision = "v2";
  fixture.details.get("one")!.title_zh = "尚未主动读取的新标题";
  await page.clock.runFor(5100);
  await expect(dialog.getByText("内容已更新", { exact: true })).toBeVisible();
  expect(stateReads()).toBeGreaterThan(initial);
  await expect(
    dialog.getByRole("heading", { name: "阅读条目 one", exact: true }),
  ).toBeVisible();
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "hidden",
    });
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
  });
  const hidden = fixture.calls.length;
  await page.clock.runFor(31000);
  expect(fixture.calls.length).toBe(hidden);
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "visible",
    });
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
  });
  await expect.poll(() => fixture.calls.length).toBeGreaterThan(hidden);
  await dialog.getByRole("button", { name: /阅读条目 two/ }).click();
  await expect(
    dialog.getByRole("heading", { name: "阅读条目 two", exact: true }),
  ).toBeFocused();
  expect(
    await dialog
      .locator(".detail-scroll")
      .evaluate((element) => element.scrollTop),
  ).toBe(0);
  expect(
    await page.evaluate(
      () =>
        (window as unknown as { readerAnimations: string[] }).readerAnimations,
    ),
  ).toEqual([]);
  await page.keyboard.press("Escape");
  await page.clock.runFor(300);
  await expect(dialog).toHaveCount(0);
  const closed = fixture.calls.filter((call) =>
    call.path.includes("/state"),
  ).length;
  await page.clock.runFor(31000);
  expect(
    fixture.calls.filter((call) => call.path.includes("/state")).length,
  ).toBe(closed);
  expect(fixture.errors).toEqual([]);
});

test("rapid reopen during motion and long content leave no overlay or horizontal overflow", async ({
  page,
}) => {
  const fixture = await interactionFixture(page);
  const long = fixture.details.get("two")!;
  long.title_zh = "长标题与边界".repeat(80);
  long.analysis_error = "上游返回的长错误".repeat(80);
  await page.goto("/#/feed");
  await page.getByRole("button", { name: "快速查找", exact: true }).click();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("combobox")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const opener = page.getByRole("button", {
    name: "阅读条目 one",
    exact: true,
  });
  await opener.click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /阅读条目 two/ })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("heading", { name: long.title_zh, exact: true }),
  ).toBeVisible();
  await dialog.getByText("原始记录（最近 5 个版本）", { exact: true }).click();
  await expect(dialog.locator(".raw-json")).toContainText("original");
  expect(
    await dialog.evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    ),
  ).toBe(true);
  expect(
    await dialog
      .locator(".detail-scroll")
      .evaluate((element) => element.scrollWidth <= element.clientWidth),
  ).toBe(true);
  await page
    .getByRole("button", {
      name: "阅读条目 one",
      exact: true,
      includeHidden: true,
    })
    .evaluate((element) => element.remove());
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "快速查找", exact: true }),
  ).toBeFocused();
  expect(
    await page.locator("body").getAttribute("data-scroll-locked"),
  ).toBeNull();
  expect(fixture.errors).toEqual([]);
});

test("expired recent records are removed, task and navigation activation never happens during composition", async ({
  page,
}) => {
  const fixture = await interactionFixture(page);
  await page.addInitScript(() =>
    localStorage.setItem(
      "frontiersignal.recent-reading",
      JSON.stringify([{ id: "missing", title: "失效条目" }]),
    ),
  );
  await page.goto("/#/feed");
  await page.getByRole("button", { name: "快速查找", exact: true }).click();
  await page
    .getByRole("option", { name: "失效条目 最近阅读", exact: true })
    .click();
  await expect(
    page.getByRole("dialog").getByText("记录已失效", { exact: true }),
  ).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() =>
        localStorage.getItem("frontiersignal.recent-reading"),
      ),
    )
    .toBe("[]");
  expect(fixture.calls.filter((call) => call.method === "PATCH")).toHaveLength(
    0,
  );
  await page.keyboard.press("Control+k");
  const input = page.getByRole("combobox");
  await input.fill("运行任务");
  await input.press("Enter");
  await expect(
    page.getByRole("heading", { name: "运行任务", exact: true }),
  ).toBeFocused();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(fixture.errors).toEqual([]);
});

test("storage failures and unsupported WAAPI retain working desktop navigation", async ({
  page,
}) => {
  const fixture = await interactionFixture(page);
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get: () => {
        throw new DOMException("blocked", "SecurityError");
      },
    });
    Object.defineProperty(Element.prototype, "animate", { value: undefined });
  });
  await page.goto("/#/feed");
  await page.getByRole("button", { name: "折叠侧栏", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "展开侧栏", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("navigation", { name: "主导航" })
    .getByRole("link", { name: "运行任务", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "运行任务", exact: true }),
  ).toBeFocused();
  expect(fixture.errors).toEqual([]);
});

test("ordinary dialogs retain sizing and focus ownership without stacking the command panel", async ({
  page,
}) => {
  const fixture = await interactionFixture(page);
  await page.goto("/#/sources");
  const add = page.getByRole("button", { name: "添加来源", exact: true });
  await add.click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("heading", { name: "添加信息来源" }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("textbox", { name: "名称", exact: true }),
  ).toBeFocused();
  await dialog.getByRole("heading").click();
  await page.keyboard.press("Control+k");
  await expect(dialog).toHaveCount(1);
  await expect(
    page.getByRole("combobox", { name: "搜索导航、资讯或项目" }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(add).toBeFocused();
  await page
    .getByRole("navigation", { name: "主导航" })
    .getByRole("link", { name: "开源项目", exact: true })
    .click();
  const history = page.getByRole("button", {
    name: "fixture/one Stars 历史",
    exact: true,
  });
  await history.click();
  await expect(
    dialog.getByRole("heading", { name: "fixture/one · Stars 历史" }),
  ).toBeVisible();
  expect((await dialog.boundingBox())!.width).toBe(760);
  await page.keyboard.press("Escape");
  await expect(history).toBeFocused();
  expect(fixture.calls.some((call) => call.method !== "GET")).toBe(false);
  expect(fixture.errors).toEqual([]);
});

for (const [status, message] of [
  ["success", "任务成功"],
  ["failed", "任务失败"],
  ["interrupted", "任务已中断"],
]) {
  test(`submitted commands report ${status} only from actual task records`, async ({
    page,
  }) => {
    const fixture = await interactionFixture(page);
    await page.goto("/#/feed");
    await page.getByRole("button", { name: "快速查找", exact: true }).click();
    await page
      .getByRole("option", { name: "分析待处理 提交分析任务", exact: true })
      .click();
    await expect(
      page.getByRole("status").filter({ hasText: "任务已提交" }),
    ).toBeVisible();
    await expect(page.getByText(message, { exact: true })).toHaveCount(0);
    fixture.tasks[0].status = status;
    await expect(page.getByText(message, { exact: true })).toBeVisible({
      timeout: 7000,
    });
    expect(
      fixture.calls.filter((call) => call.path === "/analyze"),
    ).toHaveLength(1);
    expect(fixture.errors).toEqual([]);
  });
}

test("late article responses cannot replace the current reader and closing aborts raw requests", async ({
  page,
}) => {
  const fixture = await interactionFixture(page);
  const aborted: string[] = [];
  page.on("requestfailed", (request) => {
    if (request.failure()?.errorText.includes("ABORTED"))
      aborted.push(new URL(request.url()).pathname);
  });
  let releaseBody!: () => void, releaseRaw!: () => void;
  fixture.overrides.push(async (route, url) => {
    if (route.request().method() !== "GET") return false;
    if (url.pathname === "/api/articles/one") {
      await new Promise<void>((resolve) => {
        releaseBody = resolve;
      });
      await route.fulfill({ json: fixture.details.get("one") }).catch(() => {});
      return true;
    }
    if (url.pathname === "/api/articles/row-1/raw") {
      await new Promise<void>((resolve) => {
        releaseRaw = resolve;
      });
      await route.fulfill({ json: [{ stale: true }] }).catch(() => {});
      return true;
    }
    return false;
  });
  await page.goto("/#/feed");
  await page.getByRole("button", { name: "阅读条目 one", exact: true }).click();
  await expect.poll(() => typeof releaseBody).toBe("function");
  await page.keyboard.press("Control+k");
  await page.getByRole("combobox").fill("row-1");
  await page
    .getByRole("option", { name: "阅读条目 row-1 资讯", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "阅读条目 row-1", exact: true }),
  ).toBeVisible();
  await expect.poll(() => aborted.includes("/api/articles/one")).toBe(true);
  releaseBody();
  await page
    .getByRole("dialog")
    .getByText("原始记录（最近 5 个版本）", { exact: true })
    .click();
  await expect.poll(() => typeof releaseRaw).toBe("function");
  await expect(
    page.getByRole("heading", { name: "阅读条目 row-1", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect
    .poll(() => aborted.includes("/api/articles/row-1/raw"))
    .toBe(true);
  releaseRaw();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(fixture.errors).toEqual([]);
});

test("repeated modal use releases global listeners and scroll locks", async ({
  page,
}) => {
  const fixture = await interactionFixture(page);
  await page.addInitScript(() => {
    const listeners = new Map<string, Set<unknown>>();
    const tracked = new Set([
      "keydown",
      "wheel",
      "pointerdown",
      "resize",
      "visibilitychange",
    ]);
    const add = EventTarget.prototype.addEventListener,
      remove = EventTarget.prototype.removeEventListener;
    Object.assign(window, {
      listenerCounts: () =>
        Object.fromEntries(
          [...listeners].map(([key, value]) => [key, value.size]),
        ),
    });
    EventTarget.prototype.addEventListener = function (
      type,
      callback,
      options,
    ) {
      if ((this === window || this === document) && tracked.has(type)) {
        const key = `${this === window ? "window" : "document"}-${type}`;
        if (!listeners.has(key)) listeners.set(key, new Set());
        listeners.get(key)!.add(callback);
      }
      return add.call(this, type, callback, options);
    };
    EventTarget.prototype.removeEventListener = function (
      type,
      callback,
      options,
    ) {
      listeners
        .get(`${this === window ? "window" : "document"}-${type}`)
        ?.delete(callback);
      return remove.call(this, type, callback, options);
    };
  });
  await page.goto("/#/feed");
  const cycle = async () => {
    await page.getByRole("button", { name: "快速查找", exact: true }).click();
    await expect(page.getByRole("combobox")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  };
  await cycle();
  const baseline = await page.evaluate(() =>
    (window as unknown as { listenerCounts: () => unknown }).listenerCounts(),
  );
  for (let i = 0; i < 8; i++) await cycle();
  expect(
    await page.evaluate(() =>
      (window as unknown as { listenerCounts: () => unknown }).listenerCounts(),
    ),
  ).toEqual(baseline);
  expect(
    await page.locator("body").getAttribute("data-scroll-locked"),
  ).toBeNull();
  await expect(page.locator('[data-slot="dialog-overlay"]')).toHaveCount(0);
  expect(fixture.errors).toEqual([]);
});
