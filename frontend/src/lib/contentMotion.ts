import { useCallback, useLayoutEffect, useRef } from "react";
import { useReducedMotion, useVisible } from "./interaction";

type Scene = "action" | "tab" | "list" | "reading" | "update";

// Each owner cancels only its own effects; dialog and route motion stay separate.
export function useLocalMotion() {
  const reduce = useReducedMotion();
  const visible = useVisible();
  const allowed = !reduce && visible;
  const live = useRef(false);
  const animations = useRef(new Set<Animation>());
  const cancel = useCallback(() => {
    animations.current.forEach((animation) => animation.cancel());
    animations.current.clear();
  }, []);
  useLayoutEffect(() => {
    live.current = allowed;
    if (!allowed) cancel();
    return () => {
      live.current = false;
      cancel();
    };
  }, [allowed, cancel]);
  const play = useCallback(
    (element: Element | null, scene: Scene, index = 0) => {
      if (
        !live.current ||
        !element?.isConnected ||
        element.closest("[inert]") ||
        !element.animate
      )
        return;
      const tokens = getComputedStyle(document.documentElement);
      const value = (name: string) =>
        tokens.getPropertyValue(`--motion-${name}`).trim();
      const duration = parseFloat(
        value(scene === "action" ? "feedback-enter" : "content-enter"),
      );
      const distance = value("content-distance");
      const frames =
        scene === "action"
          ? [
              { transform: "scale(1)" },
              { transform: `scale(${value("feedback-scale")})`, offset: 0.4 },
              { transform: "scale(1)" },
            ]
          : [
              {
                opacity: 0.4,
                transform:
                  scene === "update"
                    ? "none"
                    : `translate${scene === "tab" ? "X" : "Y"}(${distance})`,
              },
              { opacity: 1, transform: "none" },
            ];
      const animation = element.animate(frames, {
        id: `feedback-${scene}`,
        duration,
        delay: index * parseFloat(value("content-stagger")),
        easing: value("local-ease"),
        fill: "backwards",
      });
      animations.current.add(animation);
      const release = () => animations.current.delete(animation);
      animation.onfinish = release;
      animation.oncancel = release;
    },
    [],
  );
  return { allowed, cancel, play };
}

export function useResultMotion(key: string, ready: boolean, failed = false) {
  const ref = useRef<HTMLDivElement>(null);
  const intent = useRef<{ key: string; scene: Scene } | null>(null);
  const previous = useRef(key);
  const { allowed, play, cancel } = useLocalMotion();
  const prepare = (nextKey: string, scene: Scene) => {
    cancel();
    intent.current =
      allowed && nextKey !== key ? { key: nextKey, scene } : null;
  };
  useLayoutEffect(() => {
    if (previous.current !== key || failed) cancel();
    previous.current = key;
    const next = intent.current;
    if (!next) return;
    if (!allowed || failed || next.key !== key) {
      intent.current = null;
      cancel();
      return;
    }
    if (!ready || !ref.current) return;
    intent.current = null;
    if (next.scene !== "list") {
      play(ref.current, next.scene);
      return;
    }
    // Read geometry together, then animate at most six currently visible rows.
    const candidates = Array.from(
      ref.current.querySelectorAll(
        ".article-row, .project-item, .featured-item, .recommend-item",
      ),
    );
    const visible = candidates.filter((element) => {
      const box = element.getBoundingClientRect();
      return box.bottom > 0 && box.top < window.innerHeight;
    });
    visible
      .slice(0, 6)
      .forEach((element, index) => play(element, "list", index));
    if (!candidates.length) play(ref.current, "tab");
  }, [key, ready, failed, allowed, play, cancel]);
  return { ref, prepare };
}
