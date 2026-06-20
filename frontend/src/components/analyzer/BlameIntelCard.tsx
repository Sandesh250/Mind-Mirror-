import { History } from "lucide-react";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { Chip } from "@/components/ui/Chip";
import type { BlameIntel } from "@/lib/types";

export function BlameIntelCard({
  blame,
  roster,
}: {
  blame: BlameIntel;
  roster: Array<{ author: string; pattern: string; occurrences: number; weight: number }>;
}) {
  return (
    <Card>
      <CardHeader
        icon={<History className="w-4 h-4" strokeWidth={1.75} />}
        title="Historical blame"
        subtitle="Pattern memory across 30 days of pushes."
        right={
          <Chip tone={blame.occurrences > 0 ? "warning" : "neutral"} outline>
            {blame.occurrences} hits · weight +{blame.weight}
          </Chip>
        }
      />
      <CardBody className="pt-1">
        {blame.history.length > 0 && (
          <div className="mb-4">
            <div className="text-[11px] uppercase tracking-wider text-ink-3 font-medium mb-2">
              This author · recent
            </div>
            <ul className="flex flex-col gap-1.5 list-none p-0 m-0">
              {blame.history.slice(0, 4).map((h, i) => (
                <li key={i} className="flex items-center gap-2 text-[12px] text-ink-2">
                  <span className="font-mono text-ink-4 text-[11px]">
                    {new Date(h.timestamp).toLocaleDateString()}
                  </span>
                  <span className="truncate">{h.vuln_type}</span>
                  <span className="ml-auto font-mono text-[11px] text-ink-3">{h.action}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="text-[11px] uppercase tracking-wider text-ink-3 font-medium mb-2">Team roster</div>
        <ul className="flex flex-col gap-1.5 list-none p-0 m-0">
          {roster.slice(0, 6).map((r) => (
            <li
              key={r.author}
              className="flex items-center gap-3 rounded-md border border-border bg-surface-2 px-3 py-2"
            >
              <span className="w-6 h-6 rounded-pill grid place-items-center text-[10px] font-semibold text-ink-inv bg-gradient-to-br from-amber-400 to-amber-700 shrink-0">
                {r.author.slice(0, 1).toUpperCase()}
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-[13px] text-ink-1 font-medium truncate">{r.author}</div>
                <div className="text-[11px] text-ink-3 truncate">{r.pattern || "no recent pattern"}</div>
              </div>
              <Chip tone={r.weight >= 8 ? "danger" : r.weight >= 4 ? "warning" : "neutral"} outline>
                {r.occurrences}× · +{r.weight}
              </Chip>
            </li>
          ))}
        </ul>
      </CardBody>
    </Card>
  );
}
