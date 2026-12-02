import type { BriefKind, LocalBrief } from "./api";

export const briefLabels: Record<BriefKind, string> = {
  translation: "本地译摘",
  source: "中文原文摘录",
  facts: "模型卡声明",
  dataset: "数据集声明",
  release: "版本记录",
  title: "标题预读",
  record: "条目摘要",
  linked: "同链接资料摘要",
  comment: "讨论摘要",
  unavailable: "暂无可用译摘",
};

export function readingLine(text?: string | null): string {
  const value = text?.trim() || "";
  // Keep the first thought intact, including version numbers and quoted titles.
  return value.match(/^.*?[。！？](?=\s*[^」》”]|$)/s)?.[0] || value;
}

export function summaryText(
  summary: string | null | undefined,
  status?: string,
  error?: string | null,
  brief?: LocalBrief | null,
): string {
  if (summary?.trim() && brief?.text !== summary) return summary;
  if (brief?.text) return `${briefLabels[brief.kind]} · ${brief.text}`;
  if (status === "processing") return "中文摘要正在生成，原文已保留。";
  if (status === "failed" || error?.startsWith("模型"))
    return "中文摘要生成失败，原文已保留，可在详情中重试。";
  if (brief?.kind === "unavailable")
    return brief.reason === "source"
      ? "未找到可摘录的中文或英文片段，可查看来源。"
      : "当前资料暂无可用译摘，可查看原文。";
  return "暂无中文摘要，可查看原文。";
}
