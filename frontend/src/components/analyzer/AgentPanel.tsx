import { motion } from "framer-motion";
import { Brain, Gauge, Zap } from "lucide-react";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { Chip } from "@/components/ui/Chip";
import type { AgentDecision, Action } from "@/lib/types";
import { actionCopy, cx, toneClasses, type Tone } from "@/lib/format";
import { fadeUp, stagger } from "@/lib/motion";

export function AgentPanel({ rl, llm, provider }: { rl: AgentDecision; llm: AgentDecision; provider: string }) {
  return (
    <motion.div
      initial="hidden"
      animate="visible"
      variants={stagger(0.08)}
      className="grid grid-cols-1 md:grid-cols-2 gap-4"
    >
      <motion.div variants={fadeUp}>
        <AgentCard
          title="RL agent"
          subtitle="Q-learning · rule-matrix prior"
          icon={<Zap className="w-4 h-4" strokeWidth={1.75} />}
          decision={rl}
          flavour="rl"
        />
      </motion.div>
      <motion.div variants={fadeUp}>
        <AgentCard
          title="LLM agent"
          subtitle={provider.startsWith("anthropic/") ? `Claude · ${provider.slice("anthropic/".length)}` : "simulation · scenario-aware"}
          icon={<Brain className="w-4 h-4" strokeWidth={1.75} />}
          decision={llm}
          flavour="llm"
        />
      </motion.div>
    </motion.div>
  );
}

function AgentCard({
  title,
  subtitle,
  icon,
  decision,
  flavour,
}: {
  title: string;
  subtitle: string;
  icon: React.ReactNode;
  decision: AgentDecision;
  flavour: "rl" | "llm";
}) {
  const copy = actionCopy[decision.action as Action];
  const tone = copy?.tone ?? "neutral";
  const t = toneClasses[tone as Tone];
  return (
    <Card>
      <CardHeader
        icon={icon}
        title={title}
        subtitle={subtitle}
        right={<Chip tone="neutral" outline>{decision.time_ms} ms</Chip>}
      />
      <CardBody className="pt-1">
        <div
          className={cx(
            "rounded-md border p-4 flex items-center gap-3",
            t.bg,
            t.border
          )}
        >
          <div className={cx("w-9 h-9 rounded-md grid place-items-center shrink-0 bg-surface")}>
            <span className={cx("w-2 h-2 rounded-pill", t.dot)} />
          </div>
          <div className="min-w-0">
            <div className={cx("text-[15px] font-semibold", t.ink)}>{copy?.label ?? decision.action}</div>
            <div className="text-[12px] text-ink-3 font-mono truncate">{decision.action}</div>
          </div>
        </div>
        <p className="mt-3 text-[13px] leading-[1.6] text-ink-2 text-pretty">{decision.reasoning}</p>
        <div className="mt-3 flex items-center gap-2 text-[12px] text-ink-3">
          <Gauge className="w-3.5 h-3.5" strokeWidth={1.75} />
          <span>confidence</span>
          <div className="flex-1 h-1 rounded-pill bg-surface-3 overflow-hidden">
            <div
              className={`h-full ${flavour === "rl" ? "bg-accent" : "bg-info"}`}
              style={{ width: `${Math.round(decision.confidence * 100)}%` }}
            />
          </div>
          <span className="font-mono text-ink-2 tabular">{Math.round(decision.confidence * 100)}%</span>
        </div>
      </CardBody>
    </Card>
  );
}
