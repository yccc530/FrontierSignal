import { expect, test } from "@playwright/test";

// This scenario writes actual research records. Opt in on a disposable service.
test.skip(
  process.env.FS_RESEARCH_E2E !== "1",
  "Requires an isolated, populated research test database",
);

test("从筛选视图到可追溯的专题报告", async ({ page, request }) => {
  test.setTimeout(75000);
  const name = `研究工作流 ${Date.now()}`;
  const tag = `待复核-${Date.now()}`;
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const health = await (await request.get("/api/health")).json();
  expect(health.scheduler).toBe(false);
  expect(health.llm_configured).toBe(false);
  await page.goto("/#/feed?content_type=papers");
  const dialog = page.getByRole("dialog");
  await page.getByRole("button", { name: "保存当前筛选为视图" }).click();
  await dialog.getByLabel("名称").fill(name);
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await expect(
    page.getByLabel("保存的视图").locator("option:checked"),
  ).toHaveText(name);
  await page.getByRole("button", { name: "更多筛选" }).click();
  await page.getByRole("combobox", { name: "中文解读", exact: true }).selectOption("true");
  await page.getByRole("button", { name: "更新当前视图" }).click();
  await expect(page.getByRole("button", { name: "更新当前视图" })).toHaveCount(
    0,
  );
  await page.getByRole("tab", { name: "模型", exact: true }).click();
  await page.getByRole("button", { name: "已修改 · 恢复视图" }).click();
  await expect(
    page.getByRole("tab", { name: "论文", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await page.getByRole("button", { name: "重命名视图" }).click();
  await dialog.getByLabel("名称").fill(name + " 论文");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(
    page.getByLabel("保存的视图").locator("option:checked"),
  ).toHaveText(name + " 论文");
  const checks = page.getByTestId("article-row").getByRole("checkbox");
  await checks.nth(0).check();
  await checks.nth(1).check();
  const batch = page.locator(".batch-bar");
  await batch.getByRole("button", { name: "标为已读" }).click();
  await expect(batch.getByRole("status")).toContainText("未找到 0 条");
  await batch.getByRole("button", { name: "收藏所选" }).click();
  await expect(batch.getByRole("status")).toContainText("未找到 0 条");
  await batch.getByRole("button", { name: "加入专题" }).click();
  await dialog.getByLabel("新专题名称").fill(name);
  await dialog.getByRole("button", { name: "新建专题" }).click();
  await dialog.getByRole("button", { name: "加入所选资料" }).click();
  await expect(batch.getByRole("status")).toContainText("已修改 2 条");
  await page.getByRole("link", { name: "对比 2 条" }).click();
  await expect(
    page.getByRole("rowheader", { name: "方法（作者声明）" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "阅读资料" }).first().click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "返回所选列表" }).click();
  await expect(checks.nth(0)).toBeChecked();
  await expect(checks.nth(1)).toBeChecked();
  await page.getByRole("link", { name: "我的收藏", exact: true }).click();
  await page.getByRole("link", { name: new RegExp(name) }).click();
  await page
    .locator(".material-row")
    .first()
    .getByRole("button", { name: "编辑笔记" })
    .click();
  await dialog.getByLabel("个人笔记").fill("需要核对实验设置");
  await dialog.getByLabel("个人标签").fill(`${tag}，实验`);
  await dialog.getByRole("button", { name: "保存笔记和标签" }).click();
  await expect(dialog.getByRole("status")).toHaveText("笔记和标签已保存");
  await page.keyboard.press("Escape");
  await page.reload();
  await page.getByLabel("检索专题资料").fill(tag);
  await expect(page.locator(".material-row")).toHaveCount(1);
  await expect(page.locator(".material-note")).toHaveText("需要核对实验设置");
  await page.getByLabel("检索专题资料").fill("");
  await expect(page.locator(".material-row")).toHaveCount(2);
  await page.getByRole("checkbox", { name: "选择当前页" }).check();
  await page.getByRole("button", { name: "生成研究报告" }).click();
  await dialog.getByLabel("研究问题").fill("所选论文提供了哪些实验证据？");
  await dialog.getByRole("button", { name: "整理证据并审阅" }).click();
  await page.getByRole("button", { name: "确认生成本地汇编" }).click();
  await expect(page.getByRole("heading", { name: "报告正文" })).toBeVisible();
  await page.getByRole("button", { name: "检查引用 S1" }).first().click();
  await expect(page.getByLabel("固定输入版本")).toBeVisible();
  const version = await page
    .locator(".snapshot-sheet code")
    .first()
    .innerText();
  expect(version).toHaveLength(64);
  await page.reload();
  await expect(page.getByLabel("固定输入版本")).toBeVisible();
  await page.getByRole("button", { name: "编辑结论" }).click();
  await page.getByLabel("报告 Markdown").fill("## 研究结论\n\n有待复核 [S1]");
  await page.getByRole("button", { name: "保存结论" }).click();
  await expect(page.getByText("研究结论已保存")).toBeVisible();
  await page.reload();
  await expect(page.locator(".markdown-body")).toContainText("有待复核");
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "导出 Markdown" }).click();
  expect((await download).suggestedFilename()).toMatch(/^research-.*\.md$/);
  await page.keyboard.press("Control+k");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("navigation", { name: "主导航" }).getByRole("link"),
  ).toHaveCount(7);
  expect(errors).toEqual([]);
});

test("项目筛选与选择在对比后恢复", async ({ page }) => {
  await page.goto("/#/projects?pool=all");
  const checks = page.getByTestId("project-item").getByRole("checkbox");
  await checks.nth(0).check();
  await checks.nth(1).check();
  await checks.nth(2).check();
  await page.getByRole("link", { name: "对比 3 条" }).click();
  await expect(
    page.getByRole("rowheader", { name: "约 24h Stars 净增" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: /^移除 / })
    .first()
    .click();
  await expect(page.locator("thead h2")).toHaveCount(2);
  await page.getByRole("link", { name: "返回所选列表" }).click();
  await expect(page.locator(".selection-count")).toHaveText("已选 2 条");
  await page.getByLabel("项目阅读状态").selectOption("false");
  await page.getByLabel("项目收藏状态").selectOption("true");
  await expect(page.locator(".selection-count")).toHaveText("已选 0 条");
  await page.reload();
  await expect(page.getByLabel("项目阅读状态")).toHaveValue("false");
  await expect(page.getByLabel("项目收藏状态")).toHaveValue("true");
});
