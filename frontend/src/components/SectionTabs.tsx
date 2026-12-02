import type { LucideIcon } from "lucide-react";
import { useRef } from "react";
import { useIndicator } from "../lib/interaction";

export type SectionTab = {
  id: string;
  label: string;
  count?: number;
  icon?: LucideIcon;
};

export const sectionTabId = (panelId: string, id: string) =>
  `${panelId}-tab-${id || "all"}`;

export default function SectionTabs({
  label,
  panelId,
  items,
  value,
  onChange,
  vertical = false,
}: {
  label: string;
  panelId: string;
  items: SectionTab[];
  value: string;
  onChange: (id: string) => void;
  vertical?: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const indicator = useIndicator(root, value);
  return (
    <div
      ref={root}
      className={`section-tabs${vertical ? " directory-tabs" : ""}`}
      role="tablist"
      aria-orientation={vertical ? "vertical" : "horizontal"}
      aria-label={label}
    >
      <span ref={indicator} className="tab-indicator" aria-hidden="true" />
      {items.map(({ id, label: itemLabel, count, icon: Icon }) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={value === id}
          aria-controls={panelId}
          tabIndex={value === id ? 0 : -1}
          className="section-tab"
          onClick={() => onChange(id)}
          onKeyDown={(event) => {
            const previousKey = vertical ? "ArrowUp" : "ArrowLeft";
            const nextKey = vertical ? "ArrowDown" : "ArrowRight";
            if (![previousKey, nextKey, "Home", "End"].includes(event.key))
              return;
            event.preventDefault();
            const offset = event.key === nextKey ? 1 : -1;
            const index = items.findIndex((item) => item.id === id);
            const next =
              items[
                event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? items.length - 1
                    : (index + offset + items.length) % items.length
              ];
            onChange(next.id);
            document.getElementById(sectionTabId(panelId, next.id))?.focus();
          }}
          id={sectionTabId(panelId, id)}
        >
          {Icon && <Icon size={16} aria-hidden="true" />}
          <span>{itemLabel}</span>
          {typeof count === "number" && (
            <span className="section-tab-count">{count}</span>
          )}
        </button>
      ))}
    </div>
  );
}
