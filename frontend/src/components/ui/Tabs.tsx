import type { ReactNode } from "react";
import { cx } from "@/lib/format";

export function Tabs({
  value,
  onChange,
  items,
  className,
}: {
  value: string;
  onChange: (v: string) => void;
  items: Array<{ value: string; label: ReactNode; count?: number }>;
  className?: string;
}) {
  return (
    <div className={cx("flex gap-0.5 border-b border-border", className)}>
      {items.map((it) => {
        const active = it.value === value;
        return (
          <button
            key={it.value}
            type="button"
            onClick={() => onChange(it.value)}
            className={cx(
              "px-3.5 py-2 -mb-px text-[13px] border-b-2 transition-colors duration-[160ms] ease-out-dds cursor-pointer",
              active
                ? "text-ink-1 border-accent font-medium"
                : "text-ink-3 border-transparent hover:text-ink-1"
            )}
          >
            <span>{it.label}</span>
            {typeof it.count === "number" && (
              <span className={cx("ml-2 font-mono text-[11px]", active ? "text-ink-3" : "text-ink-4")}>{it.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
