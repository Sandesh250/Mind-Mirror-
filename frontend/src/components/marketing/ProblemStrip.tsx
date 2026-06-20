import { AlertCircle, Clock, type LucideIcon } from "lucide-react";

export function ProblemStrip() {
  return (
    <section className="py-20 border-y border-border bg-surface-2">
      <div className="max-w-marketing mx-auto px-8">
        <div className="grid md:grid-cols-3 gap-x-10 gap-y-8">
          <div>
            <div className="text-[11px] tracking-wider uppercase text-amber-600 font-medium mb-2">The gap</div>
            <div className="text-[22px] font-semibold tracking-tight text-ink-1 leading-tight">
              Every scanner raises a flag.
              <br />
              <span className="text-ink-3">Nobody decides.</span>
            </div>
          </div>
          <Stat icon={AlertCircle} kpi="1,000+" label="pushes a day at a mid-sized company" />
          <Stat icon={Clock} kpi="3 hrs" label="average time from flag to decision" />
        </div>
        <div className="mt-14 grid md:grid-cols-4 gap-3">
          <Bar tool="Snyk" role="Detects" gap="Waits for human" />
          <Bar tool="GitHub Advanced Security" role="Scans" gap="Waits for human" />
          <Bar tool="SonarQube" role="Analyses" gap="Waits for human" />
          <Bar tool="MindMirror" role="Decides" gap="— human only for edges" highlight />
        </div>
      </div>
    </section>
  );
}

function Stat({
  icon: Icon,
  kpi,
  label,
}: {
  icon: LucideIcon;
  kpi: string;
  label: string;
}) {
  return (
    <div className="flex items-start gap-3">
      <div className="w-10 h-10 rounded-md bg-surface border border-border grid place-items-center text-ink-3">
        <Icon className="w-5 h-5" strokeWidth={1.5} />
      </div>
      <div>
        <div className="text-[32px] font-display font-semibold tracking-tight text-ink-1 leading-none tabular">{kpi}</div>
        <div className="text-[13px] text-ink-3 mt-1.5">{label}</div>
      </div>
    </div>
  );
}

function Bar({ tool, role, gap, highlight }: { tool: string; role: string; gap: string; highlight?: boolean }) {
  return (
    <div
      className={`p-4 rounded-lg border ${
        highlight ? "bg-surface border-amber-300 shadow-glow" : "bg-surface border-border"
      }`}
    >
      <div className="text-[13px] font-medium text-ink-1">{tool}</div>
      <div className="mt-1 text-[12px] text-ink-3">{role}</div>
      <div className={`mt-3 text-[12px] ${highlight ? "text-amber-700 font-medium" : "text-ink-4"}`}>{gap}</div>
    </div>
  );
}
