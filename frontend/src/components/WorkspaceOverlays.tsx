import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { api, type TaskRun } from "../lib/api";
import { useAction } from "../lib/hooks";
import { useArticlePatch } from "../lib/articleFlags";
import {
  editing,
  focusBack,
  readLocal,
  useVisible,
  writeLocal,
} from "../lib/interaction";
import { OverlayContext, type ReaderOwner } from "../lib/overlayContext";
import { displayError } from "../lib/messages";
import { ReaderContent } from "./ArticleDetail";
import CommandPanel, { type RecentReading } from "./CommandPanel";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";

type Overlay =
  { kind: "command" } | { kind: "reader"; id: string; owner?: ReaderOwner };
type Notice = {
  id: string;
  message: string;
  tone: "info" | "success" | "danger";
  task?: boolean;
};
const recentKey = "frontiersignal.recent-reading";
function recentReadings(): RecentReading[] {
  const value = readLocal(recentKey);
  return Array.isArray(value)
    ? value
        .filter(
          (item) =>
            item &&
            /^[a-z\d_-]{1,80}$/i.test(item.id) &&
            typeof item.title === "string",
        )
        .slice(0, 8)
        .map(({ id, title }) => ({ id, title: title.slice(0, 200) }))
    : [];
}
export function Toast({
  notice,
  dismiss,
  showTask,
}: {
  notice: Notice;
  dismiss: () => void;
  showTask: () => void;
}) {
  const [hover, setHover] = useState(false),
    [focus, setFocus] = useState(false);
  const remaining = useRef(6000);
  useEffect(() => {
    remaining.current = 6000;
  }, [notice.message]);
  useEffect(() => {
    if (hover || focus || notice.tone === "danger") return;
    const started = performance.now();
    const timer = setTimeout(dismiss, remaining.current);
    return () => {
      clearTimeout(timer);
      remaining.current = Math.max(
        0,
        remaining.current - (performance.now() - started),
      );
    };
  }, [hover, focus, notice.message, notice.tone, dismiss]);
  return (
    <div
      className={`toast toast-${notice.tone}`}
      role={notice.tone === "danger" ? "alert" : "status"}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onFocusCapture={() => setFocus(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocus(false);
      }}
    >
      <span>{notice.message}</span>
      <div className="toast-actions">
        {notice.task ? (
          <button className="text-button" onClick={showTask}>
            查看任务
          </button>
        ) : (
          <span />
        )}
        <button className="icon-button" aria-label="关闭通知" onClick={dismiss}>
          <X size={16} />
        </button>
      </div>
    </div>
  );
}

export default function WorkspaceOverlays({
  children,
}: {
  children: ReactNode;
}) {
  const [overlay, setOverlay] = useState<Overlay | null>(null),
    [recent, setRecent] = useState(recentReadings);
  const [notices, setNotices] = useState<Notice[]>([]),
    [tracked, setTracked] = useState<string[]>([]);
  const intent = useRef<Overlay | null>(null),
    last = useRef<Overlay | null>(null),
    opener = useRef<HTMLElement | null>(null);
  const missing = useRef(new Map<string, { count: number; at: number }>()),
    submitting = useRef(false),
    marked = useRef<string | null>(null);
  const taskAction = useAction<TaskRun>(),
    patch = useArticlePatch(),
    visible = useVisible();
  const navigate = useNavigate(),
    location = useLocation();
  const path = useRef(location.pathname);
  const change = useCallback((next: Overlay | null) => {
    if (
      next?.kind !== "reader" ||
      intent.current?.kind !== "reader" ||
      next.id !== intent.current.id
    )
      marked.current = null;
    intent.current = next;
    if (next) last.current = next;
    setOverlay(next);
  }, []);
  const controller = useMemo(
    () => ({
      read(id: string, owner?: ReaderOwner) {
        const previous = intent.current;
        if (
          previous?.kind === "reader" &&
          previous.id === id &&
          previous.owner?.owner === owner?.owner
        )
          return;
        if (!previous && !document.activeElement?.closest('[role="dialog"]'))
          opener.current = document.activeElement as HTMLElement;
        change({ kind: "reader", id, owner });
        if (
          previous?.kind === "reader" &&
          previous.owner?.owner !== owner?.owner
        )
          previous.owner?.close();
      },
      close(owner?: string) {
        const previous = intent.current;
        if (
          owner &&
          (previous?.kind !== "reader" || previous.owner?.owner !== owner)
        )
          return;
        change(null);
        if (previous?.kind === "reader") previous.owner?.close();
      },
      command() {
        const previous = intent.current;
        if (
          !previous &&
          document.querySelector('[role="dialog"]:not([data-workspace-dialog])')
        )
          return;
        if (previous?.kind === "command") return;
        if (!previous && !document.activeElement?.closest('[role="dialog"]'))
          opener.current = document.activeElement as HTMLElement;
        change({ kind: "command" });
        if (previous?.kind === "reader") previous.owner?.close();
      },
    }),
    [change],
  );
  useEffect(() => {
    if (path.current !== location.pathname) {
      controller.close();
      path.current = location.pathname;
    }
  }, [location.pathname, controller]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (
        !editing(event) &&
        !event.repeat &&
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        event.key.toLowerCase() === "k"
      ) {
        event.preventDefault();
        controller.command();
      }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [controller]);
  const record = useCallback(
    (id: string, title: string) =>
      setRecent((previous) => {
        if (
          previous[0]?.id === id &&
          previous[0]?.title === title.slice(0, 200)
        )
          return previous;
        const next = [
          { id, title: title.slice(0, 200) },
          ...previous.filter((item) => item.id !== id),
        ].slice(0, 8);
        writeLocal(recentKey, next);
        return next;
      }),
    [],
  );
  const removeRecent = useCallback(
    (id: string) =>
      setRecent((previous) => {
        const next = previous.filter((item) => item.id !== id);
        writeLocal(recentKey, next);
        return next;
      }),
    [],
  );
  const notify = useCallback(
    (notice: Notice) =>
      setNotices((previous) =>
        [...previous.filter((item) => item.id !== notice.id), notice].slice(-8),
      ),
    [],
  );
  const tasks = useQuery({
    queryKey: ["tasks"],
    queryFn: ({ signal }) => api<TaskRun[]>("/tasks", { signal }),
    enabled: tracked.length > 0,
    refetchInterval:
      visible && tracked.length && location.pathname !== "/tasks"
        ? 3000
        : false,
    refetchOnWindowFocus: "always",
  });
  useEffect(() => {
    if (tasks.error && tracked.length)
      notify({
        id: "task-status-error",
        message: `暂时无法读取任务状态：${displayError(tasks.error.message)}`,
        tone: "danger",
        task: true,
      });
  }, [tasks.error, tracked.length, notify]);
  useEffect(() => {
    if (patch.error)
      notify({
        id: "read-error",
        message: displayError(patch.error.message),
        tone: "danger",
      });
  }, [patch.error, notify]);
  useEffect(() => {
    if (!tasks.data || tasks.isFetching) return;
    for (const id of tracked) {
      const task = tasks.data.find((value) => value.id === id);
      if (
        task &&
        ["success", "partial", "failed", "interrupted"].includes(task.status)
      ) {
        const label = {
          success: "任务成功",
          partial: "任务部分失败",
          failed: "任务失败",
          interrupted: "任务已中断",
        }[task.status];
        notify({
          id,
          message: `${label}${task.error ? `：${displayError(task.error)}` : ""}`,
          tone: task.status === "success" ? "success" : "danger",
          task: true,
        });
        setTracked((ids) => ids.filter((value) => value !== id));
      } else if (!task) {
        const previous = missing.current.get(id);
        if (previous?.at === tasks.dataUpdatedAt) continue;
        const count = (previous?.count || 0) + 1;
        missing.current.set(id, { count, at: tasks.dataUpdatedAt });
        if (count >= 3) {
          notify({
            id,
            message: "最近任务记录中未找到该任务，状态暂无法确认",
            tone: "danger",
            task: true,
          });
          setTracked((ids) => ids.filter((value) => value !== id));
        }
      } else missing.current.delete(id);
    }
  }, [tasks.data, tasks.dataUpdatedAt, tasks.isFetching, tracked, notify]);
  const current = overlay || last.current;
  const rememberReading = useCallback(
    (id: string, title: string) => {
      record(id, title);
      if (
        intent.current?.kind === "reader" &&
        intent.current.id === id &&
        !intent.current.owner &&
        marked.current !== id
      ) {
        marked.current = id;
        patch.mutate({ path: `/articles/${id}`, body: { is_read: true } });
      }
    },
    [record, patch.mutate],
  );
  const read = (id: string) => controller.read(id);
  const go = (to: string) => {
    controller.close();
    navigate(to);
  };
  return (
    <OverlayContext.Provider value={controller}>
      {children}
      <Dialog
        open={!!overlay}
        onOpenChange={(open) => {
          if (!open) controller.close();
        }}
      >
        <DialogContent
          data-workspace-dialog="true"
          variant={current?.kind === "reader" ? "reader" : "command"}
          inert={!overlay}
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            queueMicrotask(() => {
              if (!intent.current) focusBack(opener.current);
            });
          }}
        >
          {current?.kind === "reader" ? (
            <ReaderContent
              id={current.id}
              sequence={current.owner?.sequence}
              active={!!overlay}
              onRead={rememberReading}
              onMissing={removeRecent}
              onSelect={(id) => {
                current.owner?.select(id);
                controller.read(id, current.owner);
              }}
            />
          ) : (
            <>
              <DialogHeader>
                <DialogTitle>快速查找</DialogTitle>
                <DialogDescription>
                  导航、最近阅读与资讯 / 项目
                </DialogDescription>
              </DialogHeader>
              <CommandPanel
                active={!!overlay}
                recent={recent}
                read={read}
                navigate={go}
                pending={taskAction.isPending}
                error={taskAction.error}
                submit={(taskPath) => {
                  if (submitting.current) return;
                  submitting.current = true;
                  const submittedFrom = intent.current;
                  taskAction.mutate(
                    { path: taskPath },
                    {
                      onSuccess: (task) => {
                        notify({
                          id: task.id,
                          message: "任务已提交",
                          tone: "info",
                          task: true,
                        });
                        setTracked((ids) => [...ids, task.id].slice(-8));
                        if (intent.current === submittedFrom)
                          controller.close();
                      },
                      onError: (error) =>
                        notify({
                          id: "submit-error",
                          message: displayError(error.message),
                          tone: "danger",
                        }),
                      onSettled: () => {
                        submitting.current = false;
                      },
                    },
                  );
                }}
              />
            </>
          )}
        </DialogContent>
      </Dialog>
      <section className="toast-region" aria-label="通知" inert={!!overlay}>
        {notices.map((notice) => (
          <Toast
            key={notice.id}
            notice={notice}
            dismiss={() =>
              setNotices((rows) => rows.filter((item) => item.id !== notice.id))
            }
            showTask={() => go("/tasks")}
          />
        ))}
      </section>
    </OverlayContext.Provider>
  );
}
