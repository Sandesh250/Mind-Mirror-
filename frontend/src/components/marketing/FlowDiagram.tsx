import { SectionHead } from "@/components/ui/SectionHead";
import { motion } from "framer-motion";
import { fadeUp } from "@/lib/motion";

const STAGES = [
  { name: "Code push", sub: "GitHub · GitLab · webhook", tone: "neutral" as const },
  { name: "Risk analysis", sub: "regex · AST · dependency scan", tone: "amber" as const },
  { name: "Flow graph", sub: "5 toggleable layers", tone: "amber" as const },
  { name: "RL agent", sub: "rule matrix · 3 ms", tone: "amber" as const },
  { name: "LLM agent", sub: "contextual · 1.2 s", tone: "amber" as const },
  { name: "Arbiter debate", sub: "resolve on record", tone: "info" as const },
  { name: "Deployment window", sub: "tight vs comfortable", tone: "info" as const },
  { name: "Decision", sub: "BLOCK · ALERT · AUTO_FIX · PASS", tone: "danger" as const },
];

const TONES = {
  neutral: "bg-surface-2 border-border text-ink-2",
  amber: "bg-accent-soft border-amber-200 text-amber-700",
  info: "bg-info-soft border-[color:rgba(44,110,208,0.2)] text-[color:var(--dds-info-ink)]",
  danger: "bg-danger-soft border-[color:rgba(208,52,44,0.2)] text-[color:var(--dds-danger-ink)]",
};

export function FlowDiagram() {
  return (
    <section id="how-it-works" className="py-24 border-t border-border bg-surface-2/40">
      <div className="max-w-marketing mx-auto px-8">
        <SectionHead
          eyebrow="How it works"
          title="Eight stages. One second. Zero humans in the loop."
          lead="Every push passes through the same pipeline, and every decision carries its reasoning with it."
        />

        <motion.div
          initial="hidden"
          whileInView="visible"
          viewport={{ once: true, margin: "-80px" }}
          variants={{ hidden: {}, visible: { transition: { staggerChildren: 0.06 } } }}
          className="mt-14 relative"
        >
          <div className="grid md:grid-cols-4 gap-3">
            {STAGES.map((s, i) => (
              <motion.div
                key={s.name}
                variants={fadeUp}
                className={`relative p-5 rounded-lg border ${TONES[s.tone]} bg-surface`}
              >
                <div className="absolute top-3 right-3 font-mono text-[10px] text-ink-4 tabular">
                  0{i + 1}
                </div>
                <div className="text-[15px] font-semibold text-ink-1 tracking-tight">{s.name}</div>
                <div className="text-[12px] text-ink-3 mt-1">{s.sub}</div>
              </motion.div>
            ))}
          </div>
          <div className="mt-6 text-[12px] text-ink-4 text-center">
            Every stage emits a JSON checkpoint. The decision is auditable end to end.
          </div>
        </motion.div>
      </div>
    </section>
  );
}
