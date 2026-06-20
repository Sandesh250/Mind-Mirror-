import { useMemo } from "react";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  Calendar,
  Clock,
  ExternalLink,
  FileText,
  GitCommit,
  Globe,
  Rocket,
  Undo2,
} from "lucide-react";

import { useAnalyzer } from "@/lib/analyzerStore";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { Chip } from "@/components/ui/Chip";
import { DeploymentWindowCard } from "@/components/analyzer/DeploymentWindowCard";
import { RollbackPlanCard } from "@/components/analyzer/RollbackPlanCard";
import type { Action, AnalyzeResponse } from "@/lib/types";
import type { DeploymentState, GithubCommitFile, RepoDeployment } from "@/lib/github";
import { actionCopy, formatDuration, formatRelativeTime } from "@/lib/format";
import { TabBusy, TabEmptyState, TabHeader } from "./shared";

function slugify(path: string): string {
  return "deploy-" + path.replace(/[^a-zA-Z0-9]/g, "-").toLowerCase();
}

type Summary = {
  totalFiles: number;
  actionCounts: Record<Action, number>;
  anyTight: boolean;
  anyComfortable: boolean;
  minHours: number;
  maxRecovery: number;
  services: Set<string>;
  nextWindow: Date | null;
};

function summarise(analyses: AnalyzeResponse[]): Summary {
  const s: Summary = {
    totalFiles: analyses.length,
    actionCounts: {} as Record<Action, number>,
    anyTight: false,
    anyComfortable: false,
    minHours: Number.POSITIVE_INFINITY,
    maxRecovery: 0,
    services: new Set<string>(),
    nextWindow: null,
  };
  for (const a of analyses) {
    s.actionCounts[a.final_action] = (s.actionCounts[a.final_action] ?? 0) + 1;
    if (a.window.mode === "tight") s.anyTight = true;
    else s.anyComfortable = true;
    if (typeof a.window.hours_available === "number") {
      s.minHours = Math.min(s.minHours, a.window.hours_available);
    }
    if (typeof a.rollback.recovery_minutes === "number") {
      s.maxRecovery = Math.max(s.maxRecovery, a.rollback.recovery_minutes);
    }
    for (const svc of a.rollback.affected_services) s.services.add(svc);
    if (a.window.window_start) {
      const d = new Date(a.window.window_start);
      if (!Number.isNaN(d.getTime())) {
        if (!s.nextWindow || d < s.nextWindow) s.nextWindow = d;
      }
    }
  }
  if (!Number.isFinite(s.minHours)) s.minHours = 0;
  return s;
}

export function DeploymentTab() {
  const {
    repo,
    commit,
    commitLoading,
    commitError,
    deployments,
    deploymentsLoading,
    deploymentsError,
  } = useAnalyzer();

  const analyzed = useMemo(
    () => commit?.files.filter((f) => f.analysis) ?? [],
    [commit]
  );
  const skipped = useMemo(
    () => commit?.files.filter((f) => !f.analysis) ?? [],
    [commit]
  );
  const summary = useMemo(
    () => summarise(analyzed.map((f) => f.analysis!)),
    [analyzed]
  );

  if (!repo) {
    return (
      <TabEmptyState
        title="Deployment needs a repo."
        body="Pick a repository from the top bar. The deployment window plan and pre-armed rollback fall out of the latest commit's analysis."
        icon={<Rocket className="w-5 h-5" strokeWidth={1.75} />}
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
        kicker="Deployment"
        title="Window plan + pre-armed rollback"
        subtitle={
          commit
            ? `${commit.repo} · ${commit.branch} · ${commit.short_sha} · ${commit.author}`
            : "When and how to ship this commit, and how to revert it if anything drifts."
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

      <DeploymentsHistoryCard
        deployments={deployments}
        loading={deploymentsLoading}
        error={deploymentsError}
        repoSlug={repo.full_name}
      />

      {commitLoading && !commit && (
        <TabBusy label="Running the commit analysis to generate a deploy plan…" />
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
            icon={<Rocket className="w-4 h-4" strokeWidth={1.75} />}
            title="Nothing to roll out"
            subtitle="The latest commit had no files MindMirror could analyze."
          />
          <CardBody className="pt-1 text-[13px] text-ink-3">
            Non-text binaries, files over the size cap, and languages the scanner doesn't
            understand get skipped. No window and no rollback plan were generated.
          </CardBody>
        </Card>
      )}

      {analyzed.length > 0 && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <StatCard
              label="Window mode"
              value={summary.anyTight ? "Tight" : "Comfortable"}
              tone={summary.anyTight ? "warning" : "success"}
              icon={
                summary.anyTight ? (
                  <Clock className="w-3.5 h-3.5" strokeWidth={1.75} />
                ) : (
                  <Calendar className="w-3.5 h-3.5" strokeWidth={1.75} />
                )
              }
              hint={
                summary.anyTight && summary.anyComfortable
                  ? "Mixed · tight mode wins"
                  : undefined
              }
            />
            <StatCard
              label="Buffer to deadline"
              value={formatDuration(Math.round(summary.minHours * 60))}
            />
            <StatCard
              label="Longest recovery"
              value={`${summary.maxRecovery} min`}
              tone={summary.maxRecovery > 30 ? "warning" : "success"}
            />
            <StatCard
              label="Services touched"
              value={summary.services.size.toString()}
              tone={summary.services.size > 3 ? "warning" : "neutral"}
            />
          </div>

          <Card>
            <CardHeader
              icon={<Rocket className="w-4 h-4" strokeWidth={1.75} />}
              title="Decision mix"
              subtitle="Per-file actions rolled up across this commit"
            />
            <CardBody className="pt-1">
              <div className="flex flex-wrap items-center gap-2">
                {Object.entries(summary.actionCounts).map(([action, count]) => {
                  const copy = actionCopy[action as Action];
                  return (
                    <Chip key={action} tone={copy?.tone ?? "neutral"} dot>
                      {copy?.label ?? action} · {count}
                    </Chip>
                  );
                })}
                {summary.nextWindow && (
                  <span className="ml-auto text-[12px] text-ink-3 inline-flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5" strokeWidth={1.75} />
                    next window ·{" "}
                    <span className="font-mono text-ink-2">
                      {summary.nextWindow.toLocaleString(undefined, {
                        weekday: "short",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </span>
                )}
              </div>
              {summary.services.size > 0 && (
                <>
                  <div className="text-[11px] uppercase tracking-wider text-ink-3 font-medium mt-4 mb-2">
                    Services touched
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {Array.from(summary.services).map((s) => (
                      <Chip key={s} tone="neutral" outline>
                        {s}
                      </Chip>
                    ))}
                  </div>
                </>
              )}
            </CardBody>
          </Card>
        </>
      )}

      {analyzed.length > 1 && (
        <Card>
          <CardBody className="py-3">
            <div className="flex items-center flex-wrap gap-2 text-[12px]">
              <span className="text-ink-3 uppercase tracking-wider font-medium">
                Jump to file
              </span>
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
        // Commit SHA in the key forces a remount on commit change — doesn't
        // matter today (cards are stateless) but keeps the pattern with
        // Analysis tab so we don't regress if local state is added later.
        <DeployFileSection key={`${commit?.sha ?? "x"}:${f.path}`} file={f} />
      ))}

      {skipped.length > 0 && (
        <Card>
          <CardHeader
            icon={<FileText className="w-4 h-4" strokeWidth={1.75} />}
            title="Skipped files"
            subtitle={`${skipped.length} file${skipped.length === 1 ? "" : "s"} — no deploy decision`}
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

function DeployFileSection({ file }: { file: GithubCommitFile }) {
  const a = file.analysis!;
  const copy = actionCopy[a.final_action];
  return (
    <div id={slugify(file.path)} className="flex flex-col gap-6 scroll-mt-20">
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
          <Chip tone={copy?.tone ?? "neutral"} dot>
            {copy?.label ?? a.final_action}
          </Chip>
          <Chip tone={a.window.mode === "tight" ? "warning" : "info"} outline>
            {a.window.mode === "tight" ? (
              <Clock className="w-3 h-3 mr-1" strokeWidth={1.75} />
            ) : (
              <Calendar className="w-3 h-3 mr-1" strokeWidth={1.75} />
            )}
            {a.window.mode}
          </Chip>
          <span className="text-[11px] font-mono text-ink-4 ml-auto inline-flex items-center gap-1.5">
            <Undo2 className="w-3 h-3" strokeWidth={1.75} />
            recovery {a.rollback.recovery_minutes} min
          </span>
        </CardBody>
      </Card>

      <DeploymentWindowCard window={a.window} />
      <RollbackPlanCard plan={a.rollback} />
    </div>
  );
}

function StatCard({
  label,
  value,
  tone = "neutral",
  icon,
  hint,
}: {
  label: string;
  value: string;
  tone?: "success" | "warning" | "danger" | "neutral";
  icon?: React.ReactNode;
  hint?: string;
}) {
  const ink =
    tone === "danger"
      ? "text-[color:var(--dds-danger-ink)]"
      : tone === "warning"
        ? "text-[color:var(--dds-warning-ink)]"
        : tone === "success"
          ? "text-[color:var(--dds-success-ink)]"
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
      {hint && (
        <div className="text-[11px] text-ink-4 mt-0.5">{hint}</div>
      )}
    </Card>
  );
}

function stateTone(s: DeploymentState) {
  if (s === "success") return "success" as const;
  if (s === "failure" || s === "error") return "danger" as const;
  if (s === "in_progress" || s === "queued" || s === "pending")
    return "info" as const;
  if (s === "inactive") return "neutral" as const;
  return "neutral" as const;
}

function stateLabel(s: DeploymentState): string {
  if (s === "in_progress") return "In progress";
  if (s === "success") return "Success";
  if (s === "failure") return "Failure";
  if (s === "error") return "Error";
  if (s === "pending") return "Pending";
  if (s === "queued") return "Queued";
  if (s === "inactive") return "Inactive";
  return "Unknown";
}

function DeploymentsHistoryCard({
  deployments,
  loading,
  error,
  repoSlug,
}: {
  deployments: RepoDeployment[] | null;
  loading: boolean;
  error: string | null;
  repoSlug: string;
}) {
  const counts = useMemo(() => {
    if (!deployments) return null;
    const out: Record<string, number> = {};
    for (const d of deployments) out[d.state] = (out[d.state] ?? 0) + 1;
    return out;
  }, [deployments]);

  return (
    <Card>
      <CardHeader
        icon={<Rocket className="w-4 h-4" strokeWidth={1.75} />}
        title="Recent deployments"
        subtitle="Real GitHub Deployments for this repo — most recent first"
        right={
          <div className="flex items-center gap-1.5">
            {counts &&
              Object.entries(counts)
                .filter(([, n]) => n > 0)
                .sort(([, a], [, b]) => b - a)
                .slice(0, 4)
                .map(([state, n]) => (
                  <Chip
                    key={state}
                    tone={stateTone(state as DeploymentState)}
                    dot
                  >
                    {stateLabel(state as DeploymentState)} · {n}
                  </Chip>
                ))}
            <a
              href={`https://github.com/${repoSlug}/deployments`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[12px] text-amber-700 hover:underline ml-2"
            >
              View all <ExternalLink className="w-3 h-3" strokeWidth={1.75} />
            </a>
          </div>
        }
      />
      <CardBody className="pt-1">
        {loading && !deployments && (
          <TabBusy label="Fetching the deployment history from GitHub…" />
        )}
        {error && !deployments && (
          <div className="rounded-lg border border-[color:rgba(208,52,44,0.3)] bg-danger-soft px-4 py-3 text-[13px] text-[color:var(--dds-danger-ink)] flex items-start gap-2">
            <AlertTriangle
              className="w-4 h-4 mt-0.5 shrink-0"
              strokeWidth={1.75}
            />
            <div>{error}</div>
          </div>
        )}
        {deployments && deployments.length === 0 && (
          <div className="py-8 text-center text-[13px] text-ink-3">
            No deployments have been registered against this repo yet.
          </div>
        )}
        {deployments && deployments.length > 0 && (
          <ul className="flex flex-col gap-1.5 list-none p-0 m-0">
            {deployments.slice(0, 15).map((d) => (
              <DeploymentRow key={d.id ?? `${d.sha}-${d.created_at}`} d={d} />
            ))}
            {deployments.length > 15 && (
              <li className="text-[12px] text-ink-4 text-center pt-2">
                + {deployments.length - 15} more —{" "}
                <a
                  href={`https://github.com/${repoSlug}/deployments`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-amber-700 hover:underline"
                >
                  view on GitHub
                </a>
              </li>
            )}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}

function DeploymentRow({ d }: { d: RepoDeployment }) {
  const prod = d.production_environment;
  return (
    <li className="flex items-start gap-3 rounded-md border border-border bg-surface px-3 py-2.5 hover:bg-surface-2/60 transition-colors">
      <Chip tone={stateTone(d.state)} dot>
        {stateLabel(d.state)}
      </Chip>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 flex-wrap text-[13px]">
          <Chip tone={prod ? "amber" : "neutral"} outline>
            {d.environment}
            {prod && " · production"}
          </Chip>
          {d.ref && (
            <span className="text-[12px] text-ink-3 font-mono">{d.ref}</span>
          )}
          {d.sha && d.commit_url && (
            <a
              href={d.commit_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[12px] text-ink-2 font-mono hover:text-amber-700 hover:underline"
              title="View commit on GitHub"
            >
              <GitCommit className="w-3 h-3 text-ink-4" strokeWidth={1.75} />
              {d.short_sha}
            </a>
          )}
          {d.creator_login && (
            <span className="inline-flex items-center gap-1 text-[12px] text-ink-3">
              {d.creator_avatar_url && (
                <img
                  src={d.creator_avatar_url}
                  alt={d.creator_login}
                  className="w-3.5 h-3.5 rounded-pill object-cover"
                />
              )}
              {d.creator_login}
            </span>
          )}
          <span className="ml-auto text-[11px] font-mono text-ink-4 tabular">
            {d.created_at ? formatRelativeTime(d.created_at) : "—"}
          </span>
        </div>
        {(d.description || d.state_description) && (
          <div className="text-[12px] text-ink-3 mt-0.5 leading-[1.45] line-clamp-2">
            {d.state_description || d.description}
          </div>
        )}
        <div className="flex items-center gap-3 mt-1 text-[11px]">
          {d.environment_url && (
            <a
              href={d.environment_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-amber-700 hover:underline"
            >
              <Globe className="w-3 h-3" strokeWidth={1.75} />
              Visit deployment
            </a>
          )}
          {d.log_url && (
            <a
              href={d.log_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-ink-3 hover:text-amber-700 hover:underline"
            >
              <FileText className="w-3 h-3" strokeWidth={1.75} />
              Logs
            </a>
          )}
          {d.deployment_url && (
            <a
              href={d.deployment_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-ink-3 hover:text-amber-700 hover:underline ml-auto"
            >
              Open on GitHub
              <ExternalLink className="w-3 h-3" strokeWidth={1.75} />
            </a>
          )}
        </div>
      </div>
    </li>
  );
}
