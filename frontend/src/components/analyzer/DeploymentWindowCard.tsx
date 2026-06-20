import { Calendar, Clock, Rocket, Wrench } from "lucide-react";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { Chip } from "@/components/ui/Chip";
import type { DeploymentWindow } from "@/lib/types";
import { formatDuration } from "@/lib/format";

export function DeploymentWindowCard({ window }: { window: DeploymentWindow }) {
  const tight = window.mode === "tight";
  const windowDate = window.window_start ? new Date(window.window_start) : null;
  return (
    <Card>
      <CardHeader
        icon={tight ? <Clock className="w-4 h-4" strokeWidth={1.75} /> : <Calendar className="w-4 h-4" strokeWidth={1.75} />}
        title={tight ? "Tight deadline mode" : "Comfortable window"}
        subtitle={window.reasoning}
        right={
          <Chip tone={tight ? "warning" : "info"} dot>
            {formatDuration(Math.round(window.hours_available * 60))}
          </Chip>
        }
      />
      <CardBody className="pt-1">
        {windowDate && !tight && (
          <div className="mb-4 flex items-center gap-3 rounded-md bg-info-soft border border-[color:rgba(44,110,208,0.25)] p-3">
            <div className="w-9 h-9 rounded-md bg-surface grid place-items-center text-[color:var(--dds-info-ink)]">
              <Rocket className="w-4 h-4" strokeWidth={1.75} />
            </div>
            <div>
              <div className="text-[12px] uppercase tracking-wider font-medium text-[color:var(--dds-info-ink)]">
                Scheduled deploy
              </div>
              <div className="font-display font-semibold text-[18px] tracking-tight text-ink-1 tabular">
                {windowDate.toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" })}
              </div>
            </div>
          </div>
        )}

        {window.canary_plan.length > 0 && (
          <>
            <div className="text-[11px] uppercase tracking-wider text-ink-3 font-medium mb-2">
              Canary plan
            </div>
            <ol className="flex flex-col gap-1.5 list-none p-0 m-0">
              {window.canary_plan.map((p, i) => (
                <li
                  key={i}
                  className="flex items-center gap-3 rounded-md bg-surface-2 border border-border px-3 py-2"
                >
                  <div className="w-6 h-6 rounded-pill grid place-items-center bg-surface text-[12px] font-semibold text-ink-1 border border-border tabular">
                    {i + 1}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-medium text-ink-1">{p.name}</div>
                    <div className="text-[11px] text-ink-3 font-mono truncate">
                      {p.traffic_pct}% · {p.duration_min} min · {p.health_checks.slice(0, 2).join(" · ")}
                      {p.health_checks.length > 2 ? " · …" : ""}
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          </>
        )}

        {window.fix_preview && window.fix_complexity !== "none" && (
          <div className="mt-4">
            <div className="text-[11px] uppercase tracking-wider text-ink-3 font-medium mb-2 flex items-center gap-1.5">
              <Wrench className="w-3 h-3" strokeWidth={1.75} /> Auto-fix preview
              <Chip tone="amber" outline className="ml-auto">{window.fix_complexity}</Chip>
            </div>
            <pre className="text-[12px] font-mono text-ink-1 bg-surface-2 border border-border rounded-md p-3 overflow-x-auto scroll-tame whitespace-pre-wrap">{window.fix_preview}</pre>
          </div>
        )}

        {tight && window.canary_plan.length === 0 && !window.fix_preview && (
          <div className="text-[13px] text-ink-3">
            Tight mode — no canary plan or preview required for this decision.
          </div>
        )}
      </CardBody>
    </Card>
  );
}
