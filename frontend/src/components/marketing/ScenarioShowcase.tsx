import { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowRight } from "lucide-react";

import { SectionHead } from "@/components/ui/SectionHead";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { cx } from "@/lib/format";
import { api } from "@/lib/api";
import type { AnalyzeResponse, Scenario } from "@/lib/types";
import { PipelineAnimation } from "@/components/analyzer/PipelineAnimation";
import { AnalysisResult } from "@/components/analyzer/AnalysisResult";
import { useToast } from "@/components/ui/Toast";

const FALLBACK_TITLES: Record<string, string> = {
  "s1-aws-secret": "Clear cut",
  "s2-sql-injection": "The divergence",
  "s3-obfuscated-exec": "The LLM trap",
  "s4-tight-deadline": "Tight deadline",
  "s5-comfortable-window": "Comfortable window",
};

export function ScenarioShowcase() {
  const toast = useToast();
  const [scenarios, setScenarios] = useState<Scenario[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<AnalyzeResponse | null>(null);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const s = await api.scenarios();
        if (!mounted) return;
        setScenarios(s.scenarios);
        if (s.scenarios[0] && !activeId) setActiveId(s.scenarios[0].id);
      } catch {
        /* marketing page silently degrades */
      }
    })();
    return () => {
      mounted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const active = useMemo(
    () => scenarios.find((s) => s.id === activeId) ?? null,
    [scenarios, activeId]
  );

  const runScenario = useCallback(
    async (s: Scenario) => {
      setBusy(true);
      setResult(null);
      try {
        const now = new Date();
        const push = new Date(now.getTime() + s.push_time_offset_min * 60_000);
        const deadline = new Date(now.getTime() + s.deadline_offset_min * 60_000);
        const [res] = await Promise.all([
          api.analyze({
            code: s.code,
            author: s.author,
            branch: s.branch,
            repo: s.repo,
            push_time: push.toISOString(),
            deadline: deadline.toISOString(),
            scenario_id: s.id,
          }),
          new Promise((r) => setTimeout(r, 1100)),
        ]);
        setResult(res);
      } catch {
        toast.push("Analysis failed. Is the backend reachable?");
      } finally {
        setBusy(false);
      }
    },
    [toast]
  );

  const handleRun = () => {
    if (active) runScenario(active);
  };

  return (
    <section id="scenarios" className="py-24 border-t border-border">
      <div className="max-w-marketing mx-auto px-8">
        <SectionHead
          eyebrow="Demos"
          title="Five real pushes. Five different right answers."
          lead="Each scenario runs through the live pipeline. Click one to see the decision, the debate, the blast radius — right here."
        />

        <div className="mt-14 grid md:grid-cols-[220px_1fr] gap-6">
          <div className="flex md:flex-col gap-2 md:gap-1 overflow-x-auto scroll-tame">
            {scenarios.map((s, i) => (
              <button
                key={s.id}
                onClick={() => setActiveId(s.id)}
                className={cx(
                  "text-left px-4 py-3 rounded-md border transition-all duration-base ease-out-dds whitespace-nowrap md:whitespace-normal",
                  active?.id === s.id
                    ? "bg-surface border-border-strong shadow-sm"
                    : "bg-transparent border-transparent hover:bg-surface-2"
                )}
              >
                <div className="text-[11px] uppercase tracking-wider font-medium text-ink-3">
                  Scenario {i + 1}
                </div>
                <div
                  className={cx(
                    "text-[14px] font-medium mt-0.5",
                    active?.id === s.id ? "text-ink-1" : "text-ink-2"
                  )}
                >
                  {FALLBACK_TITLES[s.id] ?? s.title}
                </div>
              </button>
            ))}
            {scenarios.length === 0 && (
              <div className="text-[12px] text-ink-4 px-4 py-3">Loading scenarios…</div>
            )}
          </div>

          <div className="bg-surface border border-border rounded-xl p-6 md:p-8 shadow-sm">
            {active ? (
              <>
                <div className="flex flex-wrap gap-2 mb-4">
                  <Chip tone={severityTone(active.severity)} dot>
                    {active.severity}
                  </Chip>
                  <Chip tone="neutral" outline>
                    {active.expected_action.replace("_", " ")}
                  </Chip>
                  <Chip tone="neutral" outline>
                    {active.author} · {active.branch}
                  </Chip>
                </div>
                <h3 className="text-[22px] md:text-[26px] font-semibold tracking-tight text-ink-1 leading-[1.2] text-balance m-0">
                  {active.title}
                </h3>
                <p className="mt-3 text-[15px] leading-[1.6] text-ink-2 text-pretty">
                  {active.summary}
                </p>
                <div className="mt-6 flex items-center gap-3">
                  <Button onClick={handleRun} loading={busy} disabled={busy}>
                    Run this scenario
                    <ArrowRight className="w-4 h-4" strokeWidth={1.75} />
                  </Button>
                  <span className="text-[12px] text-ink-4 font-mono">
                    results stream in below · under a second
                  </span>
                </div>
              </>
            ) : (
              <div className="text-[13px] text-ink-3">Pick a scenario on the left.</div>
            )}
          </div>
        </div>

        <motion.div
          animate={{ opacity: busy || result ? 1 : 0 }}
          transition={{ duration: 0.2 }}
          className="mt-8"
        >
          <PipelineAnimation active={busy} />
        </motion.div>

        <AnimatePresence mode="wait">
          {result && (
            <div className="mt-8">
              <AnalysisResult result={result} />
            </div>
          )}
        </AnimatePresence>
      </div>
    </section>
  );
}

function severityTone(
  s: string
): "danger" | "warning" | "amber" | "success" | "neutral" {
  if (s === "critical") return "danger";
  if (s === "high") return "warning";
  if (s === "medium") return "amber";
  if (s === "low") return "success";
  return "neutral";
}
