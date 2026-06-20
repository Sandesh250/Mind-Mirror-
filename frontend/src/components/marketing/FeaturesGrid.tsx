import {
  Activity,
  AlertOctagon,
  Clock,
  GitBranch,
  History,
  Layers,
  MessageSquare,
  Sparkles,
  Undo2,
} from "lucide-react";
import { SectionHead } from "@/components/ui/SectionHead";

const FEATURES = [
  {
    icon: Sparkles,
    title: "Dual-agent architecture",
    body: "A deterministic RL-style rule agent and a contextual LLM agent. Fast and right; slow and explainable. Both, always.",
  },
  {
    icon: MessageSquare,
    title: "Agents debate, visibly",
    body: "When the two agents disagree, an arbiter hears both and decides on record. Every line of the transcript is yours.",
  },
  {
    icon: AlertOctagon,
    title: "Blast radius prediction",
    body: "Before it decides, MindMirror maps what breaks, who's affected, and how long recovery takes. No theoretical risk, just numbers.",
  },
  {
    icon: History,
    title: "Historical blame intelligence",
    body: "Memory across pushes. If this vuln shipped from this repo three times in 30 days, the decision weights it accordingly.",
  },
  {
    icon: Clock,
    title: "Deadline-aware windows",
    body: "Tight to the deadline? Auto-fix the simple stuff, block the rest. Comfortable buffer? Canary at 2 AM, rollback armed.",
  },
  {
    icon: Undo2,
    title: "Pre-armed rollback",
    body: "Every approved deploy comes with a git revert ready and service-specific recovery steps — before it ships, not after it fails.",
  },
  {
    icon: Layers,
    title: "Five-layer flow visualiser",
    body: "Attack path, ghost code, dependency CVEs, privilege gaps, data sensitivity — one graph, five toggles, every node clickable.",
  },
  {
    icon: Activity,
    title: "Risk debt tracker",
    body: "Accumulated unresolved risk. At 70, the next push requires human sign-off — no matter how the agents feel about it.",
  },
  {
    icon: GitBranch,
    title: "Drop-in CI/CD",
    body: "Sits on top of your existing pipeline. We don't replace Jenkins or Actions — we close the gap between detect and decide.",
  },
];

export function FeaturesGrid() {
  return (
    <section id="features" className="py-24">
      <div className="max-w-marketing mx-auto px-8">
        <SectionHead
          eyebrow="Product"
          title="Eight primitives, one coherent decision."
          lead="MindMirror reads your pipeline, models risk in real units — users, minutes, dollars — and ships the right call with its reasoning attached."
        />

        <div className="mt-14 grid md:grid-cols-2 lg:grid-cols-3 gap-4">
          {FEATURES.map((f) => {
            const Icon = f.icon;
            return (
              <div
                key={f.title}
                className="bg-surface border border-border rounded-xl p-6 shadow-sm transition-all duration-base ease-out-dds hover:-translate-y-0.5 hover:shadow-lg hover:border-border-strong"
              >
                <div className="w-10 h-10 rounded-md bg-accent-soft text-amber-700 grid place-items-center mb-4">
                  <Icon className="w-5 h-5" strokeWidth={1.5} />
                </div>
                <div className="text-[17px] font-semibold text-ink-1 tracking-[-0.01em] mb-1.5">{f.title}</div>
                <p className="text-[14px] leading-[1.55] text-ink-3 m-0">{f.body}</p>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
