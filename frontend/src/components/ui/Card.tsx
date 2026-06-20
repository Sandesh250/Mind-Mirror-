import type { HTMLAttributes, ReactNode } from "react";
import { cx } from "@/lib/format";

export function Card({
  className,
  interactive,
  children,
  ...rest
}: HTMLAttributes<HTMLDivElement> & { interactive?: boolean }) {
  return (
    <div
      className={cx(
        "bg-surface border border-border rounded-lg shadow-sm",
        "transition-[box-shadow,border-color,transform] duration-base ease-out-dds",
        interactive && "hover:shadow-lg hover:border-border-strong hover:-translate-y-0.5",
        className
      )}
      {...rest}
    >
      {children}
    </div>
  );
}

export function CardHeader({
  title,
  subtitle,
  icon,
  right,
  className,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  icon?: ReactNode;
  right?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cx(
        "flex items-start gap-3 px-5 pt-5 pb-3",
        className
      )}
    >
      {icon && (
        <div className="shrink-0 w-8 h-8 rounded-md bg-accent-soft border border-amber-200 grid place-items-center text-amber-700">
          {icon}
        </div>
      )}
      <div className="min-w-0 flex-1">
        <div className="text-[15px] font-semibold text-ink-1 leading-snug">{title}</div>
        {subtitle && <div className="mt-0.5 text-[13px] text-ink-3">{subtitle}</div>}
      </div>
      {right && <div className="shrink-0">{right}</div>}
    </div>
  );
}

export function CardBody({ className, children }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cx("px-5 pb-5", className)}>{children}</div>;
}

export function CardDivider() {
  return <div className="h-px bg-border mx-5 my-3" />;
}
