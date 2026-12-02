import { createHash } from "node:crypto";
import { createInterface } from "node:readline";
import { createStep, createWorkflow } from "@mastra/core/workflows";
import { Mastra } from "@mastra/core/mastra";
import { z } from "zod";

// The host owns durable inputs, credentials, cancellation and provider usage.
const lines = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
const receive = async () => JSON.parse((await lines.next()).value);
const emit = (event) =>
  process.stdout.write(`FS_REPORT ${JSON.stringify(event)}\n`);
const progress = (label) => emit({ type: "step", label });
const record = z.object({
  id: z.string(),
  title: z.string(),
  kind: z.string(),
  source: z.string(),
  url: z.string().nullable(),
  reading_revision: z.string().length(64),
  version: z.string().length(64),
  fields: z.record(z.string(), z.string().nullable()),
  excerpt: z.string(),
  summary: z.string(),
  analysis: z.string(),
  note: z.string(),
  tags: z.array(z.string()),
  anchor: z
    .object({
      key: z.string(),
      type: z.enum(["passage", "clip", "field", "summary", "analysis", "note"]),
      label: z.string(),
      stance: z.string().optional(),
      edition_id: z.string().optional(),
      clip_id: z.string().optional(),
      start: z.number().optional(),
      end: z.number().optional(),
      prefix: z.string().optional(),
      suffix: z.string().optional(),
    })
    .optional(),
});
const packet = z.object({
  mode: z.enum(["compilation", "ai"]),
  question: z.string(),
  focus: z.string(),
  inputs: z.array(record).min(1).max(128),
});
const source = z.object({
  ref: z.number(),
  title: z.string(),
  kind: z.string(),
  summary: z.string(),
  note: z.string(),
  excerpt: z.string(),
  analysis: z.string(),
  fields: z.record(z.string(), z.string().nullable()),
  label: z.string().optional(),
  stance: z.string().optional(),
});
const organized = z.object({
  mode: packet.shape.mode,
  question: z.string(),
  focus: z.string(),
  evidence: z.array(source),
});
const compared = organized.extend({ comparisons: z.array(z.string()) });
const output = z.object({ markdown: z.string().min(1).max(100000) });
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, canonical(value[k])]),
    );
  return value;
}
function plain(text) {
  return text
    .replace(/\s+/g, " ")
    .replace(/\[S(\d+)\]/g, "［S$1］")
    .trim();
}

const read = createStep({
  id: "read-materials",
  inputSchema: packet,
  outputSchema: packet,
  execute: async ({ inputData }) => {
    progress("读取所选资料");
    if (
      new Set(inputData.inputs.map((x) => x.anchor?.key || x.id)).size !==
      inputData.inputs.length
    )
      throw Error("重复资料");
    return inputData;
  },
});
const pin = createStep({
  id: "check-pinned-inputs",
  inputSchema: packet,
  outputSchema: packet,
  execute: async ({ inputData }) => {
    progress("核对固定输入版本");
    for (const { version, ...input } of inputData.inputs) {
      const hash = createHash("sha256")
        .update(JSON.stringify(canonical(input)))
        .digest("hex");
      if (version !== hash) throw Error("固定输入校验失败");
    }
    return inputData;
  },
});
const organize = createStep({
  id: "organize-evidence",
  inputSchema: packet,
  outputSchema: organized,
  execute: async ({ inputData }) => {
    progress("整理来源、已有分析和笔记");
    const { inputs, ...config } = inputData;
    if (inputs.length > 24 || new Set(inputs.map((i) => i.id)).size > 8)
      throw Error("生成限于 8 条资料、24 项证据");
    return {
      ...config,
      evidence: inputs.map((r, i) => ({
        ref: i + 1,
        title: plain(r.title),
        kind: r.kind,
        label: r.anchor?.label,
        stance: r.anchor?.stance,
        excerpt: plain(r.excerpt).slice(0, r.anchor ? 4000 : 1400),
        summary: plain(r.summary).slice(0, r.anchor ? 2000 : 900),
        analysis: plain(r.analysis).slice(0, r.anchor ? 1200 : 500),
        note: plain(r.note).slice(0, r.anchor ? 6000 : 800),
        fields: Object.fromEntries(
          Object.entries(r.fields).map(([k, v]) => [
            k,
            v ? plain(v).slice(0, r.anchor ? 2000 : 350) : null,
          ]),
        ),
      })),
    };
  },
});
const compare = createStep({
  id: "compare-positions",
  inputSchema: organized,
  outputSchema: compared,
  execute: async ({ inputData }) => {
    progress("按研究侧重点对照资料");
    const pattern =
      inputData.focus === "应用条件"
        ? /用途|访问|许可|依赖|模态|复现/
        : inputData.focus === "技术路线"
          ? /方法|语言|任务|模态|研究问题|依赖/
          : /证据|来源声明|局限|观测|净增|复现/;
    const fields = [
      ...new Set(inputData.evidence.flatMap((e) => Object.keys(e.fields))),
    ].filter((k) => pattern.test(k));
    const comparisons = fields.flatMap((k) => {
      const peers = inputData.evidence.filter((e) =>
        Object.hasOwn(e.fields, k),
      );
      return [
        `${k}：${peers.map((e) => `${e.fields[k] || "未知"} [S${e.ref}]`).join("；")}`,
      ];
    });
    if (!comparisons.length)
      for (const e of inputData.evidence)
        comparisons.push(
          `${e.stance || e.label || e.kind} · ${e.title}：${e.analysis || e.summary || e.excerpt || e.note || Object.values(e.fields).filter(Boolean).join(" · ") || "暂无已有分析"} [S${e.ref}]`,
        );
    return { ...inputData, comparisons };
  },
});
const statement = z.object({
  text: z.string().trim().min(1).max(1200),
  sources: z.array(z.number().int().positive()).min(1).max(8),
});
const synthesis = z.object({
  sections: z
    .array(
      z.object({
        heading: z.string().trim().min(1).max(100),
        statements: z.array(statement).min(1).max(8),
      }),
    )
    .min(1)
    .max(6),
});
const write = createStep({
  id: "write-cited-report",
  inputSchema: compared,
  outputSchema: output,
  execute: async ({ inputData: d }) => {
    const header = `# ${plain(d.question)}\n\n${d.mode === "ai" ? "AI 研究报告" : "结构化资料汇编"} · ${d.focus}`;
    if (d.mode === "ai") {
      progress("生成带引用的研究结论");
      emit({
        type: "model",
        data: {
          question: d.question,
          focus: d.focus,
          evidence: d.evidence,
          comparisons: d.comparisons,
        },
      });
      const response = await receive();
      const parsed = synthesis.safeParse(response);
      if (!parsed.success) throw Error("模型返回的报告结构无效");
      const sections = parsed.data.sections.map(
        (section) =>
          `## ${plain(section.heading)}\n\n` +
          section.statements
            .map((s) => {
              if (s.sources.some((n) => n > d.evidence.length))
                throw Error("模型引用了未选中的资料");
              return `${plain(s.text)} ${[...new Set(s.sources)].map((n) => `[S${n}]`).join(" ")}`;
            })
            .join("\n\n"),
      );
      return { markdown: [header, ...sections].join("\n\n") };
    }
    progress("编排结构化资料汇编");
    const sections = d.evidence.map((e) => {
      const ref = `[S${e.ref}]`;
      return [
        `## ${e.title} ${ref}`,
        e.stance ? `个人标注立场：${plain(e.stance)} ${ref}` : "",
        ...Object.entries(e.fields)
          .filter(([, v]) => v && e.label)
          .map(([k, v]) => `${plain(k)}：${v} ${ref}`),
        e.summary ? `已有中文摘要：${e.summary} ${ref}` : "",
        e.excerpt ? `来源摘录：${e.excerpt} ${ref}` : "",
        e.analysis ? `已有分析：${e.analysis} ${ref}` : "",
        e.note ? `个人笔记：${e.note} ${ref}` : "",
      ]
        .filter(Boolean)
        .join("\n\n");
    });
    return {
      markdown: [
        header,
        `## ${d.focus} · 资料对照`,
        ...d.comparisons,
        ...sections,
      ].join("\n\n"),
    };
  },
});
const workflow = createWorkflow({
  id: "topic-research",
  inputSchema: packet,
  outputSchema: output,
})
  .then(read)
  .then(pin)
  .then(organize)
  .then(compare)
  .then(write)
  .commit();
const selection = z.object({ chosen: z.array(z.string()) });
const shortlist = createStep({
  id: "organize-review-candidates",
  inputSchema: packet,
  outputSchema: selection,
  execute: async ({ inputData }) => {
    progress("整理逐条证据，准备人工审阅");
    const picks = new Map();
    for (const item of inputData.inputs) {
      const a = item.anchor;
      if (!a) throw Error("待审证据缺少来源标记");
      const rank =
        a.stance === "反驳"
          ? 0
          : a.type === "clip"
            ? 5
            : a.type === "passage"
              ? 3
              : a.type === "field"
                ? 2
                : 1;
      if (rank && (!picks.has(item.id) || picks.get(item.id).rank < rank))
        picks.set(item.id, { rank, key: a.key });
    }
    return { chosen: [...picks.values()].map((p) => p.key) };
  },
});
const preparation = createWorkflow({
  id: "topic-evidence-review",
  inputSchema: packet,
  outputSchema: selection,
})
  .then(read)
  .then(pin)
  .then(shortlist)
  .commit();
try {
  const request = await receive();
  const mastra = new Mastra({
    workflows: { research: workflow, preparation },
    logger: false,
  });
  const run = await mastra
    .getWorkflow(request.stage === "prepare" ? "preparation" : "research")
    .createRun();
  const result = await run.start({ inputData: request });
  if (result.status !== "success")
    throw Error(result.error?.message || "工作流执行失败");
  emit({ type: "done", ...result.result });
} catch (error) {
  emit({ type: "failure", reason: String(error.message).slice(0, 240) });
  process.exitCode = 1;
} finally {
  process.stdin.destroy();
}
