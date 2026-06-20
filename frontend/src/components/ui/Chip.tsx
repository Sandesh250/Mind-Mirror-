import type { ReactNode } from "react";
import { cx, toneClasses, type Tone } from "@/lib/format";

export interface ChipProps {
  tone?: Tone;
  children: ReactNode;
  dot?: boolean;
  className?: string;
  outline?: boolean;
}

export function Chip({ tone = "neutral", children, dot, outline, className }: ChipProps) {
  const t = toneClasses[tone];
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1.5 rounded-pill px-2.5 py-[3px] text-[12px] font-medium whitespace-nowrap",
        outline ? "bg-surface border" : t.bg,
        outline ? "border-border-strong text-ink-2" : t.ink,
        outline && "",
        className
      )}
    >
      {dot && <span className={cx("inline-block w-1.5 h-1.5 rounded-pill", t.dot)} />}
      {children}
    </span>
  );
}
