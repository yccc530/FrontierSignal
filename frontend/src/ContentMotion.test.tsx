import "@testing-library/jest-dom/vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useResultMotion } from "./lib/contentMotion";
import FeedbackButton from "./components/FeedbackButton";
import { TooltipProvider } from "./components/ui/tooltip";

let reduce = false;
let media: EventTarget;
const cancellations: ReturnType<typeof vi.fn>[] = [];
const animate = vi.fn(() => {
  const cancel = vi.fn();
  cancellations.push(cancel);
  return { cancel, onfinish: null, oncancel: null };
});
beforeEach(() => {
  reduce = false;
  media = new EventTarget();
  vi.stubGlobal("matchMedia", () => ({
    get matches() {
      return reduce;
    },
    addEventListener: media.addEventListener.bind(media),
    removeEventListener: media.removeEventListener.bind(media),
  }));
  Object.defineProperty(Element.prototype, "animate", {
    configurable: true,
    value: animate,
  });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
    top: 100,
    bottom: 200,
  } as DOMRect);
});
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(Element.prototype, "animate");
  animate.mockClear();
  cancellations.length = 0;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function Results({
  value = "one",
  next = "two",
  ready = true,
  failed = false,
  list = false,
}) {
  const motion = useResultMotion(value, ready, failed);
  return (
    <>
      <button onClick={() => motion.prepare(next, list ? "list" : "tab")}>
        切换
      </button>
      <div ref={motion.ref}>
        {Array.from({ length: 10 }, (_, i) => (
          <article className="article-row" key={i}>
            {value}
          </article>
        ))}
      </div>
    </>
  );
}
it("keeps first load and background refresh still, waits for requested content, and plays once", () => {
  const view = render(<Results />);
  expect(animate).not.toHaveBeenCalled();
  view.rerender(<Results ready={false} />);
  view.rerender(<Results />);
  expect(animate).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("切换"));
  view.rerender(<Results value="two" ready={false} />);
  expect(animate).not.toHaveBeenCalled();
  view.rerender(<Results value="two" />);
  expect(animate).toHaveBeenCalledTimes(1);
  view.rerender(<Results value="two" ready={false} />);
  view.rerender(<Results value="two" />);
  expect(animate).toHaveBeenCalledTimes(1);
});
it("honors the latest rapid selection and does not replay on history navigation", () => {
  const view = render(<Results />);
  fireEvent.click(screen.getByText("切换"));
  view.rerender(<Results value="two" next="three" ready={false} />);
  fireEvent.click(screen.getByText("切换"));
  view.rerender(<Results value="three" />);
  expect(animate).toHaveBeenCalledTimes(1);
  view.rerender(<Results value="two" />);
  expect(animate).toHaveBeenCalledTimes(1);
});
it("drops failed intent instead of animating a later background recovery", () => {
  const view = render(<Results />);
  fireEvent.click(screen.getByText("切换"));
  view.rerender(<Results value="two" failed />);
  view.rerender(<Results value="two" />);
  expect(animate).not.toHaveBeenCalled();
});
it("bounds list effects to six visible rows and cancels them on unmount", () => {
  const view = render(<Results list />);
  const outside = document.querySelector(".article-row")!;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    function (this: Element) {
      return (
        this === outside
          ? { top: 2000, bottom: 2100 }
          : { top: 100, bottom: 200 }
      ) as DOMRect;
    },
  );
  fireEvent.click(screen.getByText("切换"));
  view.rerender(<Results list value="two" />);
  expect(animate).toHaveBeenCalledTimes(6);
  expect(animate.mock.contexts).not.toContain(outside);
  view.unmount();
  cancellations.forEach((cancel) => expect(cancel).toHaveBeenCalled());
});
it("cancels active and pending motion when reduced motion changes dynamically", () => {
  const view = render(<Results />);
  fireEvent.click(screen.getByText("切换"));
  view.rerender(<Results value="two" next="three" />);
  fireEvent.click(screen.getByText("切换"));
  view.rerender(<Results value="three" ready={false} />);
  act(() => {
    reduce = true;
    media.dispatchEvent(new Event("change"));
  });
  cancellations.forEach((cancel) => expect(cancel).toHaveBeenCalled());
  view.rerender(<Results value="three" />);
  act(() => {
    reduce = false;
    media.dispatchEvent(new Event("change"));
  });
  expect(animate).toHaveBeenCalledTimes(1);
});

function Action({ save }: { save: () => Promise<unknown> }) {
  return (
    <TooltipProvider>
      <FeedbackButton label="收藏" onClick={save}>
        <svg />
      </FeedbackButton>
    </TooltipProvider>
  );
}
it("animates only acknowledged writes and suppresses duplicate clicks", async () => {
  let resolve!: () => void;
  const save = vi.fn(
    () =>
      new Promise<void>((done) => {
        resolve = done;
      }),
  );
  render(<Action save={save} />);
  fireEvent.click(screen.getByRole("button", { name: "收藏" }));
  fireEvent.click(screen.getByRole("button", { name: "收藏" }));
  expect(save).toHaveBeenCalledTimes(1);
  expect(animate).not.toHaveBeenCalled();
  await act(async () => resolve());
  expect(animate).toHaveBeenCalledTimes(1);
});
it("does not turn failed writes or a late response after unmount into success motion", async () => {
  const view = render(
    <Action
      save={async () => {
        throw new Error("拒绝写入");
      }}
    />,
  );
  await act(async () =>
    fireEvent.click(screen.getByRole("button", { name: "收藏" })),
  );
  expect(animate).not.toHaveBeenCalled();
  let resolve!: () => void;
  view.rerender(
    <Action
      save={() =>
        new Promise<void>((done) => {
          resolve = done;
        })
      }
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "收藏" }));
  view.unmount();
  await act(async () => resolve());
  expect(animate).not.toHaveBeenCalled();
});

it("does not animate a confirmed action inside an already closing inert reader", async () => {
  let resolve!: () => void;
  render(
    <div data-testid="reader">
      <Action
        save={() =>
          new Promise<void>((done) => {
            resolve = done;
          })
        }
      />
    </div>,
  );
  fireEvent.click(screen.getByRole("button", { name: "收藏" }));
  screen.getByTestId("reader").setAttribute("inert", "");
  await act(async () => resolve());
  expect(animate).not.toHaveBeenCalled();
});
