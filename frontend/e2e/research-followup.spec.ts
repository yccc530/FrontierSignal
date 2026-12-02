import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";

test.skip(
  process.env.FS_RESEARCH_E2E !== "1" ||
    !process.env.FS_E2E_FIXTURE_DATABASE_URL,
  "Uses an explicitly selected disposable research database",
);

async function savePassage(
  page: Page,
  title: string,
  quote: string,
  stance: string,
  collection: string,
) {
  const row = page
    .locator(".material-row")
    .filter({ has: page.getByRole("button", { name: title, exact: true }) });
  await row.getByRole("button", { name: "阅读资料" }).click();
  const reader = page.getByRole("dialog").last();
  await reader.getByText("查看原始标题与正文").click();
  await reader.locator(".reading-body[tabindex]").evaluate((body, quote) => {
    const text = body.firstChild!,
      start = text.textContent!.indexOf(quote),
      range = document.createRange();
    if (start < 8000)
      throw Error(
        "Fixture must exercise original content past the report excerpt",
      );
    range.setStart(text, start);
    range.setEnd(text, start + quote.length);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    body.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
  }, quote);
  await reader.getByRole("button", { name: "摘录所选原文" }).click();
  const form = page.getByRole("dialog", { name: "保存原文摘录" });
  await form.getByLabel("目标专题").selectOption(collection);
  await form.getByLabel("证据立场").selectOption(stance);
  await form
    .getByLabel("个人解释")
    .fill(stance === "反驳" ? "考虑热约束" : "核对端侧观测");
  await form.getByRole("button", { name: "保存摘录" }).click();
  await expect(form).toHaveCount(0);
  await page.keyboard.press("Escape");
}

test("关注两篇边缘论文、审阅正反证据并回查修订前原文", async ({
  page,
  request,
}) => {
  test.setTimeout(90000);
  const tag = `edge${Date.now()}`,
    title = (p: string) => `${tag} 边缘推理论文 ${p}`,
    question = "端侧延迟的证据是否适用于热约束？",
    old = "端侧设备的平均延迟为 12 ms。",
    counter = "热约束下观察到推理延迟回升。";
  const fixture = (stage: string) =>
    execFileSync(process.env.FS_E2E_PYTHON || resolve("../.venv/bin/python"), [
      resolve("../tests/fixtures/edge_papers.py"),
      tag,
      stage,
    ]);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  expect(await (await request.get("/api/health")).json()).toMatchObject({
    scheduler: false,
    llm_configured: false,
  });
  fixture("first");
  await page.goto(`/#/feed?q=${tag}&content_type=papers`);
  await page.getByRole("button", { name: "保存当前筛选为视图" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("名称").fill(tag);
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("button", { name: "持续关注", exact: true }).click();
  await expect(page.getByRole("button", { name: "已持续关注" })).toBeVisible();
  fixture("second");
  await page.getByRole("link", { name: "技术推荐", exact: true }).click();
  await page.getByRole("link", { name: "研究收件箱" }).click();
  await page.getByRole("button", { name: "检查更新" }).click();
  const incoming = page
    .locator(".material-row")
    .filter({ hasText: title("B") });
  await incoming.getByRole("button", { name: "加入专题" }).click();
  await dialog.getByLabel("新专题名称").fill(tag);
  await dialog.getByRole("button", { name: "新建专题" }).click();
  await dialog.getByRole("button", { name: "加入所选资料" }).click();
  await expect(dialog).toHaveCount(0);
  await incoming.getByRole("button", { name: "标为已处理" }).click();
  await expect(incoming).toHaveCount(0);
  const group = (
    await (await request.get("/api/research/collections")).json()
  ).find((c: { name: string }) => c.name === tag).id;
  await page.goto(`/#/feed?q=${tag}`);
  const a = page.getByTestId("article-row").filter({ hasText: title("A") });
  await a.getByRole("checkbox").check();
  await page
    .locator(".batch-bar")
    .getByRole("button", { name: "加入专题" })
    .click();
  await dialog.getByLabel("目标专题").selectOption(group);
  await dialog.getByRole("button", { name: "加入所选资料" }).click();
  await expect(dialog).toHaveCount(0);
  await page.goto(`/#/favorites/collections/${group}`);
  await savePassage(page, title("A"), old, "支持", group);
  await savePassage(page, title("B"), counter, "反驳", group);
  await page.getByLabel("检索摘录").fill("热约束");
  await expect(page.locator(".clip-shelf .material-row")).toHaveCount(1);
  await page.getByRole("button", { name: "编辑标注" }).click();
  await dialog.getByLabel("个人解释").fill("热约束下需单独测量");
  await dialog.getByRole("button", { name: "保存标注" }).click();
  await expect(page.locator(".clip-shelf")).toContainText("热约束下需单独测量");
  await page.getByLabel("检索摘录").fill("");
  await page.getByRole("checkbox", { name: "选择当前页" }).check();
  await page.getByRole("link", { name: "对比 2 条" }).click();
  const excerpts = page
    .getByRole("row")
    .filter({ has: page.getByRole("rowheader", { name: "个人原文摘录" }) });
  await excerpts.locator("summary").filter({ hasText: "反驳" }).click();
  await excerpts.getByRole("button", { name: "查看固定原文" }).click();
  await expect(dialog.locator("mark")).toHaveText(counter);
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "返回所选列表" }).click();
  await page.getByRole("button", { name: "清空选择" }).click();
  await page
    .locator(".material-row")
    .filter({
      has: page.getByRole("button", { name: title("A"), exact: true }),
    })
    .getByRole("checkbox")
    .check();
  await page.getByRole("button", { name: "生成研究报告" }).click();
  await dialog.getByLabel("研究问题").fill(question);
  await dialog.getByRole("button", { name: "整理证据并审阅" }).click();
  await page.getByRole("button", { name: "补充专题摘录" }).click();
  await dialog.getByLabel("查找补充摘录").fill("反驳");
  await dialog.getByRole("button", { name: "纳入本次审阅" }).click();
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".review-row input:checked")).toHaveCount(2);
  await page.getByRole("button", { name: "确认生成本地汇编" }).click();
  await expect(page.locator(".markdown-body")).toContainText(counter);
  await expect(page.locator(".markdown-body")).toContainText(old);
  fixture("revise");
  await page.getByRole("button", { name: "检查引用变化" }).click();
  const changed = page.locator(".history-results .material-row");
  await expect(changed).toContainText("18 ms");
  await changed.getByRole("checkbox").check();
  await page.getByRole("button", { name: "修订相关结论" }).click();
  await page
    .getByLabel("报告 Markdown")
    .fill(
      "## 修订后的观测\n\n平均延迟修订为 18 ms [S1]。热约束仍需单列 [S2]。",
    );
  await page.getByRole("button", { name: "保存结论" }).click();
  await expect(page.getByLabel("阅读报告版本")).toHaveValue("2");
  await page.getByRole("button", { name: "比较版本" }).click();
  await expect(page.locator(".history-results")).toContainText("引用版本变化");
  await page.getByLabel("阅读报告版本").selectOption("1");
  await page.getByRole("button", { name: "检查引用 S1" }).first().click();
  await page.getByRole("button", { name: "定位固定原文" }).click();
  await expect(dialog.locator("mark")).toHaveText(old);
  await page.keyboard.press("Escape");
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "导出 Markdown" }).click();
  expect((await download).suggestedFilename()).toMatch(/-v1\.md$/);
  expect(errors).toEqual([]);
});
