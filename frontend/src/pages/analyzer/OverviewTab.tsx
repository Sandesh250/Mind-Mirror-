import { useMemo } from "react";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  Activity,
  ExternalLink,
  FileText,
  Folder,
  GitCommit,
  Globe,
} from "lucide-react";

import { useAnalyzer } from "@/lib/analyzerStore";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { Chip } from "@/components/ui/Chip";
import { BlastRadiusMap } from "@/components/analyzer/BlastRadiusMap";
import type { RepoVisualization, VizNode } from "@/lib/github";
import { TabBusy, TabEmptyState, TabHeader } from "./shared";
import { classifyFinding } from "./classify";

type FindingBucket = "security" | "reliability" | "maintainability";

/** Overview's three-bucket view. Secrets fold into Security (they're a
 *  security concern); SCA folds into Reliability (outdated deps are an
 *  availability / upgrade-debt concern). Anything unrecognised is
 *  maintainability. */
function overviewBucket(f: Parameters<typeof classifyFinding>[0]): FindingBucket {
  const b = classifyFinding(f);
  if (b === "security" || b === "secret" || b === "iac") return "security";
  if (b === "sca" || b === "reliability") return "reliability";
  return "maintainability";
}

type FolderRow = {
  path: string;
  files: number;
  isFolder: boolean;
  loc: number;
  security: number;
  reliability: number;
  maintainability: number;
  hotspots: number;
  findingsTotal: number;
  worstSeverity: VizNode["severity"];
};

const SEVERITY_RANK: Record<VizNode["severity"], number> = {
  critical: 5,
  high: 4,
  medium: 3,
  low: 2,
  safe: 1,
};

function buildRow(path: string, nodes: VizNode[], isFolder: boolean): FolderRow {
  let security = 0;
  let reliability = 0;
  let maintainability = 0;
  let findingsTotal = 0;
  let loc = 0;
  let hotspots = 0;
  let worst: VizNode["severity"] = "safe";
  for (const n of nodes) {
    loc += n.loc;
    for (const f of n.findings) {
      findingsTotal += 1;
      const bucket = overviewBucket(f);
      if (bucket === "security") security += 1;
      else if (bucket === "reliability") reliability += 1;
      else maintainability += 1;
    }
    if (n.exposed_secrets) {
      // exposed_secrets is a separate top-level flag on the node; count it
      // once into security if no secret finding was emitted already.
      if (!n.findings.some((f) => (f.category || "").toLowerCase() === "secret")) {
        security += 1;
        findingsTotal += 1;
      }
    }
    if (n.severity === "critical" || n.severity === "high") hotspots += 1;
    if ((SEVERITY_RANK[n.severity] ?? 0) > (SEVERITY_RANK[worst] ?? 0)) worst = n.severity;
  }
  return {
    path,
    files: nodes.length,
    isFolder,
    loc,
    security,
    reliability,
    maintainability,
    hotspots,
    findingsTotal,
    worstSeverity: worst,
  };
}

function buildFolderRows(viz: RepoVisualization): FolderRow[] {
  const grouped: Record<string, VizNode[]> = {};
  const topLevelFiles: VizNode[] = [];
  for (const n of viz.nodes) {
    const segments = n.path.split("/").filter(Boolean);
    if (segments.length > 1) {
      (grouped[segments[0]] ||= []).push(n);
    } else {
      topLevelFiles.push(n);
    }
  }
  const rows: FolderRow[] = [];
  for (const [dir, nodes] of Object.entries(grouped)) {
    rows.push(buildRow(dir, nodes, true));
  }
  for (const n of topLevelFiles) {
    rows.push(buildRow(n.path, [n], false));
  }
  // Folders first (by severity then LOC), files second (same sort).
  rows.sort((a, b) => {
    if (a.isFolder !== b.isFolder) return a.isFolder ? -1 : 1;
    if (a.hotspots !== b.hotspots) return b.hotspots - a.hotspots;
    return b.loc - a.loc;
  });
  return rows;
}

function aggregateTotals(rows: FolderRow[]) {
  return rows.reduce(
    (acc, r) => ({
      files: acc.files + r.files,
      loc: acc.loc + r.loc,
      security: acc.security + r.security,
      reliability: acc.reliability + r.reliability,
      maintainability: acc.maintainability + r.maintainability,
      hotspots: acc.hotspots + r.hotspots,
      findingsTotal: acc.findingsTotal + r.findingsTotal,
    }),
    { files: 0, loc: 0, security: 0, reliability: 0, maintainability: 0, hotspots: 0, findingsTotal: 0 }
  );
}

export function OverviewTab() {
  const { repo, commit, viz, commitLoading, vizLoading, commitError, vizError } = useAnalyzer();

  const folderRows = useMemo(() => (viz ? buildFolderRows(viz) : []), [viz]);
  const totals = useMemo(() => aggregateTotals(folderRows), [folderRows]);

  if (!repo) {
    return (
      <TabEmptyState
        title="Pick a repository to begin."
        body="Use the dropdown in the top bar to select one of your repositories. MindMirror will analyze the latest commit and map the whole architecture coloured by severity."
      />
    );
  }

  const analyzed = commit?.files.filter((f) => f.analysis) ?? [];
  const firstAnalyzed = analyzed[0]?.analysis;

  const codeQualityIssues = totals.reliability + totals.maintainability;
  const totalIssues = totals.security + codeQualityIssues;

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0, transition: { duration: 0.28, ease: [0.2, 0.8, 0.2, 1] } }}
      className="flex flex-col gap-6"
    >
      <TabHeader
        kicker="Overview"
        title={repo.full_name}
        subtitle={
          repo.description ||
          "Latest commit analysed and the default branch scanned for security findings."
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
              default branch · <span className="font-mono text-ink-2">{repo.default_branch}</span>
            </span>
            {viz && (
              <>
                <span className="text-ink-4">·</span>
                <span className="text-ink-3">
                  scanned · <span className="text-ink-2">{viz.scanned_files}</span> of{" "}
                  <span className="text-ink-2">{viz.total_files}</span> files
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

      {(commitError || vizError) && (
        <div className="rounded-lg border border-[color:rgba(208,52,44,0.3)] bg-danger-soft px-4 py-3 text-[13px] text-[color:var(--dds-danger-ink)]">
          {commitError || vizError}
        </div>
      )}

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <StatCard label="Total Issues" value={totalIssues} loading={vizLoading && !viz} />
        <StatCard
          label="Code Security Issues"
          value={totals.security}
          loading={vizLoading && !viz}
        />
        <StatCard
          label="Code Quality Issues"
          value={codeQualityIssues}
          loading={vizLoading && !viz}
        />
        <StatCard
          label="Lines Analyzed"
          value={totals.loc}
          loading={vizLoading && !viz}
        />
      </div>

      <Card>
        <CardHeader
          icon={<Folder className="w-4 h-4" strokeWidth={1.75} />}
          title="Repo breakdown"
          subtitle="Per top-level folder and root file · metrics aggregated from the scan"
          right={
            viz && (
              <Chip tone="neutral" outline>
                {viz.scanned_files} file{viz.scanned_files === 1 ? "" : "s"} scanned
              </Chip>
            )
          }
        />
        <CardBody className="pt-1">
          {vizLoading && !viz && <TabBusy label="Scanning repository…" />}
          {!vizLoading && viz && folderRows.length === 0 && (
            <div className="py-8 text-center text-[13px] text-ink-3">
              No scannable code files found in this repo.
            </div>
          )}
          {viz && folderRows.length > 0 && (
            <>
              <FolderTable rows={folderRows} totals={totals} repoName={repo.name} />
              <div className="mt-3 text-[11px] text-ink-4 leading-[1.55]">
                Coverage and duplication require test execution + duplicate detection — not part of
                this static scan.
              </div>
            </>
          )}
        </CardBody>
      </Card>

      {firstAnalyzed ? (
        <BlastRadiusMap blast={firstAnalyzed.blast} />
      ) : commitLoading ? (
        <TabBusy label="Computing blast radius from the latest commit…" />
      ) : (
        <Card>
          <CardHeader
            icon={<Activity className="w-4 h-4" strokeWidth={1.75} />}
            title="Blast radius"
            subtitle="Needs at least one analyzable file in the latest commit."
          />
          <CardBody className="pt-1 text-[13px] text-ink-3">
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-ink-4 mt-0.5 shrink-0" strokeWidth={1.75} />
              <div>
                The latest commit had no files MindMirror could analyze (non-text, too large, or
                unsupported language). Push a commit that touches application code to get a live
                blast radius.
              </div>
            </div>
          </CardBody>
        </Card>
      )}
    </motion.div>
  );
}

function StatCard({
  label,
  value,
  loading,
}: {
  label: string;
  value: number;
  loading: boolean;
}) {
  return (
    <Card className="p-4">
      <div className="text-[12px] uppercase tracking-wider text-ink-3 font-medium">{label}</div>
      <div className="text-[28px] font-display font-semibold tracking-tighter text-ink-1 mt-1 tabular">
        {loading ? "—" : value.toLocaleString()}
      </div>
    </Card>
  );
}

function FolderTable({
  rows,
  totals,
  repoName,
}: {
  rows: FolderRow[];
  totals: ReturnType<typeof aggregateTotals>;
  repoName: string;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[13px]">
        <thead>
          <tr className="text-[11px] uppercase tracking-wider text-ink-3 font-medium border-b border-border">
            <th className="text-left py-2 pr-4 font-medium"></th>
            <th className="text-right py-2 px-3 font-medium">Lines of Code</th>
            <th className="text-right py-2 px-3 font-medium">Security</th>
            <th className="text-right py-2 px-3 font-medium">Reliability</th>
            <th className="text-right py-2 px-3 font-medium">Maintainability</th>
            <th className="text-right py-2 px-3 font-medium">Hotspots</th>
            <th className="text-right py-2 px-3 font-medium">Coverage</th>
            <th className="text-right py-2 pl-3 font-medium">Duplications</th>
          </tr>
        </thead>
        <tbody>
          <tr className="border-b border-border font-medium bg-surface-2/60">
            <td className="py-2.5 pr-4 text-ink-1">
              <div className="flex items-center gap-2">
                <Folder className="w-4 h-4 text-amber-700" strokeWidth={1.75} />
                <span className="font-mono">{repoName}</span>
                <span className="text-[11px] text-ink-4 font-mono">
                  ({totals.files} file{totals.files === 1 ? "" : "s"})
                </span>
              </div>
            </td>
            <td className="py-2.5 px-3 text-right tabular font-mono">
              {totals.loc.toLocaleString()}
            </td>
            <td className={`py-2.5 px-3 text-right tabular font-mono ${totals.security > 0 ? "text-[color:var(--dds-danger-ink)]" : ""}`}>
              {totals.security}
            </td>
            <td className="py-2.5 px-3 text-right tabular font-mono">
              {totals.reliability}
            </td>
            <td className="py-2.5 px-3 text-right tabular font-mono">
              {totals.maintainability}
            </td>
            <td className={`py-2.5 px-3 text-right tabular font-mono ${totals.hotspots > 0 ? "text-[color:var(--dds-warning-ink)]" : ""}`}>
              {totals.hotspots}
            </td>
            <td className="py-2.5 px-3 text-right text-ink-4">—</td>
            <td className="py-2.5 pl-3 text-right text-ink-4">—</td>
          </tr>
          {rows.map((r) => (
            <tr
              key={r.path}
              className="border-b border-border/60 hover:bg-surface-2/50 transition-colors"
            >
              <td className="py-2.5 pr-4">
                <div className="flex items-center gap-2 text-ink-2">
                  {r.isFolder ? (
                    <Folder className="w-4 h-4 text-ink-4" strokeWidth={1.75} />
                  ) : (
                    <FileText className="w-4 h-4 text-ink-4" strokeWidth={1.75} />
                  )}
                  <span className="font-mono">{r.path}</span>
                  {r.isFolder && (
                    <span className="text-[11px] text-ink-4 font-mono">
                      ({r.files})
                    </span>
                  )}
                </div>
              </td>
              <td className="py-2.5 px-3 text-right tabular font-mono">
                {r.loc.toLocaleString()}
              </td>
              <td className={`py-2.5 px-3 text-right tabular font-mono ${r.security > 0 ? "text-[color:var(--dds-danger-ink)]" : ""}`}>
                {r.security}
              </td>
              <td className="py-2.5 px-3 text-right tabular font-mono">{r.reliability}</td>
              <td className="py-2.5 px-3 text-right tabular font-mono">{r.maintainability}</td>
              <td className={`py-2.5 px-3 text-right tabular font-mono ${r.hotspots > 0 ? "text-[color:var(--dds-warning-ink)]" : ""}`}>
                {r.hotspots}
              </td>
              <td className="py-2.5 px-3 text-right text-ink-4">—</td>
              <td className="py-2.5 pl-3 text-right text-ink-4">—</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
