import { motion } from "framer-motion";
import { Sparkles } from "lucide-react";
import type { Scenario } from "@/lib/types";
import { Chip } from "@/components/ui/Chip";
import { cx, severityTone } from "@/lib/format";
import { fadeUp, stagger } from "@/lib/motion";

export function ScenarioLauncher({
  scenarios,
  activeId,
  onRun,
  busy,
}: {
  scenarios: Scenario[];
  activeId?: string | null;
  onRun: (s: Scenario) => void;
  busy?: boolean;
}) {
  return (
    <motion.div
      initial="hidden"
      animate="visible"
      variants={stagger(0.05)}
      className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-3"
    >
      {scenarios.map((s) => {
        const tone = severityTone[s.severity];
        const active = activeId === s.id;
        return (
          <motion.button
            key={s.id}
            variants={fadeUp}
            type="button"
            disabled={busy}
            onClick={() => onRun(s)}
            className={cx(
              "group relative text-left p-5 bg-surface border rounded-lg transition-all duration-base ease-out-dds",
              "hover:shadow-lg hover:-translate-y-0.5 hover:border-border-strong",
              active ? "border-accent shadow-glow" : "border-border shadow-sm",
              busy && "opacity-60 cursor-wait"
            )}
          >
            <div className="flex items-center justify-between mb-3">
              <span className="text-[11px] tracking-wider uppercase font-medium text-ink-3">
                Scenario {s.order}
              </span>
              <Chip tone={tone} dot>
                {s.severity}
              </Chip>
            </div>
            <h3 className="text-[15px] font-semibold text-ink-1 leading-snug tracking-[-0.01em] m-0">
              {s.title}
            </h3>
            <p className="mt-2 text-[13px] text-ink-3 leading-[1.55] m-0 line-clamp-3">{s.summary}</p>
            <div className="mt-4 flex items-center justify-between text-[11px] font-mono text-ink-4">
              <span>{s.author} · {s.branch}</span>
              <span className="inline-flex items-center gap-1 text-amber-700 opacity-0 group-hover:opacity-100 transition-opacity duration-base">
                Run <Sparkles className="w-3 h-3" strokeWidth={1.75} />
              </span>
            </div>
          </motion.button>
        );
      })}
    </motion.div>
  );
}
