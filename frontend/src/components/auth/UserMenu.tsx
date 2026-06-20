import { useEffect, useRef, useState } from "react";
import { ChevronDown, ExternalLink, LogOut } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { cx } from "@/lib/format";

/** Compact avatar-and-login pill with a dropdown. Safe to render anywhere. */
export function UserMenu({ variant = "nav" }: { variant?: "nav" | "sidebar" }) {
  const { user, signOut } = useAuth();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onClick);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onClick);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!user) return null;

  const trigger =
    variant === "nav"
      ? "flex items-center gap-2 px-2 py-1 rounded-pill hover:bg-surface-2 transition-colors"
      : "flex items-center gap-2.5 p-2.5 w-full text-left rounded-xl border border-border hover:bg-surface-2 transition-colors";

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={trigger}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <img
          src={user.avatar_url}
          alt={user.login}
          className="w-7 h-7 rounded-pill bg-surface-2 object-cover"
        />
        <div className="min-w-0 flex-1 text-left">
          <div className="text-[13px] font-medium text-ink-1 truncate leading-tight">
            {user.name || user.login}
          </div>
          <div className="text-[11px] text-ink-3 truncate leading-tight">
            @{user.login}
          </div>
        </div>
        <ChevronDown
          className={cx(
            "w-3.5 h-3.5 text-ink-3 transition-transform",
            open && "rotate-180"
          )}
          strokeWidth={1.75}
        />
      </button>

      {open && (
        <div
          role="menu"
          className={cx(
            "absolute z-40 min-w-[220px] rounded-xl bg-surface border border-border shadow-xl p-1.5",
            variant === "nav"
              ? "right-0 top-full mt-2"
              : "left-0 bottom-full mb-2"
          )}
        >
          <a
            role="menuitem"
            href={user.html_url}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-2 px-2.5 py-2 rounded-md text-[13px] text-ink-2 hover:bg-surface-2 hover:text-ink-1"
            onClick={() => setOpen(false)}
          >
            <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.75} />
            GitHub profile
          </a>
          <button
            role="menuitem"
            type="button"
            onClick={() => {
              setOpen(false);
              signOut();
            }}
            className="flex items-center gap-2 px-2.5 py-2 rounded-md text-[13px] text-ink-2 hover:bg-danger-soft hover:text-[color:var(--dds-danger-ink)] w-full text-left"
          >
            <LogOut className="w-3.5 h-3.5" strokeWidth={1.75} />
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}
