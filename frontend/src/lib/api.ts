export type Source = {
  id: string;
  name: string;
  kind: string;
  url: string;
  enabled: boolean;
  automatic: boolean;
  interval_minutes: number;
  trust: string;
  last_run_at: string | null;
  last_success_at: string | null;
  last_status: string;
  last_error: string | null;
  discovery_topics?: string[];
  discovery_scope_customized?: boolean;
};
export type BriefKind =
  | "translation"
  | "facts"
  | "release"
  | "dataset"
  | "source"
  | "title"
  | "record"
  | "linked"
  | "comment"
  | "unavailable";
export type LocalBrief = {
  kind: BriefKind;
  text: string | null;
  passages?: string[];
  engine?: string | null;
  reason?: "translation" | "source" | null;
};
export type Article = {
  id: string;
  source_id: string;
  source: Source;
  title: string | null;
  body: string;
  original_url: string | null;
  author: string | null;
  published_at: string | null;
  source_updated_at?: string | null;
  collected_at: string;
  status: string;
  is_read: boolean;
  is_favorite: boolean;
  title_zh: string | null;
  summary_zh: string | null;
  local_brief?: LocalBrief | null;
  category: string | null;
  tags: string[] | null;
  score: number | null;
  is_ai_related: boolean | null;
  evidence: string | null;
  analysis_model: string | null;
  analyzed_at: string | null;
  analysis_error: string | null;
  embedding_error: string | null;
  metrics: ArticleMetrics;
  technical_score: number;
  technical_topics: string[];
  technical_reasons: string[];
  technical_eligible: boolean;
};
export type ArticleDetail = Article & {
  reading_revision?: string;
  summary_processing?: {
    can_retry: boolean;
    rounds: number;
    round_limit: number;
    next_attempt_at: string | null;
  };
  raw_versions: number;
  related: {
    id: string;
    title: string | null;
    title_zh: string | null;
    source: string;
    method: string;
    similarity: number;
  }[];
  attempts: {
    id: string;
    status: string;
    model: string;
    error: string | null;
    error_code?: string | null;
    http_status?: number | null;
    retryable?: boolean | null;
    validation_errors?: { field: string; code: string }[] | null;
    created_at: string;
    input_tokens: number | null;
    output_tokens: number | null;
  }[];
};
export type ArticleFlags = Pick<Article, "id" | "is_read" | "is_favorite">;
export type ArticleState = ArticleFlags & {
  reading_revision: string;
  status: string;
  analysis_error: string | null;
  summary_processing: NonNullable<ArticleDetail["summary_processing"]>;
};
export type ArticleList = Pick<
  Article,
  | "id"
  | "source_id"
  | "title"
  | "title_zh"
  | "summary_zh"
  | "local_brief"
  | "original_url"
  | "author"
  | "published_at"
  | "source_updated_at"
  | "collected_at"
  | "status"
  | "analysis_error"
  | "is_read"
  | "is_favorite"
  | "category"
  | "score"
  | "technical_topics"
> & {
  source: Pick<Source, "id" | "name" | "kind" | "trust">;
  metrics: Omit<
    ArticleMetrics,
    "model" | "resource" | "research" | "references"
  > & {
    model?: Pick<
      ModelInfo,
      | "id"
      | "publisher"
      | "release_status"
      | "task"
      | "task_label"
      | "access"
      | "hub_updated_at"
      | "hub_created_at"
      | "card_url"
      | "weights_url"
      | "code_url"
      | "paper_url"
    >;
    resource?: Pick<
      NonNullable<ArticleMetrics["resource"]>,
      "type" | "label" | "vibe_status"
    >;
  };
};
export type ArticleListPage = Omit<ArticlePage, "items"> & {
  items: ArticleList[];
};
export type Category = { id: string; label: string; description: string };
export type Stats = {
  total: number;
  favorites: number;
  unread: number;
  pending: number;
  analyzed: number;
  failed: number;
  enabled_sources: number;
  active_tasks: number;
  input_tokens: number | null;
  output_tokens: number | null;
  last_collection: string | null;
};
export type LLMConfig = {
  llm_base_url: string;
  llm_model: string;
  llm_timeout: number;
  llm_max_retries: number;
  llm_batch_size: number;
  llm_json_mode: boolean;
  embedding_model: string;
};
export type SummaryCoverage = {
  local?: Record<BriefKind | "pending" | "analysis", number> & {
    ready?: number;
    installed: boolean;
    busy: boolean;
    error: string | null;
  };
  policy: { all_content: boolean };
  automatic: boolean;
  batch_size: number;
  total: number;
  ready: number;
  queued: number;
  processing: number;
  retrying: number;
  failed: number;
  requeueable?: number;
  deferred: number;
  excluded: number;
  last_success_at: string | null;
};
export type SystemSettings = LLMConfig & {
  llm_key_configured: boolean;
  llm_configured: boolean;
  github_token_configured: boolean;
  interest_topics: string[];
  github_queries_per_run: number;
  github_track_per_run: number;
  proxy_configured: boolean;
  scheduler_enabled: boolean;
  config_file: string;
  prefilter_keywords: string[];
  semantic_threshold: number;
};
export type ArticlePage = {
  items: Article[];
  total: number;
  page: number;
  page_size: number;
};
export type TaskRun = {
  id: string;
  source_id: string | null;
  kind: string;
  status: string;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  added: number;
  updated: number;
  duplicates: number;
  filtered: number;
  failed: number;
  error: string | null;
  details?: {
    request: BackfillRequest;
    plan: BackfillPlan;
    pages: {
      group: string;
      page: number;
      candidates: number;
      filtered: number;
      status: string;
    }[];
  } | null;
};
export type BackfillRequest = {
  start_date: string;
  end_date: string;
  max_pages: number;
  start_page?: number;
  per_page: number;
  github_date_field: "created" | "pushed" | "both";
};
export type BackfillPlan = {
  bounded: boolean;
  timezone: string;
  start_date: string;
  end_date: string;
  groups: { id: string; label: string }[];
  max_requests: number;
  max_candidates: number;
};
export type CoverageAudit = {
  activity_truncated: boolean;
  coverage_basis: string;
  sources: {
    source_id: string;
    name: string;
    kind: string;
    enabled: boolean;
    last_success_at: string | null;
    hours_since_success: number | null;
    totals_7d: {
      tasks: number;
      added: number;
      updated: number;
      duplicates: number;
      filtered: number;
      failed: number;
    };
    days_without_successful_collection: string[] | null;
    backfill: { supported: boolean; kind: string };
    gaps: string[];
    groups: {
      id: string;
      label: string;
      last_scan_at: string | null;
      candidates: number | null;
      filtered: number | null;
      error: string | null;
      gaps: string[];
    }[];
  }[];
  backfills: {
    id: string;
    source_id: string;
    status: string;
    added: number;
    duplicates: number;
    failed: number;
    details: TaskRun["details"];
  }[];
};
export type DiscoveryBudget = {
  github_queries_per_run: number;
  github_candidates_per_query: number;
  github_track_per_run: number;
  github_code_checks: number;
  github_readme_checks: number;
  github_history_checks: number;
  github_search_pages: number;
  github_mature_queries: number;
  github_organization_queries: number;
  github_fixed_per_run: number;
};
export type ArticleMetrics = {
  publisher_id?: string;
  citations?: {
    count: number | null;
    provider: string;
    url?: string;
    observed_at?: string;
    checked_at: string;
    status: string;
    error?: string;
  };
  kind?: string;
  points?: number | null;
  comments_count?: number | null;
  discussion_url?: string;
  comments_sample?: {
    id: number;
    author: string | null;
    text: string;
    time: number | null;
  }[];
  authors?: string[];
  categories?: string[];
  downloads?: number | null;
  likes?: number | null;
  updated_at?: string | null;
  observed_at?: string;
  feed_time_kind?: "published" | "updated" | "unknown";
  model?: ModelInfo;
  research?: { quotes: EvidenceQuote[]; independent_replication: string };
  references?: { id: string; kind: string; url: string }[];
  resource?: {
    type: string;
    label: string;
    readme_status?: string;
    vibe_status: string;
    vibe_evidence?: { text: string; source_url: string } | null;
    quotes: EvidenceQuote[];
    execution_verified: boolean;
  };
};
export type EvidenceQuote = {
  kind: string;
  text: string;
  source_url: string;
  revision: string | null;
};
export type ModelInfo = {
  id: string | null;
  publisher_id: string | null;
  publisher: string;
  publisher_verified: boolean;
  publisher_evidence: string | null;
  task: string | null;
  task_label?: string | null;
  modalities?: { inputs: string[]; outputs: string[]; basis: string } | null;
  specifications?: {
    kind: string;
    text: string;
    source_url: string;
    revision: string | null;
  }[];
  topics: string[];
  version: string | null;
  revision?: string | null;
  license: string | null;
  access: string;
  weight_file_count?: number;
  hub_created_at?: string | null;
  hub_updated_at?: string | null;
  release_at: string | null;
  release_status: string;
  release_evidence: string | null;
  card_status: string;
  card_revision?: string | null;
  card_url: string | null;
  weights_url: string | null;
  code_url: string | null;
  paper_url: string | null;
};
export type Publisher = {
  region?: "china" | "global";
  id: string;
  label: string;
  author: string | null;
  website: string;
  verification: string;
  evidence_url: string;
  verified_at: string;
};
export type Topic = {
  id: string;
  label: string;
  group?: string;
  batch?: number;
  discovery_ready?: boolean;
  collectors?: string[];
};
export type DiscoveryCoverage = {
  topics: Topic[];
  sources: {
    source_id: string;
    name: string;
    enabled: boolean;
    automatic: boolean;
    scan_cycle_hours: number;
    request_budget: number;
    priority_scan_hours?: number | null;
    groups: {
      id: string;
      label: string;
      topics: string[];
      status: string;
      last_scan_at: string | null;
      last_success_at: string | null;
      candidates: number | null;
      error: string | null;
      priority?: boolean;
      added?: number;
      updated?: number;
      duplicates?: number;
      failed?: number;
    }[];
  }[];
};
export type StarGrowth = {
  value: number | null;
  baseline_at: string | null;
  observed_at: string | null;
  window_hours: number | null;
  reason: string;
};
export type RepositoryTracking = {
  full_name: string;
  sampling_tier: "watch" | "library" | "disabled";
  last_attempt_at: string | null;
  last_success_at: string | null;
  next_attempt_at: string;
  consecutive_failures: number;
  error_code: string | null;
  http_status: number | null;
  error_stage: string | null;
};
export type Project = {
  id: string;
  article_id: string;
  name: string;
  description: string | null;
  summary_zh: string | null;
  local_brief?: LocalBrief | null;
  analysis_status?: string;
  analysis_error?: string | null;
  url: string;
  language: string | null;
  license: string | null;
  topics: string[];
  stars: number;
  forks: number;
  growth_24h: StarGrowth;
  growth_7d: StarGrowth;
  momentum: {
    status: "surging" | "rising" | "new" | "watching";
    is_rising: boolean;
    is_new: boolean;
    age_days: number | null;
    acceleration: number | null;
    score: number;
    signal: {
      value: number;
      kind: "snapshot_net" | "github_daily";
      label: string;
      start_at: string;
      end_at: string;
      observed_at: string;
      window_hours: number;
      rate_per_hour: number;
      relative_percent: number | null;
      relative_label: string;
    } | null;
  };
  created_at: string | null;
  pushed_at: string | null;
  updated_at: string | null;
  observed_at: string;
  first_seen_at: string;
  has_code: boolean | null;
  code_evidence: string[];
  latest_release: {
    tag_name: string;
    html_url: string;
    published_at: string | null;
  } | null;
  tracked: boolean;
  sampling_tier?: RepositoryTracking["sampling_tier"];
  tracking?: RepositoryTracking | null;
  recommendation_score: number;
  reasons: string[];
  is_read: boolean;
  is_favorite: boolean;
  infrastructure?: {
    kind: string;
    label: string;
    basis: string;
    evidence_url?: string;
  } | null;
  official_organization?: {
    label: string;
    evidence_url: string;
    verified_at: string;
    basis: string;
  } | null;
  discovery_channels?: string[];
};
export type Recommendation = {
  article: ArticleList;
  recommendation_score: number;
  reasons: string[];
  related_count: number;
  exposure?: { revision_hash: string; status: string; recent: boolean };
};
export type RecommendationPolicy = {
  section_limits: Record<string, number>;
  topic_weights: Record<string, number>;
  repeat_hours: number;
};
export type RuntimeReport = {
  observation: {
    started_at: string | null;
    observed_hours: number;
    samples: number;
    window_hours: number;
    max_gap_minutes: number | null;
    status: string;
    seven_day_status: string;
  };
  scheduler_enabled: boolean;
  concurrency: number;
  task_timeout_seconds: number;
  runs_24h: { status: string; count: number; added: number; failed: number }[];
  llm_24h: {
    attempts: number;
    input_tokens: number | null;
    output_tokens: number | null;
  };
};
export type Dashboard = {
  policy?: RecommendationPolicy;
  generated_at: string;
  topics: Topic[];
  interests: string[];
  projects: Project[];
  emerging_projects: Project[];
  sections: {
    id: string;
    title: string;
    window: string;
    items: Recommendation[];
  }[];
  counts: {
    projects: number;
    growth_pending: number;
    rising: number;
    new: number;
  };
  coverage: {
    project_candidates_truncated: boolean;
    article_candidates_truncated: boolean;
    candidate_limit: number;
    article_candidates_loaded?: number;
    sections?: Record<
      string,
      { budget: number; loaded: number; truncated: boolean }
    >;
  };
};
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      "X-FrontierSignal": "1",
      ...init?.headers,
    },
  });
  if (!response.ok) {
    let detail = `请求失败 (${response.status})`;
    try {
      const value = await response.json();
      detail =
        typeof value.detail === "string"
          ? value.detail
          : `输入不符合要求 (${response.status})`;
    } catch {
      /* Preserve the HTTP error for non-JSON responses. */
    }
    throw new ApiError(detail, response.status);
  }
  return response.json() as Promise<T>;
}
export const dateTime = (value: string | null) =>
  value
    ? new Date(value).toLocaleString("zh-CN", {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "时间未提供";

export function articleTime(article: ArticleList): string {
  const model = article.metrics?.model;
  if (article.source.kind === "hf_models") {
    const updated =
      article.source_updated_at ||
      model?.hub_updated_at ||
      article.metrics?.updated_at;
    return updated
      ? `Hub 更新 ${dateTime(updated)}`
      : `首次发现 ${dateTime(article.collected_at)}`;
  }
  return article.published_at
    ? `${article.metrics?.feed_time_kind === "updated" ? "来源更新 " : ""}${dateTime(article.published_at)}`
    : `首次发现 ${dateTime(article.collected_at)}`;
}
