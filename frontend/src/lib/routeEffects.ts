import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { useLocation, useNavigationType } from "react-router-dom";
import { editing, useReducedMotion } from "./interaction";
import { navigation } from "./navigation";

export function useRouteEffects(content: RefObject<HTMLDivElement | null>) {
  const location = useLocation(),
    type = useNavigationType(),
    reduce = useReducedMotion();
  const previous = useRef(location.pathname);
  const currentKey = useRef(location.key);
  const positions = useRef(new Map<string, number>());
  const first = useRef(true);
  const focusPath = useRef(location.pathname);
  const lastList = useRef("");
  useEffect(() => {
    const original = history.scrollRestoration;
    history.scrollRestoration = "manual";
    const remember = () => {
      positions.current.set(currentKey.current, window.scrollY);
      if (positions.current.size > 50)
        positions.current.delete(positions.current.keys().next().value!);
    };
    window.addEventListener("scroll", remember, { passive: true });
    return () => {
      window.removeEventListener("scroll", remember);
      history.scrollRestoration = original;
    };
  }, []);
  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = location.pathname;
    if (before === location.pathname || reduce || !content.current?.animate)
      return;
    const rank = (path: string) =>
      navigation.findIndex((item) => item.to === path);
    const direction =
      type === "POP" ? 0 : Math.sign(rank(location.pathname) - rank(before));
    const tokens = getComputedStyle(document.documentElement);
    const distance = parseFloat(
      tokens.getPropertyValue("--motion-page-distance"),
    );
    const animation = content.current.animate(
      [
        { opacity: 0, transform: `translateX(${direction * distance}px)` },
        { opacity: 1, transform: "translateX(0px)" },
      ],
      {
        duration: parseFloat(tokens.getPropertyValue("--motion-page-enter")),
        easing: tokens.getPropertyValue("--motion-page-ease").trim(),
      },
    );
    return () => animation.cancel();
  }, [location.pathname, type, reduce, content]);
  useLayoutEffect(() => {
    const root = content.current;
    if (!root) return;
    currentKey.current = location.key;
    const changed = focusPath.current !== location.pathname;
    focusPath.current = location.pathname;
    const filters = new URLSearchParams(location.search);
    filters.delete("sel");
    filters.delete("saved");
    filters.sort();
    const list = ["/", "/feed", "/favorites", "/projects"].includes(
      location.pathname,
    )
      ? `${location.pathname}?${filters}`
      : "";
    const changedFilters = !!list && list !== lastList.current;
    lastList.current = list;
    if (type === "REPLACE" && !changed && !changedFilters)
      positions.current.set(location.key, window.scrollY);
    let focused = first.current || !changed;
    let restored = first.current;
    first.current = false;
    const target =
      type === "POP"
        ? positions.current.get(location.key) || 0
        : changed || changedFilters
          ? 0
          : window.scrollY;
    let frame = 0,
      canceled = false;
    const stop = () => {
      canceled = true;
      observer.disconnect();
      resize?.disconnect();
      cancelAnimationFrame(frame);
    };
    const restore = () => {
      if (canceled) return;
      if (!restored) {
        const maximum = document.documentElement.scrollHeight - innerHeight;
        if (maximum >= target || !root.querySelector('[aria-busy="true"]')) {
          window.scrollTo({
            top: Math.min(target, maximum),
            behavior: "instant",
          });
          restored = true;
        }
      }
      const heading = root.querySelector<HTMLHeadingElement>("h1");
      if (!focused && heading && !document.querySelector('[role="dialog"]')) {
        heading.tabIndex = -1;
        heading.focus({ preventScroll: true });
        focused = true;
      }
      if (restored && focused) stop();
    };
    const schedule = () => {
      if (!canceled) {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(restore);
      }
    };
    const observer = new MutationObserver(schedule);
    const resize =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true });
    resize?.observe(root);
    const intent = (event: Event) => {
      if (
        event instanceof KeyboardEvent &&
        (editing(event) ||
          ![
            "ArrowDown",
            "ArrowUp",
            "PageDown",
            "PageUp",
            "Home",
            "End",
            " ",
          ].includes(event.key))
      )
        return;
      stop();
    };
    for (const event of ["wheel", "pointerdown", "keydown"])
      window.addEventListener(event, intent, { passive: true });
    schedule();
    return () => {
      stop();
      for (const event of ["wheel", "pointerdown", "keydown"])
        window.removeEventListener(event, intent);
    };
  }, [location.key, location.pathname, location.search, type, content]);
}
