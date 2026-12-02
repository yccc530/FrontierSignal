import { expect, it } from "vitest";
import { readingLine, summaryText } from "./chineseSummary";

it("puts the purpose first and retains version numbers", () => {
  expect(readingLine("v2.4.3 可安装绘图环境。支持多个平台。" )).toBe("v2.4.3 可安装绘图环境。");
  expect(readingLine(null)).toBe("");
});

it("uses persisted Chinese and distinguishes missing, processing and failure", () => {
  expect(summaryText("中文摘要", "failed", "旧错误")).toBe("中文摘要");
  expect(summaryText(null, "processing")).toContain("正在生成");
  expect(summaryText(null, "failed")).toContain("生成失败");
  expect(summaryText(null, "filtered", "模型服务返回 HTTP 503")).toContain(
    "生成失败",
  );
  expect(summaryText(null, "filtered", "技术筛选：缺少证据")).toContain(
    "暂无中文摘要",
  );
  expect(summaryText("  ", "pending")).toContain("暂无中文摘要");
  const brief = { kind: "title", text: "来源标题译文" } as const;
  expect(summaryText(null, "failed", null, brief)).toBe(
    "标题预读 · 来源标题译文",
  );
  expect(summaryText("已保存的摘要", "failed", null, brief)).toBe(
    "已保存的摘要",
  );
});
