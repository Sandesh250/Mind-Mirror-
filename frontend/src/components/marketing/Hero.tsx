import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import { ArrowRight, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { easing, fadeUp } from "@/lib/motion";

export function Hero() {
  return (
    <section className="relative pt-24 pb-32 text-center overflow-hidden">
      {/* amber radial glow */}
      <div
        aria-hidden
        className="absolute left-1/2 -translate-x-1/2 -top-28 w-[900px] h-[520px] pointer-events-none"
        style={{ background: "radial-gradient(ellipse at center, rgba(246,126,14,0.14), transparent 70%)" }}
      />
      {/* subtle dotted texture */}
      <div aria-hidden className="absolute inset-0 texture-grid opacity-[0.35] pointer-events-none" />

      <motion.div
        initial="hidden"
        animate="visible"
        variants={{ hidden: {}, visible: { transition: { staggerChildren: 0.08, delayChildren: 0.05 } } }}
        className="relative z-10 max-w-marketing mx-auto px-8"
      >
        <motion.div
          variants={fadeUp}
          className="inline-flex items-center gap-2 pr-3 pl-1 py-1 bg-surface border border-border rounded-pill text-[12px] text-ink-2 mb-7 shadow-sm"
        >
          <span className="bg-accent-soft text-amber-700 font-medium px-2 py-0.5 rounded-pill text-[11px] tracking-wide">
            Athernex 2025
          </span>
          Detection → decision, without the human in the loop.
        </motion.div>

        <motion.h1
          variants={fadeUp}
          className="font-display text-[clamp(48px,7vw,84px)] leading-[0.98] tracking-[-0.045em] font-medium text-ink-1 m-0 text-balance"
        >
          Detect is solved.
          <br />
          Ship the <span className="font-serif italic font-normal text-amber-600">decision</span>.
        </motion.h1>

        <motion.p
          variants={fadeUp}
          className="mx-auto mt-5 max-w-[580px] text-[19px] leading-[1.55] text-ink-2 text-pretty"
        >
          Every security scanner raises a flag and waits for a human. MindMirror
          reads the push, decides what the pipeline should do, and shows you
          exactly why — in real time.
        </motion.p>

        <motion.div variants={fadeUp} className="mt-9 flex items-center justify-center">
          <Link to="/app">
            <Button size="lg">
              Open the analyzer
              <ArrowRight className="w-4 h-4" strokeWidth={1.75} />
            </Button>
          </Link>
        </motion.div>

        <motion.div
          variants={fadeUp}
          transition={{ delay: 0.4, duration: 0.9, ease: easing.easeOut }}
          className="mt-16"
        >
          <HeroPreview />
        </motion.div>
      </motion.div>
    </section>
  );
}

function HeroPreview() {
  return (
    <div className="relative mx-auto max-w-[960px]">
      <div className="absolute inset-0 -bottom-8 bg-[radial-gradient(ellipse_at_bottom,rgba(246,126,14,0.2),transparent_60%)] pointer-events-none" />
      <div className="relative bg-surface border border-border rounded-xl shadow-xl p-[10px]">
        <div className="flex items-center gap-2 px-3.5 py-2.5 border-b border-border">
          <div className="w-2.5 h-2.5 rounded-pill bg-[#ffb8a8]"></div>
          <div className="w-2.5 h-2.5 rounded-pill bg-[#ffd8a0]"></div>
          <div className="w-2.5 h-2.5 rounded-pill bg-[#a8e3c4]"></div>
          <div className="ml-4 text-[12px] text-ink-3 font-mono">mindmirror.app · push 18e4a2f</div>
          <div className="ml-auto inline-flex items-center gap-1.5 text-[11px] text-amber-700 bg-accent-soft px-2 py-0.5 rounded-pill">
            <Sparkles className="w-3 h-3" strokeWidth={1.75} />
            Decided in 1.21s
          </div>
        </div>
        <div className="bg-surface-2 rounded-lg p-5 grid grid-cols-[1fr_auto] gap-5 items-center">
          <div className="flex flex-col gap-3">
            <div className="inline-flex items-center gap-2 text-[12px] uppercase tracking-wider text-ink-3">
              <span className="w-1.5 h-1.5 rounded-pill bg-danger" /> Final decision
            </div>
            <div className="text-[36px] font-display font-semibold tracking-tight text-ink-1 leading-none">
              Block build
            </div>
            <div className="text-[14px] text-ink-2 max-w-[520px]">
              AWS credentials on <code className="font-mono text-[13px] text-amber-700">main</code> at 23:47.
              Both agents agree instantly. Secrets exposed → rotate and block before merge.
            </div>
            <div className="flex flex-wrap gap-1.5 pt-1">
              <MiniPill tone="danger">1 critical</MiniPill>
              <MiniPill tone="amber">100% blast</MiniPill>
              <MiniPill tone="info">45-min recovery</MiniPill>
              <MiniPill tone="neutral">Rollback armed</MiniPill>
            </div>
          </div>
          <div className="flex flex-col gap-2 min-w-[160px]">
            <AgentDot label="RL agent" action="BLOCK" time="3 ms" tone="danger" />
            <AgentDot label="LLM agent" action="BLOCK" time="1.18 s" tone="danger" />
            <AgentDot label="Arbiter" action="CONSENSUS" time="—" tone="success" />
          </div>
        </div>
      </div>
    </div>
  );
}

function MiniPill({ children, tone }: { children: React.ReactNode; tone: "danger" | "amber" | "info" | "neutral" }) {
  const classes: Record<string, string> = {
    danger: "bg-danger-soft text-[color:var(--dds-danger-ink)]",
    amber: "bg-accent-soft text-amber-700",
    info: "bg-info-soft text-[color:var(--dds-info-ink)]",
    neutral: "bg-surface-3 text-ink-2",
  };
  return (
    <span className={`px-2.5 py-1 rounded-pill text-[11px] font-medium ${classes[tone]}`}>
      {children}
    </span>
  );
}

function AgentDot({
  label,
  action,
  time,
  tone,
}: {
  label: string;
  action: string;
  time: string;
  tone: "danger" | "amber" | "info" | "success";
}) {
  const dot: Record<string, string> = {
    danger: "bg-danger",
    amber: "bg-accent",
    info: "bg-info",
    success: "bg-success",
  };
  return (
    <div className="flex items-center gap-2 text-[12px] bg-surface border border-border rounded-md px-3 py-2">
      <span className={`w-1.5 h-1.5 rounded-pill ${dot[tone]}`} />
      <span className="text-ink-2">{label}</span>
      <span className="ml-auto font-mono text-[11px] text-ink-1">{action}</span>
      <span className="text-ink-4 font-mono text-[10px]">{time}</span>
    </div>
  );
}
