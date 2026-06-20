import type { ReactNode } from "react";
import { Github, Sparkles } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/Button";

export function TabEmptyState({
  title,
  body,
  icon,
}: {
  title: string;
  body: string;
  icon?: ReactNode;
}) {
  const { user, githubEnabled, signIn, status } = useAuth();

  return (
    <div className="rounded-xl border border-dashed border-border bg-surface p-12 text-center">
      <div className="w-10 h-10 rounded-md bg-accent-soft text-amber-700 border border-amber-200 grid place-items-center mx-auto mb-3">
        {icon ?? <Sparkles className="w-5 h-5" strokeWidth={1.75} />}
      </div>
      <div className="font-display font-semibold text-[18px] text-ink-1 tracking-tight">
        {title}
      </div>
      <div className="text-[13px] text-ink-3 mt-1 max-w-[480px] mx-auto">{body}</div>
      {!user && githubEnabled && (
        <div className="mt-4 flex justify-center">
          <Button
            size="sm"
            onClick={signIn}
            loading={status === "awaiting_device" || status === "polling"}
          >
            <Github className="w-4 h-4" strokeWidth={1.75} />
            Sign in with GitHub
          </Button>
        </div>
      )}
    </div>
  );
}

export function TabBusy({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-2.5 text-[13px] text-ink-3 bg-surface border border-border rounded-lg px-4 py-3">
      <Sparkles className="w-4 h-4 text-amber-700 animate-pulse" strokeWidth={1.75} />
      {label}
    </div>
  );
}

export function TabHeader({
  kicker,
  title,
  subtitle,
  right,
}: {
  kicker?: string;
  title: string;
  subtitle?: string;
  right?: ReactNode;
}) {
  return (
    <div className="flex items-end justify-between gap-4 flex-wrap">
      <div>
        {kicker && (
          <div className="text-[12px] tracking-wider uppercase text-amber-600 font-medium mb-1.5">
            {kicker}
          </div>
        )}
        <h1 className="font-display text-[28px] md:text-[32px] font-semibold tracking-tighter leading-[1.1] text-ink-1 m-0 text-balance">
          {title}
        </h1>
        {subtitle && (
          <p className="text-[14px] text-ink-3 mt-1.5 max-w-[680px] text-pretty">{subtitle}</p>
        )}
      </div>
      {right && <div className="shrink-0">{right}</div>}
    </div>
  );
}
