import { motion } from "framer-motion";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { Chip } from "@/components/ui/Chip";
import { Scale, CheckCircle } from "lucide-react";
import type { DebateResult } from "@/lib/types";
import { cx } from "@/lib/format";
import { fadeUp, stagger } from "@/lib/motion";

const TONE: Record<string, string> = {
  RL: "border-[color:rgba(15,157,88,0.3)] bg-success-soft",
  LLM: "border-[color:rgba(44,110,208,0.25)] bg-info-soft",
  ARBITER: "border-amber-300 bg-accent-soft",
};

const TEXT: Record<string, string> = {
  RL: "text-[color:var(--dds-success-ink)]",
  LLM: "text-[color:var(--dds-info-ink)]",
  ARBITER: "text-amber-700",
};

export function DebatePanel({ debate }: { debate: DebateResult }) {
  return (
    <Card>
      <CardHeader
        icon={<Scale className="w-4 h-4" strokeWidth={1.75} />}
        title={debate.conflict ? "Agent debate" : "Agent consensus"}
        subtitle={
          debate.conflict
            ? "RL and LLM disagreed. Arbiter decided on record."
            : "Both agents converged. No debate required."
        }
        right={
          <Chip tone={debate.conflict ? "warning" : "success"} dot>
            {debate.conflict ? "conflict" : "consensus"}
          </Chip>
        }
      />
      <CardBody className="pt-1">
        <motion.ol
          initial="hidden"
          animate="visible"
          variants={stagger(0.12)}
          className="flex flex-col gap-2.5 list-none p-0 m-0"
        >
          {debate.transcript.map((turn, i) => (
            <motion.li
              key={i}
              variants={fadeUp}
              className={cx("rounded-md border p-4", TONE[turn.agent])}
            >
              <div className="flex items-center gap-2 mb-1.5">
                <span className={cx("text-[11px] tracking-wider uppercase font-semibold", TEXT[turn.agent])}>
                  {turn.agent}
                </span>
                <span className="ml-auto font-mono text-[11px] text-ink-3 tabular">
                  {Math.round(turn.confidence * 100)}%
                </span>
              </div>
              <div className="text-[13px] leading-[1.6] text-ink-1 text-pretty">{turn.argument}</div>
            </motion.li>
          ))}
        </motion.ol>
        <div className="mt-3 flex items-center gap-2 text-[12px] text-ink-3">
          <CheckCircle className="w-3.5 h-3.5 text-amber-700" strokeWidth={1.75} />
          Winner: <span className="text-ink-1 font-medium">{debate.winner}</span> ·
          <span className="font-mono">{debate.final_action}</span>
        </div>
      </CardBody>
    </Card>
  );
}
