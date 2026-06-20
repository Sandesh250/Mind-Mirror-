import { motion } from "framer-motion";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { Chip } from "@/components/ui/Chip";
import { LineChart, TrendingDown, TrendingUp } from "lucide-react";
import type { DebtState } from "@/lib/types";
import { Button } from "@/components/ui/Button";

export function DebtTracker({ debt, onReset }: { debt: DebtState; onReset?: () => void }) {
  const pct = Math.min(100, debt.score);
  const threshold = debt.threshold;
  const tone =
    debt.score >= threshold ? "danger" : debt.score >= 50 ? "warning" : debt.score >= 30 ? "amber" : "success";

  const DeltaIcon = debt.delta >= 0 ? TrendingUp : TrendingDown;
  const deltaTone = debt.delta > 0 ? "danger" : debt.delta < 0 ? "success" : "neutral";

  return (
    <Card>
      <CardHeader
        icon={<LineChart className="w-4 h-4" strokeWidth={1.75} />}
        title="Risk debt"
        subtitle={debt.requires_human ? "Over threshold — human sign-off required on next push." : "Unresolved risk accumulated across pushes."}
        right={
          <Chip tone={deltaTone as any} dot>
            {debt.delta > 0 ? "+" : ""}{debt.delta}
          </Chip>
        }
      />
      <CardBody className="pt-1">
        <div className="flex items-end gap-3 mb-2">
          <div className="font-display font-semibold text-[44px] tracking-tighter text-ink-1 leading-none tabular">
            {debt.score}
          </div>
          <div className="pb-1 text-[13px] text-ink-3">/ 100</div>
          <div className="ml-auto inline-flex items-center gap-1.5 text-[11px] text-ink-3">
            <DeltaIcon className="w-3 h-3" strokeWidth={1.75} />
            delta this push
          </div>
        </div>
        <div className="relative h-2.5 rounded-pill bg-surface-3 overflow-hidden">
          <motion.div
            className={`h-full rounded-pill ${
              tone === "danger" ? "bg-danger" : tone === "warning" ? "bg-warning" : tone === "amber" ? "bg-accent" : "bg-success"
            }`}
            initial={{ width: 0 }}
            animate={{ width: `${pct}%` }}
            transition={{ duration: 0.7, ease: [0.2, 0.8, 0.2, 1] }}
          />
          <div
            className="absolute top-0 bottom-0 w-px bg-ink-1/30"
            style={{ left: `${threshold}%` }}
            title={`Threshold ${threshold}`}
          />
        </div>
        <div className="flex items-center justify-between mt-1.5 text-[11px] text-ink-4 tabular">
          <span>0</span>
          <span>threshold {threshold}</span>
          <span>100</span>
        </div>

        {debt.rolling_30d.length > 0 && (
          <div className="mt-4">
            <div className="text-[11px] uppercase tracking-wider text-ink-3 font-medium mb-1.5">Last 30 decisions</div>
            <div className="flex items-end gap-0.5 h-8">
              {debt.rolling_30d.map((v, i) => (
                <div
                  key={i}
                  className="flex-1 bg-surface-3 rounded-sm"
                  style={{ height: `${Math.max(6, Math.min(100, v))}%`, background: v >= threshold ? "var(--dds-danger)" : "var(--dds-amber-300)" }}
                />
              ))}
            </div>
          </div>
        )}

        {onReset && (
          <div className="mt-4 flex justify-end">
            <Button size="sm" variant="ghost" onClick={onReset}>
              Reset demo counter
            </Button>
          </div>
        )}
      </CardBody>
    </Card>
  );
}
