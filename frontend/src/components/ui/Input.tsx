import { forwardRef } from "react";
import type { ForwardedRef, InputHTMLAttributes, SelectHTMLAttributes, TextareaHTMLAttributes, ReactNode } from "react";
import { cx } from "@/lib/format";

const base =
  "w-full box-border bg-surface text-ink-1 rounded-md border border-border-strong transition-all duration-[160ms] ease-out-dds" +
  " placeholder:text-ink-4 focus:outline-none focus:border-accent focus:shadow-[0_0_0_3px_rgba(246,126,14,0.18)]";

export const TextInput = forwardRef(function TextInput(
  { className, ...rest }: InputHTMLAttributes<HTMLInputElement>,
  ref: ForwardedRef<HTMLInputElement>
) {
  return (
    <input
      ref={ref}
      className={cx(base, "h-10 px-3.5 text-[14px]", className)}
      {...rest}
    />
  );
});

export const SelectInput = forwardRef(function SelectInput(
  { className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>,
  ref: ForwardedRef<HTMLSelectElement>
) {
  return (
    <select
      ref={ref}
      className={cx(base, "h-10 px-3 text-[14px] appearance-none pr-10",
        "bg-[url('data:image/svg+xml;utf8,<svg xmlns=%22http://www.w3.org/2000/svg%22 width=%2216%22 height=%2216%22 viewBox=%220 0 24 24%22 fill=%22none%22 stroke=%22%2378715f%22 stroke-width=%221.5%22 stroke-linecap=%22round%22 stroke-linejoin=%22round%22><polyline points=%226 9 12 15 18 9%22/></svg>')] bg-no-repeat bg-[right_12px_center]",
        className
      )}
      {...rest}
    >
      {children}
    </select>
  );
});

export const Textarea = forwardRef(function Textarea(
  { className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>,
  ref: ForwardedRef<HTMLTextAreaElement>
) {
  return (
    <textarea
      ref={ref}
      className={cx(base, "px-3.5 py-3 text-[13px] leading-6 font-mono", className)}
      {...rest}
    />
  );
});

export function FieldLabel({ children, hint, required }: { children: ReactNode; hint?: ReactNode; required?: boolean }) {
  return (
    <label className="block mb-1.5 text-[12px] text-ink-3 font-medium">
      <span className="inline-flex items-center gap-1">
        {children}
        {required && <span className="text-accent">*</span>}
      </span>
      {hint && <span className="ml-2 text-ink-4 font-normal">{hint}</span>}
    </label>
  );
}
