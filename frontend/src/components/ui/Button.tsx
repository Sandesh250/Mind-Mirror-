import { forwardRef } from "react";
import type { ButtonHTMLAttributes, ForwardedRef } from "react";
import { cx } from "@/lib/format";

type Variant = "primary" | "secondary" | "ghost" | "destructive";
type Size = "sm" | "md" | "lg";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  asLink?: boolean;
  loading?: boolean;
}

const variantClasses: Record<Variant, string> = {
  primary:
    "bg-accent text-accent-fg shadow-[0_10px_24px_-8px_rgba(246,126,14,0.55)] hover:bg-accent-hover hover:-translate-y-px active:scale-[0.98]",
  secondary:
    "bg-surface text-ink-1 border border-border-strong hover:bg-surface-2",
  ghost:
    "bg-transparent text-ink-1 hover:bg-surface-2",
  destructive:
    "bg-surface text-danger border border-[color:rgba(208,52,44,0.25)] hover:bg-danger-soft",
};

const sizeClasses: Record<Size, string> = {
  sm: "h-8 px-3 text-[13px]",
  md: "h-[38px] px-[18px] text-[14px]",
  lg: "h-[46px] px-6 text-[15px]",
};

export const Button = forwardRef(function Button(
  { variant = "primary", size = "md", className, children, loading, disabled, ...rest }: ButtonProps,
  ref: ForwardedRef<HTMLButtonElement>
) {
  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={cx(
        "inline-flex items-center gap-2 rounded-pill font-medium",
        "transition-all duration-[180ms] ease-out-dds",
        "disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:translate-y-0",
        variantClasses[variant],
        sizeClasses[size],
        className
      )}
      {...rest}
    >
      {loading && (
        <span className="h-3 w-3 rounded-pill border-2 border-current border-t-transparent animate-spin" />
      )}
      {children}
    </button>
  );
});
