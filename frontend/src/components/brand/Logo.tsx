import { cx } from "@/lib/format";

export function LogoMark({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden>
      <rect x="0" y="0" width="32" height="32" rx="8" fill="currentColor" className="text-accent" />
      <rect x="6" y="6" width="20" height="20" rx="4" fill="#fff8ed" />
      <circle cx="16" cy="16" r="4" fill="currentColor" className="text-accent" />
    </svg>
  );
}

export function Logo({ className, onDark }: { className?: string; onDark?: boolean }) {
  return (
    <div className={cx("inline-flex items-center gap-2.5", className)}>
      <LogoMark size={24} />
      <span
        className={cx(
          "font-display font-semibold text-[16px] tracking-tight",
          onDark ? "text-ink-inv" : "text-ink-1"
        )}
      >
        mindmirror
      </span>
    </div>
  );
}
