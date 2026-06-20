import type { ReactNode } from "react";
import { cx } from "@/lib/format";

export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <kbd
      className={cx(
        "inline-flex items-center justify-center min-w-[20px] h-5 px-1.5",
        "font-mono text-[11px] text-ink-3 bg-surface-2 border border-border rounded",
        className
      )}
    >
      {children}
    </kbd>
  );
}
