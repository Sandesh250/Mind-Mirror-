import { useMemo } from "react";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  ExternalLink,
  FileCode2,
  Globe,
  Info,
  Network,
} from "lucide-react";

import { useAnalyzer } from "@/lib/analyzerStore";
import { RepoVisualizer } from "@/components/analyzer/RepoVisualizer";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { Chip } from "@/components/ui/Chip";
import type { VizNode } from "@/lib/github";
import { TabBusy, TabEmptyState, TabHeader } from "./shared";

const SEV_LABEL: Record<VizNode["severity"], string> = {
  critical: "Critical",
  high: "High",
  medium: "Medium",
  low: "Low",
  safe: "Safe",
};

const SEV_TONE: Record<VizNode["severity"], "danger" | "warning" | "amber" | "success" | "neutral"> = {
  critical: "danger",
  high: "warning",
  medium: "amber",
  low: "success",
  safe: "neutral",
};

export function FlowGraphTab() {
  const { repo, viz, vizLoading, vizError } = useAnalyzer();

  const summaryOrder: VizNode["severity"][] = useMemo(
    () => ["critical", "high", "medium", "low", "safe"],
    []
  );

  if (!repo) {
    return (
      <TabEmptyState
        title="Flow graph needs a repo."
        body="Pick a repository from the top bar. MindMirror will scan every code file and render it as a node coloured by its severity, wired up by real import relations."
        icon={<Network className="w-5 h-5" strokeWidth={1.75} />}
      />
    );
  }

  const totalFindings = viz ? viz.nodes.reduce((s, n) => s + n.findings.length, 0) : 0;
  const secretsCount = viz ? viz.nodes.filter((n) => n.exposed_secrets).length : 0;

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0, transition: { duration: 0.28, ease: [0.2, 0.8, 0.2, 1] } }}
      className="flex flex-col gap-6"
    >
      <TabHeader
        kicker="Flow graph"
        title={`Architecture map · ${repo.full_name}`}
        subtitle="Every code file rendered as a node, coloured by severity and linked by real import relations."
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
              default branch · <span className="font-mono text-ink-2">{repo.default_branch}</span>
            </span>
            {viz && (
              <>
                <span className="text-ink-4">·</span>
                <span className="text-ink-3">
                  scanned · <span className="text-ink-2">{viz.scanned_files}</span> of{" "}
                  <span className="text-ink-2">{viz.total_files}</span> files
                </span>
                <span className="text-ink-4">·</span>
                <span className="text-ink-3">
                  <span className="text-ink-2 font-mono">{viz.edges.length}</span> import edge
                  {viz.edges.length === 1 ? "" : "s"}
                </span>
              </>
            )}
            {viz?.truncated && (
              <Chip tone="warning" dot>
                scan truncated
              </Chip>
            )}
          </div>
        </CardBody>
      </Card>

      {vizLoading && !viz && <TabBusy label="Scanning the repo tree and wiring imports…" />}
      {vizError && !viz && (
        <div className="rounded-lg border border-[color:rgba(208,52,44,0.3)] bg-danger-soft px-4 py-3 text-[13px] text-[color:var(--dds-danger-ink)] flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" strokeWidth={1.75} />
          <div>{vizError}</div>
        </div>
      )}

      {viz && viz.nodes.length === 0 && (
        <Card>
          <CardHeader
            icon={<Network className="w-4 h-4" strokeWidth={1.75} />}
            title="Nothing to plot"
            subtitle="The scanner didn't find any code files in a language it understands."
          />
          <CardBody className="pt-1 text-[13px] text-ink-3">
            <div className="flex items-start gap-2">
              <Info className="w-4 h-4 text-ink-4 mt-0.5 shrink-0" strokeWidth={1.75} />
              <div>
                Supported: Python, JavaScript/TypeScript, Go, Java, Ruby, PHP, C#, C/C++, Rust,
                Solidity, SQL, Shell. Binary files, docs, and empty repos show up here.
              </div>
            </div>
          </CardBody>
        </Card>
      )}

      {viz && viz.nodes.length > 0 && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <StatCard label="Files in graph" value={viz.nodes.length} />
            <StatCard label="Import edges" value={viz.edges.length} />
            <StatCard label="Total findings" value={totalFindings} tone={totalFindings > 0 ? "warning" : "neutral"} />
            <StatCard label="Secrets detected" value={secretsCount} tone={secretsCount > 0 ? "danger" : "neutral"} />
          </div>

          <Card>
            <CardBody className="py-3">
              <div className="flex items-center flex-wrap gap-x-4 gap-y-1.5 text-[12px] text-ink-3">
                <span className="uppercase tracking-wider font-medium">Severity legend</span>
                {summaryOrder.map((sev) => {
                  const count = viz.summary[sev] ?? 0;
                  return (
                    <span key={sev} className="inline-flex items-center gap-1.5">
                      <Chip tone={SEV_TONE[sev]} dot>
                        {SEV_LABEL[sev]}
                      </Chip>
                      <span className="font-mono tabular text-ink-2">{count}</span>
                    </span>
                  );
                })}
                <span className="ml-auto text-ink-4">
                  Tainted edges (red) flow from high-risk files into anything that imports them.
                </span>
              </div>
            </CardBody>
          </Card>

          <RepoVisualizer viz={viz} />
        </>
      )}
    </motion.div>
  );
}

function StatCard({
  label,
  value,
  tone = "neutral",
}: {
  label: string;
  value: number;
  tone?: "danger" | "warning" | "neutral";
}) {
  const ink =
    tone === "danger"
      ? "text-[color:var(--dds-danger-ink)]"
      : tone === "warning"
        ? "text-[color:var(--dds-warning-ink)]"
        : "text-ink-1";
  return (
    <Card className="p-4">
      <div className="text-[12px] uppercase tracking-wider text-ink-3 font-medium">{label}</div>
      <div
        className={`text-[28px] font-display font-semibold tracking-tighter mt-1 tabular ${ink}`}
      >
        {value.toLocaleString()}
      </div>
    </Card>
  );
}
