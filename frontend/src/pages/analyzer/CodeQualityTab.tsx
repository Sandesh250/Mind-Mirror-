import { useMemo } from "react";
import { motion } from "framer-motion";
import {
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
} from "recharts";
import {
  AlertTriangle,
  ArrowUpDown,
  Bug,
  ExternalLink,
  FileCode2,
  FileText,
  Globe,
  Info,
  Layers3,
  Network,
} from "lucide-react";

import { useAnalyzer } from "@/lib/analyzerStore";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { Chip } from "@/components/ui/Chip";
import type { RepoVisualization, VizNode } from "@/lib/github";
import { TabBusy, TabEmptyState, TabHeader } from "./shared";

type LangRow = {
  lang: string;
  files: number;
  loc: number;
  fill: string;
};

type LargestFile = {
  path: string;
  lang: string;
  loc: number;
  findings: number;
  severity: VizNode["severity"];
};

type CouplingRow = {
  path: string;
  lang: string;
  inbound: number;
  outbound: number;
  total: number;
};

// Deterministic colour per language, so the same repo always plots the same.
const LANG_COLOURS: Record<string, string> = {
  python: "#3572a5",
  javascript: "#f1e05a",
  typescript: "#3178c6",
  go: "#00add8",
  rust: "#dea584",
  java: "#b07219",
  ruby: "#701516",
  php: "#4f5d95",
  csharp: "#178600",
  c: "#555555",
  cpp: "#f34b7d",
  solidity: "#aa6746",
  sql: "#e38c00",
  shell: "#89e051",
  unknown: "#a9a191",
};

function langColour(lang: string): string {
  return LANG_COLOURS[lang.toLowerCase()] ?? LANG_COLOURS.unknown;
}

function buildLangMix(viz: RepoVisualization): LangRow[] {
  const by: Record<string, { files: number; loc: number }> = {};
  for (const n of viz.nodes) {
    const k = (n.lang || "unknown").toLowerCase();
    if (!by[k]) by[k] = { files: 0, loc: 0 };
    by[k].files += 1;
    by[k].loc += n.loc;
  }
  return Object.entries(by)
    .map(([lang, v]) => ({ lang, files: v.files, loc: v.loc, fill: langColour(lang) }))
    .sort((a, b) => b.loc - a.loc);
}

function buildLargestFiles(viz: RepoVisualization, limit = 10): LargestFile[] {
  return viz.nodes
    .slice()
    .sort((a, b) => b.loc - a.loc)
    .slice(0, limit)
    .map((n) => ({
      path: n.path,
      lang: n.lang,
      loc: n.loc,
      findings: n.findings.length,
      severity: n.severity,
    }));
}

function buildCoupling(viz: RepoVisualization, limit = 10): CouplingRow[] {
  const inbound: Record<string, number> = {};
  const outbound: Record<string, number> = {};
  for (const e of viz.edges) {
    outbound[e.source] = (outbound[e.source] ?? 0) + 1;
    inbound[e.target] = (inbound[e.target] ?? 0) + 1;
  }
  const rows: CouplingRow[] = viz.nodes.map((n) => ({
    path: n.path,
    lang: n.lang,
    inbound: inbound[n.id] ?? 0,
    outbound: outbound[n.id] ?? 0,
    total: (inbound[n.id] ?? 0) + (outbound[n.id] ?? 0),
  }));
  return rows
    .filter((r) => r.total > 0)
    .sort((a, b) => b.total - a.total)
    .slice(0, limit);
}

const COMPLEXITY_LARGE = 400; // loc threshold for "refactor candidate"
const COMPLEXITY_HUGE = 1000; // loc threshold for "overdue for refactor"

function severityTone(s: VizNode["severity"]) {
  if (s === "critical") return "danger" as const;
  if (s === "high") return "warning" as const;
  if (s === "medium") return "amber" as const;
  if (s === "low") return "success" as const;
  return "neutral" as const;
}

export function CodeQualityTab() {
  const { repo, viz, vizLoading, vizError } = useAnalyzer();

  const langMix = useMemo(() => (viz ? buildLangMix(viz) : []), [viz]);
  const largest = useMemo(() => (viz ? buildLargestFiles(viz) : []), [viz]);
  const coupling = useMemo(() => (viz ? buildCoupling(viz) : []), [viz]);

  const stats = useMemo(() => {
    if (!viz) {
      return { loc: 0, files: 0, languages: 0, avgLoc: 0, large: 0, huge: 0 };
    }
    const loc = viz.nodes.reduce((s, n) => s + n.loc, 0);
    const files = viz.nodes.length;
    const languages = new Set(viz.nodes.map((n) => (n.lang || "unknown").toLowerCase())).size;
    const avgLoc = files > 0 ? Math.round(loc / files) : 0;
    const large = viz.nodes.filter((n) => n.loc >= COMPLEXITY_LARGE && n.loc < COMPLEXITY_HUGE).length;
    const huge = viz.nodes.filter((n) => n.loc >= COMPLEXITY_HUGE).length;
    return { loc, files, languages, avgLoc, large, huge };
  }, [viz]);

  if (!repo) {
    return (
      <TabEmptyState
        title="Code quality needs a repo."
        body="Pick a repository from the top bar. MindMirror surfaces the real shape of the codebase — LOC, language mix, largest files, and coupling hotspots — straight from the scan."
        icon={<Bug className="w-5 h-5" strokeWidth={1.75} />}
      />
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0, transition: { duration: 0.28, ease: [0.2, 0.8, 0.2, 1] } }}
      className="flex flex-col gap-6"
    >
      <TabHeader
        kicker="Code quality"
        title={`Code quality · ${repo.full_name}`}
        subtitle="Real shape of the codebase — no fabricated antipattern / duplication numbers."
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

      {vizLoading && !viz && <TabBusy label="Summarising the codebase…" />}
      {vizError && !viz && (
        <div className="rounded-lg border border-[color:rgba(208,52,44,0.3)] bg-danger-soft px-4 py-3 text-[13px] text-[color:var(--dds-danger-ink)] flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" strokeWidth={1.75} />
          <div>{vizError}</div>
        </div>
      )}

      {viz && viz.nodes.length === 0 && (
        <Card>
          <CardHeader
            icon={<Bug className="w-4 h-4" strokeWidth={1.75} />}
            title="Nothing to measure"
            subtitle="The scanner didn't find any code files in a language it understands."
          />
        </Card>
      )}

      {viz && viz.nodes.length > 0 && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <StatCard
              label="Lines analyzed"
              value={stats.loc.toLocaleString()}
              icon={<FileText className="w-3.5 h-3.5" strokeWidth={1.75} />}
            />
            <StatCard
              label="Files scanned"
              value={stats.files.toLocaleString()}
              icon={<FileCode2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
            />
            <StatCard
              label="Languages"
              value={stats.languages.toString()}
              icon={<Layers3 className="w-3.5 h-3.5" strokeWidth={1.75} />}
            />
            <StatCard
              label="Average file size"
              value={`${stats.avgLoc.toLocaleString()} LOC`}
              tone={stats.avgLoc >= 400 ? "warning" : "neutral"}
              icon={<ArrowUpDown className="w-3.5 h-3.5" strokeWidth={1.75} />}
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card>
              <CardHeader
                icon={<Layers3 className="w-4 h-4" strokeWidth={1.75} />}
                title="Language mix"
                subtitle={`LOC share across ${langMix.length} language${langMix.length === 1 ? "" : "s"}`}
              />
              <CardBody className="pt-1">
                <ResponsiveContainer width="100%" height={240}>
                  <PieChart>
                    <Pie
                      data={langMix}
                      dataKey="loc"
                      nameKey="lang"
                      cx="50%"
                      cy="50%"
                      innerRadius={60}
                      outerRadius={100}
                      paddingAngle={2}
                    >
                      {langMix.map((d) => (
                        <Cell key={d.lang} fill={d.fill} />
                      ))}
                    </Pie>
                    <Tooltip formatter={(v: number) => [`${v.toLocaleString()} LOC`]} />
                  </PieChart>
                </ResponsiveContainer>
                <div className="mt-2 flex flex-wrap gap-2 justify-center text-[12px] text-ink-3">
                  {langMix.map((d) => (
                    <span key={d.lang} className="inline-flex items-center gap-1.5">
                      <span
                        className="w-2.5 h-2.5 rounded-pill"
                        style={{ background: d.fill }}
                      />
                      {d.lang} · {d.files} file{d.files === 1 ? "" : "s"}
                    </span>
                  ))}
                </div>
              </CardBody>
            </Card>

            <Card>
              <CardHeader
                icon={<Bug className="w-4 h-4" strokeWidth={1.75} />}
                title="Size-based complexity hints"
                subtitle="File-size heuristics — cheap proxies, not true cyclomatic complexity"
              />
              <CardBody className="pt-1">
                <div className="grid grid-cols-2 gap-4">
                  <Signal
                    label={`Large files (≥ ${COMPLEXITY_LARGE} LOC)`}
                    value={stats.large}
                    tone={stats.large > 0 ? "warning" : "neutral"}
                    body="Refactor candidates — break long files into smaller modules."
                  />
                  <Signal
                    label={`Huge files (≥ ${COMPLEXITY_HUGE} LOC)`}
                    value={stats.huge}
                    tone={stats.huge > 0 ? "danger" : "neutral"}
                    body="Overdue for refactor — these concentrate risk and review effort."
                  />
                </div>
                <div className="mt-4 flex items-start gap-2 text-[11px] text-ink-4 leading-[1.55]">
                  <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" strokeWidth={1.75} />
                  <div>
                    Genuine cyclomatic complexity requires parsing each function's control flow.
                    MindMirror doesn't run a full-language AST analyser, so the numbers above are
                    line-count heuristics — directionally useful, not exact.
                  </div>
                </div>
              </CardBody>
            </Card>
          </div>

          <Card>
            <CardHeader
              icon={<FileCode2 className="w-4 h-4" strokeWidth={1.75} />}
              title={`Largest files (top ${largest.length})`}
              subtitle="Sorted by line count · findings count from the scan"
            />
            <CardBody className="pt-1 overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="text-[11px] uppercase tracking-wider text-ink-3 font-medium border-b border-border">
                    <th className="text-left py-2 pr-4 font-medium">File</th>
                    <th className="text-left py-2 px-3 font-medium">Language</th>
                    <th className="text-right py-2 px-3 font-medium">Lines</th>
                    <th className="text-right py-2 px-3 font-medium">Findings</th>
                    <th className="text-left py-2 pl-3 font-medium">Severity</th>
                  </tr>
                </thead>
                <tbody>
                  {largest.map((r) => (
                    <tr
                      key={r.path}
                      className="border-b border-border/60 hover:bg-surface-2/60 transition-colors"
                    >
                      <td className="py-2.5 pr-4 text-ink-2 font-mono text-[12px] truncate max-w-[520px]">
                        {r.path}
                      </td>
                      <td className="py-2.5 px-3">
                        <span className="inline-flex items-center gap-1.5 font-mono text-[12px] text-ink-3">
                          <span
                            className="w-2 h-2 rounded-pill"
                            style={{ background: langColour(r.lang) }}
                          />
                          {r.lang}
                        </span>
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right tabular font-mono ${
                          r.loc >= COMPLEXITY_HUGE
                            ? "text-[color:var(--dds-danger-ink)]"
                            : r.loc >= COMPLEXITY_LARGE
                              ? "text-[color:var(--dds-warning-ink)]"
                              : ""
                        }`}
                      >
                        {r.loc.toLocaleString()}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular font-mono">
                        {r.findings}
                      </td>
                      <td className="py-2.5 pl-3">
                        <Chip tone={severityTone(r.severity)} dot>
                          {r.severity}
                        </Chip>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardBody>
          </Card>

          <Card>
            <CardHeader
              icon={<Network className="w-4 h-4" strokeWidth={1.75} />}
              title={`Coupling hotspots (top ${coupling.length})`}
              subtitle="Files with the most import edges — changes here ripple the furthest"
            />
            <CardBody className="pt-1 overflow-x-auto">
              {coupling.length === 0 ? (
                <div className="py-6 text-center text-[13px] text-ink-3">
                  No import edges were resolved for this file set — nothing to rank by coupling.
                </div>
              ) : (
                <table className="w-full text-[13px]">
                  <thead>
                    <tr className="text-[11px] uppercase tracking-wider text-ink-3 font-medium border-b border-border">
                      <th className="text-left py-2 pr-4 font-medium">File</th>
                      <th className="text-left py-2 px-3 font-medium">Language</th>
                      <th className="text-right py-2 px-3 font-medium">Imported by</th>
                      <th className="text-right py-2 px-3 font-medium">Imports</th>
                      <th className="text-right py-2 pl-3 font-medium">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {coupling.map((r) => (
                      <tr
                        key={r.path}
                        className="border-b border-border/60 hover:bg-surface-2/60 transition-colors"
                      >
                        <td className="py-2.5 pr-4 text-ink-2 font-mono text-[12px] truncate max-w-[520px]">
                          {r.path}
                        </td>
                        <td className="py-2.5 px-3">
                          <span className="inline-flex items-center gap-1.5 font-mono text-[12px] text-ink-3">
                            <span
                              className="w-2 h-2 rounded-pill"
                              style={{ background: langColour(r.lang) }}
                            />
                            {r.lang}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right tabular font-mono">{r.inbound}</td>
                        <td className="py-2.5 px-3 text-right tabular font-mono">{r.outbound}</td>
                        <td className="py-2.5 pl-3 text-right tabular font-mono font-semibold">
                          {r.total}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader
              icon={<Info className="w-4 h-4" strokeWidth={1.75} />}
              title="What's not computed in this scan"
              subtitle="Honest limits of the current scanner"
            />
            <CardBody className="pt-1">
              <ul className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[12px] text-ink-3 leading-[1.55]">
                <li className="flex items-start gap-2">
                  <span className="text-ink-4 font-mono shrink-0">antipatterns</span>
                  <span>
                    Requires a per-language linter (pylint, eslint, staticcheck…). Not yet
                    integrated — showing only the risk-engine's security findings.
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="text-ink-4 font-mono shrink-0">docstrings</span>
                  <span>
                    Docstring coverage would require AST traversal of every function/class
                    definition. Not computed.
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="text-ink-4 font-mono shrink-0">cyclomatic</span>
                  <span>
                    True cyclomatic complexity per function needs a full AST — today we surface
                    only file-size heuristics as a proxy.
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="text-ink-4 font-mono shrink-0">duplicates</span>
                  <span>
                    Code-clone detection (e.g. jscpd) is not part of this scan. No duplication
                    numbers are fabricated.
                  </span>
                </li>
              </ul>
            </CardBody>
          </Card>
        </>
      )}
    </motion.div>
  );
}

function StatCard({
  label,
  value,
  tone = "neutral",
  icon,
}: {
  label: string;
  value: string;
  tone?: "warning" | "danger" | "neutral";
  icon?: React.ReactNode;
}) {
  const ink =
    tone === "danger"
      ? "text-[color:var(--dds-danger-ink)]"
      : tone === "warning"
        ? "text-[color:var(--dds-warning-ink)]"
        : "text-ink-1";
  return (
    <Card className="p-4">
      <div className="text-[12px] uppercase tracking-wider text-ink-3 font-medium flex items-center gap-1.5">
        {icon}
        {label}
      </div>
      <div
        className={`text-[22px] font-display font-semibold tracking-tighter mt-1 tabular ${ink}`}
      >
        {value}
      </div>
    </Card>
  );
}

function Signal({
  label,
  value,
  body,
  tone,
}: {
  label: string;
  value: number;
  body: string;
  tone: "warning" | "danger" | "neutral";
}) {
  const bg =
    tone === "danger"
      ? "bg-danger-soft"
      : tone === "warning"
        ? "bg-warning-soft"
        : "bg-surface-2";
  const ink =
    tone === "danger"
      ? "text-[color:var(--dds-danger-ink)]"
      : tone === "warning"
        ? "text-[color:var(--dds-warning-ink)]"
        : "text-ink-1";
  return (
    <div className={`p-3 rounded-md ${bg}`}>
      <div className="text-[11px] uppercase tracking-wider text-ink-3 font-medium">
        {label}
      </div>
      <div className={`text-[24px] font-display font-semibold tracking-tighter tabular leading-tight ${ink}`}>
        {value.toLocaleString()}
      </div>
      <div className="text-[12px] text-ink-3 mt-1 leading-[1.55]">{body}</div>
    </div>
  );
}
