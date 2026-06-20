import type { ReactNode } from "react";
import { cx } from "@/lib/format";

export function SectionHead({
  eyebrow,
  title,
  lead,
  className,
  align = "center",
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  lead?: ReactNode;
  className?: string;
  align?: "center" | "left";
}) {
  return (
    <div
      className={cx(
        "max-w-[640px]",
        align === "center" ? "mx-auto text-center" : "",
        className
      )}
    >
      {eyebrow && (
        <div className="text-[12px] tracking-wider uppercase text-amber-600 font-medium mb-3">
          {eyebrow}
        </div>
      )}
      <h2 className="font-display text-[clamp(32px,4vw,48px)] leading-[1.05] tracking-tighter font-medium text-ink-1 m-0 text-balance">
        {title}
      </h2>
      {lead && (
        <p className="mt-3 text-lg leading-[1.55] text-ink-2 text-pretty">{lead}</p>
      )}
    </div>
  );
}
