import {
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type RefObject,
} from "react";

const visibility = (notify: () => void) => {
  document.addEventListener("visibilitychange", notify);
  return () => document.removeEventListener("visibilitychange", notify);
};
export function useVisible() {
  return useSyncExternalStore(
    visibility,
    () => document.visibilityState !== "hidden",
    () => true,
  );
}
const reduced = () => window.matchMedia?.("(prefers-reduced-motion: reduce)");
const motionSubscription = (notify: () => void) => {
  const query = reduced();
  query?.addEventListener("change", notify);
  return () => query?.removeEventListener("change", notify);
};
export function useReducedMotion() {
  return useSyncExternalStore(
    motionSubscription,
    () => reduced()?.matches ?? false,
    () => true,
  );
}
export function editing(event: KeyboardEvent) {
  return (
    event.defaultPrevented ||
    event.isComposing ||
    event.keyCode === 229 ||
    (event.target instanceof Element &&
      !event.target.closest("[inert]") &&
      !!event.target.closest(
        "input, textarea, select, [contenteditable]:not([contenteditable=false])",
      ))
  );
}
export function focusBack(target: HTMLElement | null) {
  const destination =
    target?.isConnected && !target.closest('[inert], [aria-hidden="true"]')
      ? target
      : document.querySelector<HTMLElement>(".page-content h1, .topbar button");
  if (destination) {
    if (destination.matches("h1")) destination.tabIndex = -1;
    destination.focus({ preventScroll: true });
  }
}
export function readLocal(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) || "null");
  } catch {
    return null;
  }
}
export function writeLocal(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* Storage is optional. */
  }
}

export function useIndicator(
  root: RefObject<HTMLElement | null>,
  value: string,
  vertical = false,
) {
  const indicator = useRef<HTMLSpanElement>(null);
  const previous = useRef<string | null>(null);
  const reduce = useReducedMotion();
  useLayoutEffect(() => {
    const container = root.current,
      marker = indicator.current;
    if (!container || !marker) return;
    let frame = 0,
      disposed = false,
      animation: Animation | undefined;
    const measure = () => {
      if (disposed) return;
      const active = container.querySelector<HTMLElement>(
        '[aria-selected="true"], [aria-current="page"]',
      );
      if (!active) {
        marker.style.opacity = "0";
        return;
      }
      const box = active.getBoundingClientRect(),
        parent = container.getBoundingClientRect();
      const from = getComputedStyle(marker).transform;
      const x =
        box.left - parent.left + container.scrollLeft - container.clientLeft;
      const y =
        box.top - parent.top + container.scrollTop - container.clientTop;
      const transform = vertical
        ? `translate(0px, ${y + 8}px) scaleY(${Math.max(1, box.height - 16)})`
        : `translate(${x}px, ${y + box.height - 2}px) scaleX(${box.width})`;
      const animate =
        previous.current !== null && previous.current !== value && !reduce;
      animation?.cancel();
      marker.style.transform = transform;
      marker.style.opacity = "1";
      if (animate && marker.animate) {
        const tokens = getComputedStyle(document.documentElement);
        animation = marker.animate([{ transform: from }, { transform }], {
          duration: parseFloat(tokens.getPropertyValue("--motion-local-enter")),
          easing: tokens.getPropertyValue("--motion-local-ease").trim(),
        });
      }
      previous.current = value;
    };
    const schedule = () => {
      if (disposed) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    measure();
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(schedule);
    observer?.observe(container);
    container
      .querySelectorAll("button, a")
      .forEach((element) => observer?.observe(element));
    window.addEventListener("resize", schedule);
    document.fonts?.ready.then(schedule);
    document.fonts?.addEventListener("loadingdone", schedule);
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      animation?.cancel();
      observer?.disconnect();
      window.removeEventListener("resize", schedule);
      document.fonts?.removeEventListener("loadingdone", schedule);
    };
  }, [root, value, vertical, reduce]);
  return indicator;
}
