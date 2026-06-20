import { Activity } from "lucide-react";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { Chip } from "@/components/ui/Chip";
import type { HistoryEntry } from "@/lib/types";
import { actionCopy, formatRelativeTime, type Tone } from "@/lib/format";

export function ActionLog({ entries }: { entries: HistoryEntry[] }) {
  return (
    <Card>
      <CardHeader
        icon={<Activity className="w-4 h-4" strokeWidth={1.75} />}
        title="Decision log"
        subtitle="Recent pushes analysed in this session."
      />
      <CardBody className="pt-1">
        {entries.length === 0 ? (
          <div className="text-[13px] text-ink-4 py-4 text-center">No decisions yet. Run a scenario.</div>
        ) : (
          <ul className="flex flex-col gap-1.5 list-none p-0 m-0">
            {entries.slice(0, 6).map((e, i) => {
              const copy = actionCopy[e.action];
              return (
                <li
                  key={i}
                  className="flex items-center gap-3 rounded-md border border-border bg-surface-2 px-3 py-2"
                >
                  <Chip tone={(copy?.tone as Tone) ?? "neutral"} dot>
                    {e.action}
                  </Chip>
                  <div className="min-w-0 flex-1">
                    <div className="text-[12px] text-ink-2 truncate">
                      <span className="font-mono text-[11px] text-ink-3">{e.author}</span>
                      <span className="mx-1.5 text-ink-4">·</span>
                      <span className="font-mono text-[11px] text-ink-3">{e.branch}</span>
                    </div>
                    <div className="text-[11px] text-ink-4 truncate">{e.summary}</div>
                  </div>
                  <span className="text-[11px] text-ink-4 tabular font-mono whitespace-nowrap">
                    {formatRelativeTime(e.timestamp)}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}
