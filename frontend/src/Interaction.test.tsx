import { afterEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
} from "@testing-library/react";
import { Toast } from "./components/WorkspaceOverlays";
import {
  editing,
  readLocal,
  useReducedMotion,
  useVisible,
  writeLocal,
} from "./lib/interaction";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("guards shortcuts during editing, composition and already handled events", () => {
  for (const tag of ["input", "textarea", "select", "div"]) {
    const target = document.createElement(tag);
    if (tag === "div") target.contentEditable = "true";
    if (tag === "div") target.setAttribute("contenteditable", "true");
    const event = new KeyboardEvent("keydown", { key: "k", ctrlKey: true });
    Object.defineProperty(event, "target", { value: target });
    expect(editing(event)).toBe(true);
  }
  expect(editing(new KeyboardEvent("keydown", { isComposing: true }))).toBe(
    true,
  );
  expect(editing(new KeyboardEvent("keydown", { keyCode: 229 }))).toBe(true);
  const handled = new KeyboardEvent("keydown", { cancelable: true });
  handled.preventDefault();
  expect(editing(handled)).toBe(true);
  expect(
    editing(new KeyboardEvent("keydown", { key: "b", ctrlKey: true })),
  ).toBe(false);
});

it("tolerates unavailable storage and malformed saved preferences", () => {
  vi.spyOn(Storage.prototype, "getItem").mockReturnValue("invalid-json");
  expect(readLocal("frontiersignal.sidebar")).toBeNull();
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new DOMException("blocked", "SecurityError");
  });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("blocked", "SecurityError");
  });
  expect(readLocal("frontiersignal.sidebar")).toBeNull();
  expect(() => writeLocal("frontiersignal.sidebar", true)).not.toThrow();
});

it("updates reduced motion dynamically and releases its subscription", () => {
  const events = new EventTarget();
  let matches = false;
  const remove = vi.spyOn(events, "removeEventListener");
  vi.stubGlobal("matchMedia", () => ({
    get matches() {
      return matches;
    },
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
  }));
  const hook = renderHook(() => useReducedMotion());
  expect(hook.result.current).toBe(false);
  act(() => {
    matches = true;
    events.dispatchEvent(new Event("change"));
  });
  expect(hook.result.current).toBe(true);
  hook.unmount();
  expect(remove).toHaveBeenCalledWith("change", expect.any(Function));
});

it("observes visibility changes and releases the listener on unmount", () => {
  const state = vi
    .spyOn(document, "visibilityState", "get")
    .mockReturnValue("visible");
  const remove = vi.spyOn(document, "removeEventListener");
  const hook = renderHook(() => useVisible());
  expect(hook.result.current).toBe(true);
  act(() => {
    state.mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
  });
  expect(hook.result.current).toBe(false);
  act(() => {
    state.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
  });
  expect(hook.result.current).toBe(true);
  hook.unmount();
  expect(remove).toHaveBeenCalledWith("visibilitychange", expect.any(Function));
});

it("pauses ordinary toast dismissal on mouse hover and keyboard focus", () => {
  vi.useFakeTimers();
  const dismiss = vi.fn();
  render(
    <Toast
      notice={{ id: "one", tone: "info", message: "已提交" }}
      dismiss={dismiss}
      showTask={() => {}}
    />,
  );
  const notice = screen.getByRole("status");
  act(() => vi.advanceTimersByTime(2000));
  fireEvent.mouseEnter(notice);
  act(() => vi.advanceTimersByTime(10000));
  expect(dismiss).not.toHaveBeenCalled();
  fireEvent.focus(screen.getByRole("button", { name: "关闭通知" }));
  fireEvent.mouseLeave(notice);
  act(() => vi.advanceTimersByTime(10000));
  expect(dismiss).not.toHaveBeenCalled();
  fireEvent.blur(screen.getByRole("button", { name: "关闭通知" }), {
    relatedTarget: document.body,
  });
  act(() => vi.advanceTimersByTime(6000));
  expect(dismiss).toHaveBeenCalledOnce();
});

it("keeps important failures until explicitly dismissed", () => {
  vi.useFakeTimers();
  const dismiss = vi.fn();
  render(
    <Toast
      notice={{ id: "one", tone: "danger", message: "上游拒绝请求" }}
      dismiss={dismiss}
      showTask={() => {}}
    />,
  );
  act(() => vi.advanceTimersByTime(60000));
  expect(dismiss).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "关闭通知" }));
  expect(dismiss).toHaveBeenCalledOnce();
});
