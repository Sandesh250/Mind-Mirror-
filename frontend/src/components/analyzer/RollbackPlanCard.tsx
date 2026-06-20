import { useState } from "react";
import { Check, Copy, Undo2 } from "lucide-react";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { Chip } from "@/components/ui/Chip";
import type { RollbackPlan } from "@/lib/types";
import { useToast } from "@/components/ui/Toast";

export function RollbackPlanCard({ plan }: { plan: RollbackPlan }) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);

  const copyCmd = async () => {
    try {
      await navigator.clipboard.writeText(plan.git_command);
      setCopied(true);
      toast.push("Revert command copied.");
      setTimeout(() => setCopied(false), 1600);
    } catch {
      toast.push("Couldn't copy — clipboard unavailable.");
    }
  };

  return (
    <Card>
      <CardHeader
        icon={<Undo2 className="w-4 h-4" strokeWidth={1.75} />}
        title="Pre-armed rollback"
        subtitle={`Recovery ETA ${plan.recovery_minutes} min · ${plan.affected_services.length} service${plan.affected_services.length === 1 ? "" : "s"}`}
        right={<Chip tone="success" outline>ready</Chip>}
      />
      <CardBody className="pt-1">
        <div className="flex items-center justify-between gap-2 mb-2">
          <div className="text-[11px] uppercase tracking-wider text-ink-3 font-medium">
            Revert command
          </div>
          <button
            type="button"
            onClick={copyCmd}
            className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-[11px] text-ink-3 hover:text-ink-1 hover:bg-surface-2 transition-colors"
            aria-label="Copy revert command"
          >
            {copied ? (
              <>
                <Check className="w-3 h-3 text-success" strokeWidth={1.75} />
                Copied
              </>
            ) : (
              <>
                <Copy className="w-3 h-3" strokeWidth={1.75} />
                Copy
              </>
            )}
          </button>
        </div>
        <pre className="text-[12px] font-mono text-ink-1 bg-surface-2 border border-border rounded-md p-3 overflow-x-auto scroll-tame whitespace-pre-wrap">
          {plan.git_command}
        </pre>

        <div className="text-[11px] uppercase tracking-wider text-ink-3 font-medium mt-4 mb-2">
          Recovery steps
        </div>
        {plan.steps.length === 0 ? (
          <div className="text-[13px] text-ink-3">No service-specific steps required.</div>
        ) : (
          <ul className="flex flex-col gap-1.5 list-none p-0 m-0">
            {plan.steps.map((s, i) => (
              <li key={i} className="flex gap-2.5 text-[13px] text-ink-2">
                <span className="shrink-0 w-5 h-5 rounded-pill grid place-items-center bg-surface-2 border border-border text-[11px] font-medium text-ink-3 tabular mt-0.5">
                  {i + 1}
                </span>
                <span className="flex-1 leading-[1.55]">{s}</span>
              </li>
            ))}
          </ul>
        )}

        <div className="text-[11px] uppercase tracking-wider text-ink-3 font-medium mt-4 mb-2">
          Health checks
        </div>
        {plan.health_checks.length === 0 ? (
          <div className="text-[13px] text-ink-3">No health checks configured.</div>
        ) : (
          <ul className="flex flex-col gap-1.5 list-none p-0 m-0 text-[12px] text-ink-2 font-mono">
            {plan.health_checks.map((h, i) => (
              <li key={i}>› {h}</li>
            ))}
          </ul>
        )}

        {plan.affected_services.length > 0 && (
          <>
            <div className="text-[11px] uppercase tracking-wider text-ink-3 font-medium mt-4 mb-2">
              Affected services
            </div>
            <div className="flex flex-wrap gap-1.5">
              {plan.affected_services.map((s) => (
                <Chip key={s} tone="warning" outline>
                  {s}
                </Chip>
              ))}
            </div>
          </>
        )}

        {plan.notify_channels.length > 0 && (
          <>
            <div className="text-[11px] uppercase tracking-wider text-ink-3 font-medium mt-4 mb-2">
              Notify on trigger
            </div>
            <div className="flex flex-wrap gap-1.5">
              {plan.notify_channels.map((c) => (
                <Chip key={c} tone="neutral" outline>
                  {c}
                </Chip>
              ))}
            </div>
          </>
        )}
      </CardBody>
    </Card>
  );
}
