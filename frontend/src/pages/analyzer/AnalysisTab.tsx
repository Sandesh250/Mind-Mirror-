import { useMemo, useState } from "react";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  Bug,
  ExternalLink,
  FileText,
  GitCommit,
  Globe,
  Layers,
  Scale,
} from "lucide-react";

import { useAnalyzer } from "@/lib/analyzerStore";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { Chip } from "@/components/ui/Chip";
import { DecisionBanner } from "@/components/analyzer/DecisionBanner";
import { RiskMeter } from "@/components/analyzer/RiskMeter";
import { AgentPanel } from "@/components/analyzer/AgentPanel";
import { DebatePanel } from "@/components/analyzer/DebatePanel";
import { FlowGraph } from "@/components/analyzer/FlowGraph";
import { NodeInspector } from "@/components/analyzer/NodeInspector";
import { LayerToggle, type Layer } from "@/components/analyzer/LayerToggle";
import type { GithubCommitFile } from "@/lib/github";
import type { GraphNode } from "@/lib/types";
import { TabBusy, TabEmptyState, TabHeader } from "./shared";

function severityTone(s: string) {
  const v = s.toLowerCase();
  if (v === "critical") return "danger" as const;
  if (v === "high") return "warning" as const;
  if (v === "medium") return "amber" as const;
  if (v === "low") return "success" as const;
  return "neutral" as const;
}

function slugify(path: string): string {
  return "file-" + path.replace(/[^a-zA-Z0-9]/g, "-").toLowerCase();
}

export function AnalysisTab() {
  const { repo, commit, commitLoading, commitError } = useAnalyzer();

  const analyzed = useMemo(() => commit?.files.filter((f) => f.analysis) ?? [], [commit]);
  const skipped = useMemo(() => commit?.files.filter((f) => !f.analysis) ?? [], [commit]);

  if (!repo) {
    return (
      <TabEmptyState
        title="Analysis needs a repo."
        body="Pick a repository from the top bar. MindMirror runs the decision pipeline on the latest commit and shows the RL vs LLM debate."
        icon={<Scale className="w-5 h-5" strokeWidth={1.75} />}
      />
    );
  }

  const jumpTo = (path: string) => {
    const el = document.getElementById(slugify(path));
    if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0, transition: { duration: 0.28, ease: [0.2, 0.8, 0.2, 1] } }}
      className="flex flex-col gap-6"
    >
      <TabHeader
        kicker="Analysis"
        title="Latest commit decision"
        subtitle={
          commit
            ? `${commit.repo} · ${commit.branch} · ${commit.short_sha} · ${commit.author}`
            : "Runs the full decision pipeline on each file touched by the latest commit."
        }
        right={
          <a
            href={repo.html_url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-[13px] text-amber-700 hover:underline"
          >
            View on GitHub <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.75} />
          </a>
        }
      />

      <Card>
        <CardBody className="py-3">
          <div className="flex items-center flex-wrap gap-x-3 gap-y-1.5 text-[13px]">
            <Chip tone="neutral" outline>
              <Globe className="w-3 h-3 mr-1" strokeWidth={1.75} />
              {repo.private ? "Private" : "Public"}
            </Chip>
            {repo.language && (
              <Chip tone="neutral" outline>
                {repo.language}
              </Chip>
            )}
            <span className="text-ink-3">
              default branch ·{" "}
              <span className="font-mono text-ink-2">{repo.default_branch}</span>
            </span>
            {commit && (
              <>
                <span className="text-ink-4">·</span>
                <span className="text-ink-3">
                  <span className="text-ink-2 font-mono">{commit.files.length}</span> file
                  {commit.files.length === 1 ? "" : "s"} in commit
                </span>
                {analyzed.length !== commit.files.length && (
                  <>
                    <span className="text-ink-4">·</span>
                    <span className="text-ink-3">
                      <span className="text-ink-2 font-mono">{analyzed.length}</span> analyzed,{" "}
                      <span className="text-ink-2 font-mono">{skipped.length}</span> skipped
                    </span>
                  </>
                )}
              </>
            )}
          </div>
        </CardBody>
      </Card>

      {commit && (
        <Card>
          <CardBody className="py-3">
            <div className="flex items-center flex-wrap gap-x-3 gap-y-1 text-[13px] text-ink-3">
              <GitCommit className="w-4 h-4 text-ink-4" strokeWidth={1.75} />
              <a
                href={commit.html_url}
                target="_blank"
                rel="noopener noreferrer"
                className="font-mono text-ink-1 hover:text-amber-700 hover:underline"
              >
                {commit.short_sha}
              </a>
              <span className="truncate max-w-[520px] text-ink-2">{commit.message}</span>
              <span>·</span>
              <span className="font-mono">{commit.branch}</span>
              <span>·</span>
              <span>by {commit.author}</span>
            </div>
          </CardBody>
        </Card>
      )}

      {commitLoading && !commit && (
        <TabBusy label="Fetching the latest commit and running the decision pipeline…" />
      )}
      {commitError && !commit && (
        <div className="rounded-lg border border-[color:rgba(208,52,44,0.3)] bg-danger-soft px-4 py-3 text-[13px] text-[color:var(--dds-danger-ink)] flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" strokeWidth={1.75} />
          <div>{commitError}</div>
        </div>
      )}

      {commit && analyzed.length === 0 && (
        <Card>
          <CardHeader
            icon={<AlertTriangle className="w-4 h-4" strokeWidth={1.75} />}
            title="Nothing to decide on"
            subtitle="The latest commit had no files MindMirror could analyze."
          />
          <CardBody className="pt-1 text-[13px] text-ink-3">
            Non-text binaries, files over the size cap, and languages the scanner doesn't
            understand get skipped. Push a commit that touches application code to see a
            decision here.
          </CardBody>
        </Card>
      )}

      {analyzed.length > 1 && (
        <Card>
          <CardBody className="py-3">
            <div className="flex items-center flex-wrap gap-2 text-[12px]">
              <span className="text-ink-3 uppercase tracking-wider font-medium">Jump to file</span>
              {analyzed.map((f) => (
                <button
                  key={f.path}
                  onClick={() => jumpTo(f.path)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-pill border border-border bg-surface hover:bg-surface-2 text-[12px] font-mono text-ink-2 transition-colors"
                  title={f.path}
                >
                  <FileText className="w-3 h-3 text-ink-4" strokeWidth={1.75} />
                  {f.path.length > 40 ? "…" + f.path.slice(-38) : f.path}
                </button>
              ))}
            </div>
          </CardBody>
        </Card>
      )}

      {analyzed.map((f) => (
        // Including the commit SHA in the key forces a remount when the
        // commit changes, which drops per-file state (activeLayers,
        // inspected) — otherwise a stale `inspected` could outlive its graph.
        <FileAnalysis key={`${commit?.sha ?? "x"}:${f.path}`} file={f} />
      ))}

      {skipped.length > 0 && (
        <Card>
          <CardHeader
            icon={<FileText className="w-4 h-4" strokeWidth={1.75} />}
            title="Skipped files"
            subtitle={`${skipped.length} file${skipped.length === 1 ? "" : "s"} couldn't be analyzed`}
          />
          <CardBody className="pt-1">
            <ul className="flex flex-col gap-1.5">
              {skipped.map((f) => (
                <li key={f.path} className="flex items-center gap-2 text-[13px]">
                  <FileText className="w-3.5 h-3.5 text-ink-4 shrink-0" strokeWidth={1.75} />
                  <span className="font-mono text-ink-2 truncate">{f.path}</span>
                  <span className="text-ink-4 text-[12px] truncate">
                    — {f.skipped_reason || "unsupported"}
                  </span>
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      )}
    </motion.div>
  );
}

function FileAnalysis({ file }: { file: GithubCommitFile }) {
  const a = file.analysis!;
  const [activeLayers, setActiveLayers] = useState<Set<Layer>>(new Set());
  const [inspected, setInspected] = useState<GraphNode | null>(null);

  const activeLayersList = useMemo(() => Array.from(activeLayers), [activeLayers]);
  const arbiterTurn = a.debate.transcript[2]?.argument ?? a.rl.reasoning;

  const secretsExposed = a.risk.exposed_secrets;
  const findingsCount = a.risk.vulnerabilities.length;
  const topFindings = useMemo(
    () => a.risk.vulnerabilities.slice(0, 5),
    [a.risk.vulnerabilities]
  );

  return (
    <div
      id={slugify(file.path)}
      className="flex flex-col gap-6 scroll-mt-20"
    >
      <Card>
        <CardBody className="py-3 flex items-center gap-3 flex-wrap">
          <FileText className="w-4 h-4 text-ink-3" strokeWidth={1.75} />
          <code className="font-mono text-[13px] text-ink-1">{file.path}</code>
          <Chip tone="neutral" outline>
            {file.status}
          </Chip>
          {file.additions > 0 && (
            <span className="text-[11px] font-mono text-success">+{file.additions}</span>
          )}
          {file.deletions > 0 && (
            <span className="text-[11px] font-mono text-danger">−{file.deletions}</span>
          )}
          <Chip tone={severityTone(a.risk.severity)} dot>
            {a.risk.severity}
          </Chip>
          {secretsExposed && (
            <Chip tone="danger" dot>
              secret exposed
            </Chip>
          )}
          <span className="text-[11px] font-mono text-ink-4 ml-auto">
            {a.took_ms} ms · {a.llm_provider}
          </span>
        </CardBody>
      </Card>

      <DecisionBanner action={a.final_action} reasoning={arbiterTurn} />

      <Card>
        <CardHeader
          icon={<Layers className="w-4 h-4" strokeWidth={1.75} />}
          title="Risk flow"
          subtitle={a.graph.explanation}
          right={
            <div className="flex items-center gap-2">
              <Chip tone="neutral" outline>
                {findingsCount} finding{findingsCount === 1 ? "" : "s"}
              </Chip>
              <Chip tone={severityTone(a.risk.severity)} dot>
                {a.risk.severity}
              </Chip>
            </div>
          }
        />
        <CardBody className="pt-1">
          <div className="flex flex-col md:flex-row gap-6 items-center md:items-stretch">
            <RiskMeter score={a.risk.risk_score} severity={a.risk.severity} />
            <div className="flex-1 min-w-0">
              <div className="text-[11px] uppercase tracking-wider text-ink-3 font-medium mb-2">
                Toggle layers
              </div>
              <LayerToggle active={activeLayers} setActive={setActiveLayers} />
              <div className="mt-3 text-[12px] text-ink-4 min-h-[18px]">
                {activeLayersList.length
                  ? `Showing ${activeLayersList.join(" · ")}.`
                  : "All layers visible. Click a toggle to isolate one."}
              </div>
            </div>
          </div>
          <div className="mt-4">
            <FlowGraph
              graph={a.graph}
              activeLayers={activeLayers}
              onInspect={setInspected}
            />
          </div>
        </CardBody>
      </Card>

      {findingsCount > 0 && (
        <Card>
          <CardHeader
            icon={<Bug className="w-4 h-4" strokeWidth={1.75} />}
            title={`Findings (${findingsCount})`}
            subtitle={findingsCount > 5 ? `Showing top 5 by severity` : undefined}
          />
          <CardBody className="pt-1">
            <ul className="flex flex-col gap-2">
              {topFindings.map((v) => (
                <li
                  key={v.id}
                  className="rounded-lg border border-border p-3 flex items-start gap-3"
                >
                  <Chip tone={severityTone(v.severity)} dot>
                    {v.severity}
                  </Chip>
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-medium text-ink-1">{v.title}</div>
                    <div className="flex items-center gap-2 mt-0.5 text-[11px] text-ink-4 font-mono">
                      <span>category · {v.category}</span>
                      {v.line != null && <span>line {v.line}</span>}
                    </div>
                    {v.evidence && (
                      <pre className="mt-1.5 text-[12px] font-mono text-ink-2 bg-surface-2 border border-border rounded px-2 py-1 overflow-x-auto scroll-tame whitespace-pre-wrap">
                        {v.evidence}
                      </pre>
                    )}
                    {v.fix_hint && (
                      <div className="mt-1.5 text-[12px] text-ink-3">{v.fix_hint}</div>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      )}

      <AgentPanel rl={a.rl} llm={a.llm} provider={a.llm_provider} />
      <DebatePanel debate={a.debate} />

      <NodeInspector node={inspected} onClose={() => setInspected(null)} />
    </div>
  );
}
