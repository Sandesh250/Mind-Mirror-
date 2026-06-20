import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useState } from "react";
import { Check, Loader2 } from "lucide-react";
import { easing } from "@/lib/motion";

const STAGES = [
  "Scanning risk",
  "Building flow graph",
  "Mapping blast radius",
  "RL agent deciding",
  "LLM agent reasoning",
  "Arbiter resolving",
  "Choosing deployment window",
];

export function PipelineAnimation({ active }: { active: boolean }) {
  const [stage, setStage] = useState(0);

  useEffect(() => {
    if (!active) {
      setStage(STAGES.length);
      return;
    }
    setStage(0);
    const intervals = [280, 260, 300, 160, 360, 260, 240];
    let idx = 0;
    const timers: number[] = [];
    const tick = () => {
      idx += 1;
      setStage(idx);
      if (idx < STAGES.length) {
        timers.push(window.setTimeout(tick, intervals[idx] ?? 260));
      }
    };
    timers.push(window.setTimeout(tick, intervals[0]));
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [active]);

  return (
    <AnimatePresence>
      {active && (
        <motion.div
          initial={{ opacity: 0, y: -6 }}
          animate={{ opacity: 1, y: 0, transition: { duration: 0.22, ease: easing.easeOut } }}
          exit={{ opacity: 0, y: -6, transition: { duration: 0.18 } }}
          className="grid grid-cols-7 gap-1.5 rounded-lg border border-border bg-surface p-3 shadow-sm"
        >
          {STAGES.map((name, i) => {
            const done = i < stage;
            const doing = i === stage;
            return (
              <div key={name} className="flex flex-col gap-1.5 min-w-0">
                <div
                  className={`h-1.5 rounded-pill overflow-hidden ${done ? "bg-accent" : "bg-surface-3"}`}
                >
                  {doing && (
                    <motion.div
                      className="h-full bg-accent"
                      initial={{ width: 0 }}
                      animate={{ width: "100%" }}
                      transition={{ duration: 0.9, ease: easing.easeOut }}
                    />
                  )}
                </div>
                <div className="flex items-center gap-1.5 text-[11px]">
                  {done ? (
                    <Check className="w-3 h-3 text-amber-700" strokeWidth={2.25} />
                  ) : doing ? (
                    <Loader2 className="w-3 h-3 text-amber-700 animate-spin" strokeWidth={2} />
                  ) : (
                    <div className="w-3 h-3 rounded-pill bg-surface-3" />
                  )}
                  <span className={`truncate ${done || doing ? "text-ink-1" : "text-ink-3"}`}>{name}</span>
                </div>
              </div>
            );
          })}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
