import {
  keepPreviousData,
  useMutation,
  useMutationState,
  useQuery,
  useQueryClient,
  type Query,
  type UseQueryOptions,
} from "@tanstack/react-query";
import {
  api,
  type ArticleDetail,
  type ArticleFlags,
  type ArticleListPage,
  type ArticleState,
  type Dashboard,
  type Project,
} from "./api";

type Flags = Partial<Omit<ArticleFlags, "id">>;
type Change = { path: string; body: Flags };
type FlagItem = ArticleFlags & { article_id?: string };
type FlagData =
  | ArticleDetail
  | ArticleState
  | ArticleListPage
  | { items: Project[]; total: number }
  | Dashboard;
const mutationKey = ["article-flags"];
const roots = [
  "articles",
  "projects",
  "recommendations",
  "article",
  "article-state",
];
const articleId = (change: Change) => change.path.split("/")[2];

function updateFlags<T extends FlagData>(data: T, id: string, flags: Flags): T {
  const item = <V extends FlagItem>(value: V): V =>
    (value.article_id || value.id) === id ? { ...value, ...flags } : value;
  if ("sections" in data)
    return {
      ...data,
      projects: data.projects.map(item),
      emerging_projects: data.emerging_projects.map(item),
      sections: data.sections.map((section) => ({
        ...section,
        items: section.items.map((entry) => ({
          ...entry,
          article: item(entry.article),
        })),
      })),
    };
  if ("items" in data) return { ...data, items: data.items.map(item) };
  return { ...data, ...(data.id === id ? flags : {}) };
}

function affectedList(query: Query, flags: Flags) {
  if (query.queryKey[0] !== "articles") return false;
  const params = new URLSearchParams(String(query.queryKey[1]));
  return (
    (flags.is_read !== undefined && params.has("read")) ||
    (flags.is_favorite !== undefined && params.has("favorite"))
  );
}

function usePendingFlags() {
  return useMutationState({
    filters: { mutationKey, status: "pending", exact: true },
    select: (mutation) => mutation.state.variables as Change,
  });
}

// Pending overlays never enter the confirmed cache, so rollback cannot erase
// another article's successful write or restore stale reading content.
export function useFlaggedQuery<T extends FlagData>(
  options: UseQueryOptions<T>,
) {
  const pending = usePendingFlags();
  return useQuery({
    placeholderData: ["articles", "projects", "recommendations"].includes(
      String(options.queryKey[0]),
    )
      ? keepPreviousData
      : undefined,
    ...options,
    select: (data: T) =>
      pending.reduce(
        (value, change) => updateFlags(value, articleId(change), change.body),
        data,
      ),
  });
}

export function useArticlePatch() {
  const client = useQueryClient();
  return useMutation({
    mutationKey,
    // Keep writes ordered across list and dialog hooks, including rapid toggles.
    scope: { id: "article-flags" },
    onMutate: async (change: Change) => {
      const id = articleId(change);
      await client.cancelQueries({
        predicate: (query) =>
          roots.includes(String(query.queryKey[0])) &&
          query.queryKey[0] !== "article" &&
          query.state.data !== undefined &&
          (query.queryKey[0] !== "article-state" || query.queryKey[1] === id),
      });
      // Confirmed data remains the rollback snapshot; optimistic values live only
      // in the pending overlay, so one failure cannot undo another saved field.
      return client.getQueriesData<FlagData>({
        predicate: (query) => roots.includes(String(query.queryKey[0])),
      });
    },
    onError: (_error, _change, snapshots) => {
      for (const [key, data] of snapshots || []) {
        const query = client
          .getQueryCache()
          .find({ queryKey: key, exact: true });
        if (data && query?.isActive() && query.state.data === undefined)
          client.setQueryData(key, data);
      }
    },
    mutationFn: ({ path, body }: Change) =>
      api<ArticleFlags>(`${path}?view=flags`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    onSuccess: async (result, change) => {
      const id = articleId(change);
      const flags: Flags = {};
      for (const key of ["is_read", "is_favorite"] as const)
        if (change.body[key] !== undefined) flags[key] = result[key];
      const matching = (query: Query) =>
        roots.includes(String(query.queryKey[0])) &&
        (!["article", "article-state"].includes(String(query.queryKey[0])) ||
          query.queryKey[1] === id);
      // A response already in flight must not undo a confirmed flag change.
      await client.cancelQueries({
        predicate: (query) =>
          matching(query) && query.queryKey[0] !== "article",
      });
      client.setQueriesData<FlagData>({ predicate: matching }, (data) =>
        data ? updateFlags(data, id, flags) : data,
      );
      await Promise.all([
        client.invalidateQueries({ queryKey: ["stats"] }),
        client.invalidateQueries({
          predicate: (query) => affectedList(query, flags),
        }),
        // Restart only initial reads that were canceled before receiving data.
        client.refetchQueries({
          type: "active",
          predicate: (query) =>
            matching(query) &&
            query.queryKey[0] !== "article" &&
            query.state.data === undefined,
        }),
      ]);
    },
  });
}
