import { expect, test } from "@playwright/test";
import { cpus, platform, release } from "node:os";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { desktopWidths, interactionFixture } from "./interaction-fixtures";

test("compares identical bounded fixtures and all emitted JS/CSS gzip bytes", async ({
  browser,
  baseURL,
}) => {
  test.skip(!process.env.FS_E2E_BASELINE_URL, "需要明确指定同数据基线预览地址");
  test.setTimeout(120000);
  const artifactPrefix = process.env.FS_E2E_ARTIFACT_PREFIX || "motion";
  const observations: unknown[] = [];
  for (const width of desktopWidths) {
    for (const [version, url] of [
      ["before", process.env.FS_E2E_BASELINE_URL!],
      ["after", baseURL!],
    ]) {
      const samples: { cold: number; warm: number; longTasks: number[] }[] = [];
      let sidebar: unknown = null;
      for (let i = 0; i < 3; i++) {
        const context = await browser.newContext({
          viewport: { width, height: 950 },
        });
        const page = await context.newPage();
        const fixture = await interactionFixture(page);
        await page.addInitScript(() => {
          const longTasks: number[] = [];
          Object.assign(window, { longTasks });
          new PerformanceObserver((list) =>
            list
              .getEntries()
              .forEach((entry) => longTasks.push(entry.duration)),
          ).observe({ type: "longtask", buffered: true });
        });
        const started = performance.now();
        await page.goto(`${url}/#/feed`);
        await expect(page.getByTestId("article-row")).toHaveCount(20);
        const cold = performance.now() - started;
        await page
          .getByRole("navigation", { name: "主导航" })
          .getByRole("link", { name: "运行任务", exact: true })
          .click();
        await expect(
          page.getByRole("heading", { name: "运行任务", exact: true }),
        ).toBeVisible();
        const returning = performance.now();
        await page
          .getByRole("navigation", { name: "主导航" })
          .getByRole("link", { name: /^资讯库/ })
          .click();
        await expect(page.getByTestId("article-row")).toHaveCount(20);
        const warm = performance.now() - returning;
        if (version === "after" && i === 0) {
          const session = await context.newCDPSession(page);
          await session.send("Performance.enable");
          const before = await session.send("Performance.getMetrics");
          for (let j = 0; j < 10; j++) {
            await page.locator(".sidebar-toggle button").click();
            await page.locator(".sidebar").boundingBox();
          }
          const after = await session.send("Performance.getMetrics");
          sidebar = Object.fromEntries(
            ["LayoutCount", "LayoutDuration", "RecalcStyleDuration"].map(
              (name) => [
                name,
                after.metrics.find((row) => row.name === name)!.value -
                  before.metrics.find((row) => row.name === name)!.value,
              ],
            ),
          );
          await session.detach();
        }
        const longTasks = await page.evaluate(
          () => (window as unknown as { longTasks: number[] }).longTasks,
        );
        samples.push({ cold, warm, longTasks });
        expect(fixture.errors).toEqual([]);
        expect(
          fixture.calls.some((call) =>
            ["/collect", "/analyze"].includes(call.path),
          ),
        ).toBe(false);
        await context.close();
      }
      observations.push({ version, width, samples, sidebar });
    }
  }
  const bundles = ["before", "after"].map((version) => {
    const root = `../.runtime/${artifactPrefix}-${version}/assets`;
    const files = readdirSync(root, { recursive: true })
      .filter((file) => /\.(js|css)$/.test(String(file)))
      .map((file) => {
        const bytes = readFileSync(`${root}/${file}`);
        return { file, bytes: bytes.length, gzip: gzipSync(bytes).length };
      });
    return {
      version,
      files,
      gzip: files.reduce((total, file) => total + file.gzip, 0),
    };
  });
  writeFileSync(
    `../.runtime/${artifactPrefix}-performance.json`,
    JSON.stringify(
      {
        at: new Date().toISOString(),
        environment: {
          node: process.version,
          browser: browser.version(),
          os: `${platform()} ${release()}`,
          cpu: cpus()[0].model,
        },
        fixture:
          "20 compact article rows, deterministic in-process API responses; no real collection/model calls",
        cache:
          "cold: new browser context and empty TanStack Query cache; warm: same context route return with query data. Playwright routing disables HTTP cache for both versions. Times include automation and browser rendering, no CPU/network throttling.",
        observations,
        bundles,
        gzipDelta: bundles[1].gzip - bundles[0].gzip,
      },
      null,
      2,
    ),
  );
});
