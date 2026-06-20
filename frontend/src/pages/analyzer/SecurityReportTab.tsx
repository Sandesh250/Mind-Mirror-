import { useMemo, useState } from "react";
import { motion } from "framer-motion";
import {
  Bar,
  BarChart,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  AlertTriangle,
  Box,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FileText,
  GitBranch,
  Globe,
  Info,
  Key,
  Package,
  Shield,
  ShieldAlert,
} from "lucide-react";

import { useAnalyzer } from "@/lib/analyzerStore";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { Chip } from "@/components/ui/Chip";
import { Button } from "@/components/ui/Button";
import type { RepoVisualization, SbomEntry, VizFinding } from "@/lib/github";
import { TabBusy, TabEmptyState, TabHeader } from "./shared";
import { classifyFinding, cweLabel, severityTone, SEVERITY_RANK } from "./classify";

type IssueRow = {
  key: string;
  title: string;
  category: string;
  severity: string;
  path: string;
  line: number | null;
  fixHint: string | null;
};

type SecretRow = {
  key: string;
  type: string;
  file: string;
  line: number | null;
  confidence: "high" | "medium" | "low";
  fixHint: string | null;
};

type SCARow = {
  key: string;
  package: string;
  version: string;
  title: string;
  severity: string;
  file: string;
  line: number | null;
  fixHint: string | null;
};

type IACRow = {
  key: string;
  title: string;
  severity: string;
  file: string;
  line: number | null;
  fixHint: string | null;
};

type Buckets = {
  issues: IssueRow[];
  secrets: SecretRow[];
  sca: SCARow[];
  iac: IACRow[];
};

/** Try to pluck a "name==version" / "name@version" / "name: 1.2.3" style
 *  package reference out of a risk-engine finding's title or fix hint.
 *  Returns ("name", "version") or falls back to ("unknown", "—"). */
function extractPackage(f: VizFinding, fallbackLang: string): { name: string; version: string } {
  const blob = `${f.title || ""} ${f.fix_hint || ""}`.toLowerCase();
  const m =
    blob.match(/([a-z0-9_.-]+)\s*(?:==|@|>=|<=|~=)\s*["']?([\d][\w.\-+]*)/) ||
    blob.match(/([a-z0-9_.-]+)[\s-]v?([\d]+\.[\d]+(?:\.[\d]+)?)/);
  if (m) return { name: m[1], version: m[2] };
  // Known packages the risk engine's OUTDATED_DEP rule matches:
  for (const p of ["lodash", "requests", "urllib3", "axios", "express"]) {
    if (blob.includes(p)) return { name: p, version: fallbackLang || "—" };
  }
  return { name: "unknown", version: "—" };
}

function secretConfidence(sev: string): SecretRow["confidence"] {
  const v = (sev || "").toLowerCase();
  if (v === "critical" || v === "high") return "high";
  if (v === "medium") return "medium";
  return "low";
}

function buildBuckets(viz: RepoVisualization): Buckets {
  const issues: IssueRow[] = [];
  const secrets: SecretRow[] = [];
  const sca: SCARow[] = [];
  const iac: IACRow[] = [];

  for (const n of viz.nodes) {
    const path = "/" + n.path;
    let secretSeenOnFile = false;

    for (const f of n.findings) {
      const bucket = classifyFinding(f);
      const baseKey = `${n.path}#${f.line ?? "_"}:${(f.title || "").slice(0, 40)}`;
      const sev = (f.severity || "low").toLowerCase();

      if (bucket === "secret") {
        secretSeenOnFile = true;
        secrets.push({
          key: baseKey,
          type: f.title || "Hardcoded credential",
          file: path,
          line: f.line,
          confidence: secretConfidence(f.severity),
          fixHint: f.fix_hint,
        });
      } else if (bucket === "sca") {
        const pkg = extractPackage(f, n.lang);
        sca.push({
          key: baseKey,
          package: pkg.name,
          version: pkg.version,
          title: f.title,
          severity: sev,
          file: path,
          line: f.line,
          fixHint: f.fix_hint,
        });
      } else if (bucket === "iac") {
        iac.push({
          key: baseKey,
          title: f.title,
          severity: sev,
          file: path,
          line: f.line,
          fixHint: f.fix_hint,
        });
      } else if (bucket === "security") {
        issues.push({
          key: baseKey,
          title: f.title,
          category: cweLabel(f),
          severity: sev,
          path,
          line: f.line,
          fixHint: f.fix_hint,
        });
      }
      // reliability + maintainability live on other tabs; not on Security Report.
    }

    // If the node raised exposed_secrets but no secret finding landed (could
    // happen if the secret was beyond the 6-finding cap), surface it once.
    if (n.exposed_secrets && !secretSeenOnFile) {
      secrets.push({
        key: `${n.path}#flagged`,
        type: "Hardcoded credential",
        file: path,
        line: null,
        confidence: "high",
        fixHint: "Rotate the value and move it to the secret store.",
      });
    }
  }

  // Sort each bucket by severity descending for predictable display.
  const bySeverityDesc = <T extends { severity?: string; confidence?: string }>(a: T, b: T) => {
    const aKey = (a.severity || a.confidence || "low").toLowerCase();
    const bKey = (b.severity || b.confidence || "low").toLowerCase();
    return (SEVERITY_RANK[bKey] ?? 0) - (SEVERITY_RANK[aKey] ?? 0);
  };
  issues.sort(bySeverityDesc);
  secrets.sort(bySeverityDesc);
  sca.sort(bySeverityDesc);
  iac.sort(bySeverityDesc);

  return { issues, secrets, sca, iac };
}

function combinedSeverityDistribution(b: Buckets) {
  const counts: Record<string, number> = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
  for (const i of b.issues) counts[i.severity] = (counts[i.severity] ?? 0) + 1;
  for (const s of b.secrets) {
    const sev = s.confidence === "high" ? "high" : s.confidence === "medium" ? "medium" : "low";
    counts[sev] = (counts[sev] ?? 0) + 1;
  }
  for (const s of b.sca) counts[s.severity] = (counts[s.severity] ?? 0) + 1;
  for (const i of b.iac) counts[i.severity] = (counts[i.severity] ?? 0) + 1;
  return [
    { name: "Critical", value: counts.critical, fill: "#7c3aed" },
    { name: "High", value: counts.high, fill: "#d0342c" },
    { name: "Medium", value: counts.medium, fill: "#d4a017" },
    { name: "Low", value: counts.low, fill: "#2c6ed0" },
    { name: "Info", value: counts.info, fill: "#7a8aa0" },
  ].filter((d) => d.value > 0);
}

export function SecurityReportTab() {
  const { repo, viz, vizLoading, vizError } = useAnalyzer();

  const buckets = useMemo<Buckets>(
    () => (viz ? buildBuckets(viz) : { issues: [], secrets: [], sca: [], iac: [] }),
    [viz]
  );
  const dist = useMemo(() => combinedSeverityDistribution(buckets), [buckets]);

  const byType = useMemo(
    () => [
      { name: "Security", value: buckets.issues.length, fill: "#d0342c" },
      { name: "IAC", value: buckets.iac.length, fill: "#f67e0e" },
      { name: "Secrets", value: buckets.secrets.length, fill: "#d4a017" },
      { name: "SCA", value: buckets.sca.length, fill: "#2c6ed0" },
    ],
    [buckets]
  );

  const sbom = viz?.sbom ?? [];

  if (!repo) {
    return (
      <TabEmptyState
        title="Security report needs a repo."
        body="Pick a repository from the top bar. MindMirror scans every file in the default branch and rolls real findings into the categories below."
        icon={<Shield className="w-5 h-5" strokeWidth={1.75} />}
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
        kicker="Security report"
        title={`Security report · ${repo.full_name}`}
        subtitle="Scope is the entire default branch — every code file MindMirror could scan, not just the latest commit. No fabricated advisories."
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

      {viz && (
        <Card>
          <CardBody className="py-3 flex items-center gap-3 flex-wrap text-[13px]">
            <div className="w-8 h-8 rounded-md bg-accent-soft border border-amber-200 grid place-items-center text-amber-700 shrink-0">
              <GitBranch className="w-4 h-4" strokeWidth={1.75} />
            </div>
            <div className="min-w-0">
              <div className="text-[13px] font-medium text-ink-1">
                Scope · entire default branch
              </div>
              <div className="text-[12px] text-ink-3">
                Every code file across <span className="text-ink-2 font-mono">{repo.default_branch}</span> — not just the latest commit.
                Scanned <span className="text-ink-2 font-mono">{viz.scanned_files}</span> of{" "}
                <span className="text-ink-2 font-mono">{viz.total_files}</span> files at HEAD{" "}
                <span className="text-ink-4">(</span>
                <span className="font-mono text-ink-3">{viz.short_sha}</span>
                <span className="text-ink-4">)</span>.
              </div>
            </div>
            {viz.truncated && (
              <Chip tone="warning" dot>
                scan truncated
              </Chip>
            )}
          </CardBody>
        </Card>
      )}

      {vizLoading && !viz && <TabBusy label="Aggregating scan results…" />}
      {vizError && !viz && (
        <div className="rounded-lg border border-[color:rgba(208,52,44,0.3)] bg-danger-soft px-4 py-3 text-[13px] text-[color:var(--dds-danger-ink)] flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" strokeWidth={1.75} />
          <div>{vizError}</div>
        </div>
      )}

      <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
        <BigCount
          label="Security Issues"
          value={buckets.issues.length}
          tone={buckets.issues.length > 0 ? "danger" : "neutral"}
        />
        <BigCount
          label="IAC Issues"
          value={buckets.iac.length}
          tone={buckets.iac.length > 0 ? "warning" : "neutral"}
        />
        <BigCount
          label="Secrets Detected"
          value={buckets.secrets.length}
          tone={buckets.secrets.length > 0 ? "warning" : "neutral"}
        />
        <BigCount
          label="SCA Vulns"
          value={buckets.sca.length}
          tone={buckets.sca.length > 0 ? "warning" : "neutral"}
        />
        <BigCount
          label="SBOM packages"
          value={sbom.length}
          tone={sbom.length > 0 ? "neutral" : "neutral"}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader
            icon={<Shield className="w-4 h-4" strokeWidth={1.75} />}
            title="Severity distribution"
            subtitle={`Across ${buckets.issues.length + buckets.secrets.length + buckets.sca.length + buckets.iac.length} finding${buckets.issues.length + buckets.secrets.length + buckets.sca.length + buckets.iac.length === 1 ? "" : "s"}`}
          />
          <CardBody className="pt-1">
            {dist.length === 0 ? (
              <div className="py-12 text-center text-[13px] text-ink-3">
                No findings to plot.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height={260}>
                <PieChart>
                  <Pie
                    data={dist}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={60}
                    outerRadius={100}
                    paddingAngle={2}
                  >
                    {dist.map((d) => (
                      <Cell key={d.name} fill={d.fill} />
                    ))}
                  </Pie>
                  <Tooltip />
                </PieChart>
              </ResponsiveContainer>
            )}
            <div className="mt-2 flex flex-wrap gap-2 justify-center text-[12px] text-ink-3">
              {dist.map((d) => (
                <span key={d.name} className="inline-flex items-center gap-1.5">
                  <span
                    className="w-2.5 h-2.5 rounded-pill"
                    style={{ background: d.fill }}
                  />
                  {d.name} ({d.value})
                </span>
              ))}
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardHeader
            icon={<ShieldAlert className="w-4 h-4" strokeWidth={1.75} />}
            title="Issues by type"
            subtitle="Real counts — IAC scanning is not yet enabled"
          />
          <CardBody className="pt-1">
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={byType}>
                <XAxis
                  dataKey="name"
                  stroke="var(--dds-ink-3)"
                  tick={{ fontSize: 12 }}
                />
                <YAxis
                  stroke="var(--dds-ink-3)"
                  tick={{ fontSize: 12 }}
                  allowDecimals={false}
                />
                <Tooltip />
                <Bar dataKey="value" radius={[4, 4, 0, 0]}>
                  {byType.map((d) => (
                    <Cell key={d.name} fill={d.fill} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </CardBody>
        </Card>
      </div>

      <IssuesTable issues={buckets.issues} />

      <IACTable iac={buckets.iac} />

      <SecretsTable secrets={buckets.secrets} />
      <SCATable sca={buckets.sca} />
      <SBOMTable sbom={sbom} />
    </motion.div>
  );
}

function IssuesTable({ issues }: { issues: IssueRow[] }) {
  const [filter, setFilter] = useState<"all" | "critical" | "high" | "medium" | "low">("all");
  const [expanded, setExpanded] = useState(false);
  const [openRow, setOpenRow] = useState<string | null>(null);

  const counts = useMemo(() => {
    const c = { critical: 0, high: 0, medium: 0, low: 0 };
    for (const i of issues) {
      if (i.severity in c) (c as Record<string, number>)[i.severity] += 1;
    }
    return c;
  }, [issues]);

  const filtered = useMemo(
    () => (filter === "all" ? issues : issues.filter((i) => i.severity === filter)),
    [issues, filter]
  );
  const PAGE_CAP = 25;
  const capped = expanded ? filtered : filtered.slice(0, PAGE_CAP);

  return (
    <Card>
      <CardHeader
        icon={<Shield className="w-4 h-4" strokeWidth={1.75} />}
        title={`Security issues (${issues.length})`}
        subtitle="Click a row to see the fix hint"
        right={
          <div className="flex items-center gap-1.5 flex-wrap justify-end">
            {(["all", "critical", "high", "medium", "low"] as const).map((key) => {
              const active = filter === key;
              const count = key === "all" ? issues.length : counts[key];
              return (
                <button
                  key={key}
                  onClick={() => setFilter(key)}
                  className={`px-2.5 py-1 rounded-pill text-[11px] font-medium border transition-colors uppercase tracking-wider ${
                    active
                      ? "bg-accent-soft text-amber-700 border-amber-200"
                      : "bg-surface text-ink-2 border-border hover:bg-surface-2"
                  }`}
                >
                  {key} · {count}
                </button>
              );
            })}
          </div>
        }
      />
      <CardBody className="pt-1 overflow-x-auto">
        {filtered.length === 0 ? (
          <div className="py-6 text-center text-[13px] text-ink-3">
            {issues.length === 0
              ? "No security issues found."
              : "No issues at this severity."}
          </div>
        ) : (
          <>
            <table className="w-full text-[13px]">
              <thead>
                <tr className="text-[11px] uppercase tracking-wider text-ink-3 font-medium border-b border-border">
                  <th className="text-left py-2 pr-4 font-medium w-6"></th>
                  <th className="text-left py-2 pr-4 font-medium">Issue</th>
                  <th className="text-left py-2 px-3 font-medium">Category</th>
                  <th className="text-left py-2 px-3 font-medium">Severity</th>
                  <th className="text-left py-2 pl-3 font-medium">File Path</th>
                </tr>
              </thead>
              <tbody>
                {capped.map((i) => {
                  const isOpen = openRow === i.key;
                  return (
                    <FragmentRow
                      key={i.key}
                      isOpen={isOpen}
                      onToggle={() => setOpenRow(isOpen ? null : i.key)}
                      issue={i}
                    />
                  );
                })}
              </tbody>
            </table>
            {filtered.length > PAGE_CAP && (
              <div className="flex justify-center mt-3">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setExpanded((v) => !v)}
                >
                  {expanded
                    ? `Collapse to first ${PAGE_CAP}`
                    : `Show all ${filtered.length}`}
                </Button>
              </div>
            )}
          </>
        )}
      </CardBody>
    </Card>
  );
}

function FragmentRow({
  issue,
  isOpen,
  onToggle,
}: {
  issue: IssueRow;
  isOpen: boolean;
  onToggle: () => void;
}) {
  const hasDetail = Boolean(issue.fixHint);
  return (
    <>
      <tr
        className="border-b border-border/60 hover:bg-surface-2/60 transition-colors cursor-pointer"
        onClick={hasDetail ? onToggle : undefined}
      >
        <td className="py-2.5 pr-4 text-ink-4">
          {hasDetail ? (
            isOpen ? (
              <ChevronDown className="w-3.5 h-3.5" strokeWidth={1.75} />
            ) : (
              <ChevronRight className="w-3.5 h-3.5" strokeWidth={1.75} />
            )
          ) : null}
        </td>
        <td className="py-2.5 pr-4 text-ink-2 max-w-[520px]">
          <span className="line-clamp-1">{issue.title}</span>
        </td>
        <td className="py-2.5 px-3 text-ink-3 font-mono text-[12px]">{issue.category}</td>
        <td className="py-2.5 px-3">
          <Chip tone={severityTone(issue.severity)} dot>
            {issue.severity.toUpperCase()}
          </Chip>
        </td>
        <td className="py-2.5 pl-3 text-ink-3 font-mono text-[12px]">
          {issue.path}
          {issue.line != null && <span className="text-ink-4">:{issue.line}</span>}
        </td>
      </tr>
      {isOpen && hasDetail && (
        <tr className="border-b border-border/60 bg-surface-2/30">
          <td></td>
          <td colSpan={4} className="py-3 pr-4 text-[13px] text-ink-2 leading-[1.55]">
            <div className="text-[11px] uppercase tracking-wider text-ink-3 font-medium mb-1">
              Fix hint
            </div>
            {issue.fixHint}
          </td>
        </tr>
      )}
    </>
  );
}

function SecretsTable({ secrets }: { secrets: SecretRow[] }) {
  return (
    <Card>
      <CardHeader
        icon={<Key className="w-4 h-4" strokeWidth={1.75} />}
        title={`Secrets detected (${secrets.length})`}
        subtitle={
          secrets.length > 0
            ? "Rotate leaked values first — then move to the secret store."
            : "No hardcoded credentials detected in the scanned files."
        }
      />
      <CardBody className="pt-1 overflow-x-auto">
        {secrets.length === 0 ? (
          <div className="py-6 text-center text-[13px] text-ink-3">
            No secrets detected.
          </div>
        ) : (
          <table className="w-full text-[13px]">
            <thead>
              <tr className="text-[11px] uppercase tracking-wider text-ink-3 font-medium border-b border-border">
                <th className="text-left py-2 pr-4 font-medium">Type</th>
                <th className="text-left py-2 px-3 font-medium">File</th>
                <th className="text-left py-2 px-3 font-medium">Confidence</th>
                <th className="text-left py-2 pl-3 font-medium">Line</th>
              </tr>
            </thead>
            <tbody>
              {secrets.map((s) => (
                <tr key={s.key} className="border-b border-border/60">
                  <td className="py-2.5 pr-4 text-ink-2">{s.type}</td>
                  <td className="py-2.5 px-3 text-ink-3 font-mono text-[12px]">
                    {s.file}
                  </td>
                  <td className="py-2.5 px-3">
                    <Chip
                      tone={
                        s.confidence === "high"
                          ? "danger"
                          : s.confidence === "medium"
                            ? "warning"
                            : "amber"
                      }
                      dot
                    >
                      {s.confidence.toUpperCase()}
                    </Chip>
                  </td>
                  <td className="py-2.5 pl-3 text-ink-3 font-mono text-[12px]">
                    {s.line ?? "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </CardBody>
    </Card>
  );
}

function SCATable({ sca }: { sca: SCARow[] }) {
  return (
    <Card>
      <CardHeader
        icon={<Package className="w-4 h-4" strokeWidth={1.75} />}
        title={`SCA vulnerabilities (${sca.length})`}
        subtitle={
          sca.length > 0
            ? "Outdated dependencies caught by MindMirror in scanned source files."
            : "No outdated-dependency patterns detected in the scan."
        }
      />
      <CardBody className="pt-1 overflow-x-auto">
        {sca.length === 0 ? (
          <div className="py-6 text-center text-[13px] text-ink-3">
            No SCA findings from the scan.
          </div>
        ) : (
          <>
            <table className="w-full text-[13px]">
              <thead>
                <tr className="text-[11px] uppercase tracking-wider text-ink-3 font-medium border-b border-border">
                  <th className="text-left py-2 pr-4 font-medium">Package</th>
                  <th className="text-left py-2 px-3 font-medium">Version</th>
                  <th className="text-left py-2 px-3 font-medium">Title</th>
                  <th className="text-left py-2 px-3 font-medium">Severity</th>
                  <th className="text-left py-2 pl-3 font-medium">File</th>
                </tr>
              </thead>
              <tbody>
                {sca.map((row) => (
                  <tr key={row.key} className="border-b border-border/60">
                    <td className="py-2.5 pr-4 text-ink-1 font-medium">{row.package}</td>
                    <td className="py-2.5 px-3 text-ink-3 font-mono text-[12px]">
                      {row.version}
                    </td>
                    <td className="py-2.5 px-3 text-ink-2 max-w-[420px]">
                      <span className="line-clamp-1">{row.title}</span>
                    </td>
                    <td className="py-2.5 px-3">
                      <Chip tone={severityTone(row.severity)} dot>
                        {row.severity.toUpperCase()}
                      </Chip>
                    </td>
                    <td className="py-2.5 pl-3 text-ink-3 font-mono text-[12px]">
                      {row.file}
                      {row.line != null && <span className="text-ink-4">:{row.line}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="mt-3 text-[11px] text-ink-4 leading-[1.55] flex items-start gap-2">
              <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" strokeWidth={1.75} />
              <div>
                Limited to the patterns the risk engine's OUTDATED_DEP rule recognises
                (lodash · requests · urllib3 · axios · express). A full SCA scan against
                a vulnerability database is not yet enabled.
              </div>
            </div>
          </>
        )}
      </CardBody>
    </Card>
  );
}

function BigCount({
  label,
  value,
  tone = "neutral",
  muted,
}: {
  label: string;
  value: number | null;
  tone?: "danger" | "warning" | "success" | "neutral";
  muted?: boolean;
}) {
  const ink =
    muted || value === null
      ? "text-ink-4"
      : tone === "danger"
        ? "text-[color:var(--dds-danger-ink)]"
        : tone === "warning"
          ? "text-[color:var(--dds-warning-ink)]"
          : tone === "success"
            ? "text-[color:var(--dds-success-ink)]"
            : "text-ink-1";
  return (
    <Card className="p-4">
      <div className="text-[12px] uppercase tracking-wider text-ink-3 font-medium flex items-center gap-1">
        {label}
        {muted && (
          <span
            className="text-ink-4"
            title="Not computed in this scan"
          >
            <Info className="w-3 h-3" strokeWidth={1.75} />
          </span>
        )}
      </div>
      <div
        className={`text-[28px] font-display font-semibold tracking-tighter mt-1 tabular ${ink}`}
      >
        {value === null ? "—" : value.toLocaleString()}
      </div>
    </Card>
  );
}


function IACTable({ iac }: { iac: IACRow[] }) {
  return (
    <Card>
      <CardHeader
        icon={<Box className="w-4 h-4" strokeWidth={1.75} />}
        title={`Infrastructure issues (${iac.length})`}
        subtitle="Dockerfile · Kubernetes · Terraform misconfigurations"
      />
      <CardBody className="pt-1 overflow-x-auto">
        {iac.length === 0 ? (
          <div className="py-6 text-center text-[13px] text-ink-3">
            No infrastructure-as-code misconfigurations detected.
          </div>
        ) : (
          <table className="w-full text-[13px]">
            <thead>
              <tr className="text-[11px] uppercase tracking-wider text-ink-3 font-medium border-b border-border">
                <th className="text-left py-2 pr-4 font-medium">Issue</th>
                <th className="text-left py-2 px-3 font-medium">Severity</th>
                <th className="text-left py-2 px-3 font-medium">File</th>
                <th className="text-left py-2 pl-3 font-medium">Fix</th>
              </tr>
            </thead>
            <tbody>
              {iac.map((row) => (
                <tr key={row.key} className="border-b border-border/60 align-top">
                  <td className="py-2.5 pr-4 text-ink-2 max-w-[420px]">
                    <span className="line-clamp-2">{row.title}</span>
                  </td>
                  <td className="py-2.5 px-3">
                    <Chip tone={severityTone(row.severity)} dot>
                      {row.severity.toUpperCase()}
                    </Chip>
                  </td>
                  <td className="py-2.5 px-3 text-ink-3 font-mono text-[12px]">
                    {row.file}
                    {row.line != null && <span className="text-ink-4">:{row.line}</span>}
                  </td>
                  <td className="py-2.5 pl-3 text-ink-3 max-w-[360px]">
                    <span className="line-clamp-2">{row.fixHint || "—"}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </CardBody>
    </Card>
  );
}

function SBOMTable({ sbom }: { sbom: SbomEntry[] }) {
  const [filter, setFilter] = useState<string>("all");
  const [expanded, setExpanded] = useState(false);

  const ecosystems = useMemo(() => {
    const set = new Set(sbom.map((p) => p.ecosystem));
    return Array.from(set).sort();
  }, [sbom]);

  const filtered = useMemo(
    () =>
      filter === "all" ? sbom : sbom.filter((p) => p.ecosystem === filter),
    [sbom, filter]
  );

  const PAGE_CAP = 30;
  const capped = expanded ? filtered : filtered.slice(0, PAGE_CAP);

  return (
    <Card>
      <CardHeader
        icon={<Package className="w-4 h-4" strokeWidth={1.75} />}
        title={`Software Bill of Materials · ${sbom.length} package${sbom.length === 1 ? "" : "s"}`}
        subtitle="Parsed directly from manifests in the scanned files"
        right={
          ecosystems.length > 1 && (
            <div className="flex items-center gap-1.5 flex-wrap justify-end">
              <button
                onClick={() => setFilter("all")}
                className={`px-2.5 py-1 rounded-pill text-[11px] font-medium border uppercase tracking-wider transition-colors ${
                  filter === "all"
                    ? "bg-accent-soft text-amber-700 border-amber-200"
                    : "bg-surface text-ink-2 border-border hover:bg-surface-2"
                }`}
              >
                all · {sbom.length}
              </button>
              {ecosystems.map((eco) => {
                const n = sbom.filter((p) => p.ecosystem === eco).length;
                const active = filter === eco;
                return (
                  <button
                    key={eco}
                    onClick={() => setFilter(eco)}
                    className={`px-2.5 py-1 rounded-pill text-[11px] font-medium border uppercase tracking-wider transition-colors ${
                      active
                        ? "bg-accent-soft text-amber-700 border-amber-200"
                        : "bg-surface text-ink-2 border-border hover:bg-surface-2"
                    }`}
                  >
                    {eco} · {n}
                  </button>
                );
              })}
            </div>
          )
        }
      />
      <CardBody className="pt-1 overflow-x-auto">
        {sbom.length === 0 ? (
          <div className="py-6 text-center text-[13px] text-ink-3">
            No dependency manifests found in this scan window. Add a{" "}
            <code className="font-mono text-ink-2">package.json</code>,{" "}
            <code className="font-mono text-ink-2">requirements.txt</code>, or{" "}
            <code className="font-mono text-ink-2">go.mod</code> to surface packages here.
          </div>
        ) : (
          <>
            <table className="w-full text-[13px]">
              <thead>
                <tr className="text-[11px] uppercase tracking-wider text-ink-3 font-medium border-b border-border">
                  <th className="text-left py-2 pr-4 font-medium">Package</th>
                  <th className="text-left py-2 px-3 font-medium">Version</th>
                  <th className="text-left py-2 px-3 font-medium">Ecosystem</th>
                  <th className="text-left py-2 pl-3 font-medium">Source</th>
                </tr>
              </thead>
              <tbody>
                {capped.map((p) => (
                  <tr
                    key={`${p.ecosystem}:${p.name}:${p.version}`}
                    className="border-b border-border/60"
                  >
                    <td className="py-2.5 pr-4 text-ink-1 font-medium">{p.name}</td>
                    <td className="py-2.5 px-3 text-ink-3 font-mono text-[12px]">
                      {p.version}
                    </td>
                    <td className="py-2.5 px-3">
                      <Chip tone="neutral" outline>
                        {p.ecosystem}
                      </Chip>
                    </td>
                    <td className="py-2.5 pl-3 text-ink-3 font-mono text-[12px]">
                      {p.source}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {filtered.length > PAGE_CAP && (
              <div className="flex justify-center mt-3">
                <button
                  onClick={() => setExpanded((v) => !v)}
                  className="text-[12px] text-amber-700 hover:underline"
                >
                  {expanded
                    ? `Collapse to first ${PAGE_CAP}`
                    : `Show all ${filtered.length}`}
                </button>
              </div>
            )}
            <div className="mt-3 text-[11px] text-ink-4 leading-[1.55] flex items-start gap-2">
              <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" strokeWidth={1.75} />
              <div>
                Top-level packages parsed from manifests in the scanned files (npm · pypi · go ·
                rubygems · maven · packagist · crates). Transitive dependencies aren't expanded —
                that would require resolving each lockfile. CVE matching for SBOM packages is on
                the SCA table above for the patterns the risk engine recognises.
              </div>
            </div>
          </>
        )}
      </CardBody>
    </Card>
  );
}
