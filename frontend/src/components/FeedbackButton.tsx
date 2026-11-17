import { useRef, type ComponentProps } from "react";
import { useLocalMotion } from "../lib/contentMotion";
import { IconButton } from "./common";

export default function FeedbackButton({
  onClick,
  children,
  ...props
}: Omit<ComponentProps<typeof IconButton>, "onClick"> & {
  onClick: () => Promise<unknown>;
}) {
  const glyph = useRef<HTMLSpanElement>(null);
  const pending = useRef(false);
  const { play, cancel } = useLocalMotion();
  return (
    <IconButton
      {...props}
      onClick={async () => {
        if (pending.current) return;
        pending.current = true;
        cancel();
        try {
          await onClick();
          play(glyph.current, "action");
        } catch {
          // The mutation/clipboard owner presents the actual error and rollback.
        } finally {
          pending.current = false;
        }
      }}
    >
      <span ref={glyph} className="action-glyph" aria-hidden="true">
        {children}
      </span>
    </IconButton>
  );
}
