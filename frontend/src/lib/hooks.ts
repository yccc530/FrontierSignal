import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useVisible } from "./interaction";
import {
  api,
  type Category,
  type Source,
  type Stats,
  type SystemSettings,
  type TaskRun,
} from "./api";
export const useSources = (poll = false) => {
  const visible = useVisible();
  return useQuery({
    queryKey: ["sources"],
    queryFn: ({ signal }) => api<Source[]>("/sources", { signal }),
    refetchInterval: (query) =>
      visible && poll
        ? query.state.data?.some((source) => source.last_status === "running")
          ? 5000
          : 30000
        : false,
    refetchOnWindowFocus: "always",
  });
};
export const useCategories = () =>
  useQuery({
    queryKey: ["categories"],
    queryFn: ({ signal }) => api<Category[]>("/categories", { signal }),
  });
export const useSettings = () =>
  useQuery({
    queryKey: ["settings"],
    queryFn: ({ signal }) => api<SystemSettings>("/settings", { signal }),
  });
export const useStats = (poll = false) => {
  const visible = useVisible();
  return useQuery({
    queryKey: ["stats"],
    queryFn: ({ signal }) => api<Stats>("/stats", { signal }),
    refetchInterval: (query) =>
      visible && poll ? (query.state.data?.active_tasks ? 5000 : 30000) : false,
    refetchOnWindowFocus: "always",
  });
};
export const useTasks = () => {
  const visible = useVisible();
  return useQuery({
    queryKey: ["tasks"],
    queryFn: ({ signal }) => api<TaskRun[]>("/tasks", { signal }),
    refetchInterval: (query) =>
      visible
        ? query.state.data?.some((task) =>
            ["queued", "running"].includes(task.status),
          )
          ? 3000
          : 30000
        : false,
    refetchOnWindowFocus: "always",
  });
};
export function useAction<T = unknown>(method = "POST") {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown }) =>
      api<T>(path, {
        method,
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    onSuccess: (_, { path }) => {
      const keys: string[][] = [];
      if (path.startsWith("/sources"))
        keys.push(
          ["sources"],
          ["discovery-coverage"],
          ["coverage-audit"],
          ["tasks"],
          ["stats"],
        );
      if (path === "/collect" || path === "/analyze")
        keys.push(["tasks"], ["stats"]);
      if (path.startsWith("/articles/") && path.endsWith("/retry"))
        keys.push(
          ["article-state", path.split("/")[2]],
          ["chinese-summaries"],
          ["tasks"],
          ["stats"],
        );
      if (path.startsWith("/chinese-summaries"))
        keys.push(
          ["chinese-summaries"],
          ["article-state"],
          ["tasks"],
          ["stats"],
        );
      if (path.startsWith("/settings")) keys.push(["settings"], ["health"]);
      if (path === "/categories") keys.push(["categories"]);
      if (path === "/preferences") keys.push(["settings"], ["recommendations"]);
      if (path === "/recommendation-policy")
        keys.push(["recommendation-policy"], ["recommendations"]);
      if (path === "/discovery/budget")
        keys.push(["discovery-budget"], ["github-catalog"]);
      return Promise.all(
        keys.map((queryKey) => client.invalidateQueries({ queryKey })),
      );
    },
  });
}
