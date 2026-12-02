export const sectionNames = {
  all: "全部动态",
  projects: "GitHub 项目",
  new: "新增项目",
  papers: "论文",
  models: "模型",
  tools: "工具",
  releases: "版本发布",
  datasets: "数据集",
  workflows: "工作流",
  discussions: "技术讨论",
  official: "官方动态",
  other: "其他资讯",
} as const;
export type CatalogSection = keyof typeof sectionNames;
export const sortNames = {
  mixed: "综合",
  activity: "最近动态",
  added: "收录时间",
  created: "仓库创建",
  stars: "累计 Stars",
  heat: "项目热度",
  growth24: "24h 净增",
  forks: "Forks",
  citations: "被引次数",
  downloads: "下载量",
  points: "讨论热度",
} as const;
export type CatalogSort = keyof typeof sortNames;
export const isCatalogSection = (
  value: string | null,
): value is CatalogSection => !!value && Object.hasOwn(sectionNames, value);
export const isProjectSection = (section: CatalogSection) =>
  section === "projects" || section === "new";

export function sortsFor(section: CatalogSection): CatalogSort[] {
  if (isProjectSection(section))
    return [
      "activity",
      "heat",
      "stars",
      "growth24",
      "added",
      "created",
      "forks",
    ];
  const options: CatalogSort[] =
    section === "all" ? ["mixed", "activity", "added"] : ["activity", "added"];
  if (section === "papers") options.push("citations");
  if (section === "models" || section === "datasets") options.push("downloads");
  if (section === "discussions") options.push("points");
  return options;
}

export type CatalogRow = {
  id: string;
  section: CatalogSection;
  title: string | null;
  title_zh: string | null;
  excerpt: string | null;
  brief_kind?: import("./api").BriefKind | null;
  repository: string | null;
  source_kind: string;
  source_name: string;
  topics: string[];
  url: string | null;
  language: string | null;
  stars: number | null;
  forks: number | null;
  growth: number | null;
  daily_stars: number | null;
  daily_observed_at: string | null;
  baseline_at: string | null;
  growth_at: string | null;
  citations: number | null;
  downloads: number | null;
  points: number | null;
  archived: boolean | null;
  is_read: boolean;
  is_favorite: boolean;
  added: string;
  activity: string;
  created_at: string | null;
  pushed_at: string | null;
  observed_at: string | null;
  source_updated_at: string | null;
  published_at: string | null;
};
export type CatalogPage = {
  items: CatalogRow[];
  counts: Partial<Record<CatalogSection, number>>;
  total: number;
  page: number;
  page_size: number;
  sort: CatalogSort;
  heat_day: string;
};

export function catalogLocation(params: URLSearchParams) {
  const board = params.get("board");
  const section = isCatalogSection(board) ? board : "all";
  const basis = params.get("basis") === "created" ? "created" : "added";
  const options = sortsFor(section),
    requestedSort = params.get("sort") as CatalogSort;
  const sort = options.includes(requestedSort)
    ? requestedSort
    : section === "new"
      ? basis
      : options[0];
  const direction =
    sort !== "mixed" && params.get("direction") === "asc" ? "asc" : "desc";
  const requested = Number(params.get("page"));
  const page = Number.isSafeInteger(requested) && requested > 0 ? requested : 1;
  const size = [30, 50, 100].includes(Number(params.get("size")))
    ? Number(params.get("size"))
    : 30;
  const days = [7, 30, 90, 365].includes(Number(params.get("days")))
    ? Number(params.get("days"))
    : 7;
  const q = params.get("q")?.trim() || "",
    topic = params.get("topic") || "";
  const query = new URLSearchParams({
    section,
    sort,
    direction,
    page: String(page),
    page_size: String(size),
  });
  if (q) query.set("q", q);
  if (topic) query.set("topic", topic);
  if (section === "new") {
    query.set("basis", basis);
    query.set("days", String(days));
  }
  return {
    section,
    basis,
    days,
    sort,
    direction,
    options,
    page,
    size,
    q,
    topic,
    query,
  };
}

export function catalogBoard(params: URLSearchParams, board: CatalogSection) {
  const next = new URLSearchParams();
  for (const name of ["q", "topic", "size"]) {
    const value = params.get(name);
    if (value) next.set(name, value);
  }
  if (board !== "all") next.set("board", board);
  return next;
}
