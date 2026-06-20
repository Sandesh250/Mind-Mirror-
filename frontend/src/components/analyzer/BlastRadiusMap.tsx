import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { Chip } from "@/components/ui/Chip";
import { Target } from "lucide-react";
import type { BlastRadius } from "@/lib/types";
import { cx } from "@/lib/format";

const DATA_TONE: Record<string, string> = {
  Credentials: "bg-danger-soft text-[color:var(--dds-danger-ink)]",
  PII: "bg-accent-soft text-amber-700",
  "PCI-DSS": "bg-warning-soft text-[color:var(--dds-warning-ink)]",
  HIPAA: "bg-warning-soft text-[color:var(--dds-warning-ink)]",
  Behavioural: "bg-info-soft text-[color:var(--dds-info-ink)]",
  Operational: "bg-surface-3 text-ink-2",
  "Traffic metadata": "bg-surface-3 text-ink-2",
};

export function BlastRadiusMap({ blast }: { blast: BlastRadius }) {
  const pct = blast.user_impact_pct;
  const tone =
    pct >= 80 ? "danger" : pct >= 50 ? "warning" : pct >= 25 ? "amber" : "success";
  return (
    <Card>
      <CardHeader
        icon={<Target className="w-4 h-4" strokeWidth={1.75} />}
        title="Blast radius"
        subtitle="What breaks · for how many · for how long"
        right={<Chip tone={tone as any} dot>{pct}% sessions</Chip>}
      />
      <CardBody className="pt-1">
        <div className="mb-3 text-[13px] text-ink-2 text-pretty leading-[1.55]">{blast.narrative}</div>
        <div className="grid grid-cols-2 gap-2 mb-3">
          <Metric label="User impact" value={`${pct}%`} tone={tone as any} />
          <Metric label="Recovery" value={`${blast.recovery_minutes} min`} tone="neutral" />
        </div>
        <div className="text-[11px] uppercase tracking-wider text-ink-3 font-medium mt-4 mb-2">Affected services</div>
        <div className="flex flex-wrap gap-1.5">
          {blast.affected_services.map((s) => (
            <Chip key={s} tone="danger" outline>{s}</Chip>
          ))}
          {blast.downstream_services.map((s) => (
            <Chip key={s} tone="warning" outline>{s}</Chip>
          ))}
          {blast.affected_services.length === 0 && blast.downstream_services.length === 0 && (
            <span className="text-[12px] text-ink-4">No services identified.</span>
          )}
        </div>
        {blast.data_at_risk.length > 0 && (
          <>
            <div className="text-[11px] uppercase tracking-wider text-ink-3 font-medium mt-5 mb-2">
              Data categories
            </div>
            <ul className="flex flex-col gap-1.5 list-none p-0 m-0">
              {blast.data_at_risk.slice(0, 5).map((d, i) => (
                <li
                  key={i}
                  className="flex items-center gap-3 text-[12px] text-ink-2"
                >
                  <span className={cx("inline-flex items-center gap-1.5 px-2 py-0.5 rounded-pill text-[11px] font-medium", DATA_TONE[d.category] ?? "bg-surface-3 text-ink-2")}>
                    {d.category}
                  </span>
                  <span className="font-mono text-ink-3 text-[11px]">{d.service}</span>
                  <span className="ml-auto text-ink-1 tabular font-mono text-[11px]">
                    ~{d.estimated_records.toLocaleString()} records
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </CardBody>
    </Card>
  );
}

function Metric({ label, value, tone }: { label: string; value: string; tone: "danger" | "warning" | "amber" | "success" | "neutral" }) {
  const backgrounds: Record<string, string> = {
    danger: "bg-danger-soft",
    warning: "bg-warning-soft",
    amber: "bg-accent-soft",
    success: "bg-success-soft",
    neutral: "bg-surface-2",
  };
  return (
    <div className={cx("p-3 rounded-md", backgrounds[tone])}>
      <div className="text-[11px] uppercase tracking-wider text-ink-3 font-medium">{label}</div>
      <div className="text-[22px] font-display font-semibold text-ink-1 leading-tight tracking-tighter tabular">{value}</div>
    </div>
  );
}
