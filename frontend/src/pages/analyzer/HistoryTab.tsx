import { useCallback, useMemo, useState } from "react";
import { motion } from "framer-motion";
import {
  BarChart3,
  Bug,
  Clock,
  Eraser,
  GitBranch,
  History,
  Search,
  Trash2,
  User,
} from "lucide-react";

import { useAnalyzer } from "@/lib/analyzerStore";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { Chip } from "@/components/ui/Chip";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { api } from "@/lib/api";
import { actionCopy, formatRelativeTime, type Tone } from "@/lib/format";
import { cx } from "@/lib/format";
import type { Action, HistoryEntry } from "@/lib/types";
import { TabEmptyState, TabHeader } from "./shared";

type BlameAuthor = {
  author: string;
  pattern: string;
  occurrences: number;
  weight: number;
};

type ActionFilter = "ALL" | Action;

export function HistoryTab() {
  const { history, roster, refreshSession } = useAnalyzer();
  const toast = useToast();

  const [query, setQuery] = useState("");
  const [actionFilter, setActionFilter] = useState<ActionFilter>("ALL");
  const [authorFilter, setAuthorFilter] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return history.filter((e) => {
      if (actionFilter !== "ALL" && e.action !== actionFilter) return false;
      if (authorFilter && e.author !== authorFilter) return false;
      if (!q) return true;
      return (
        e.author.toLowerCase().includes(q) ||
        e.branch.toLowerCase().includes(q) ||
        e.summary.toLowerCase().includes(q) ||
        (e.scenario_id || "").toLowerCase().includes(q) ||
        e.action.toLowerCase().includes(q)
      );
    });
  }, [history, query, actionFilter, authorFilter]);

  const stats = useMemo(() => {
    const authors = new Set<string>();
    let riskSum = 0;
    let highRiskCount = 0;
    const actionCounts: Record<Action, number> = {} as Record<Action, number>;
    for (const e of history) {
      authors.add(e.author);
      riskSum += e.risk_score;
      if (e.risk_score >= 70) highRiskCount += 1;
      actionCounts[e.action] = (actionCounts[e.action] ?? 0) + 1;
    }
    const avgRisk = history.length ? Math.round(riskSum / history.length) : 0;
    return {
      total: history.length,
      uniqueAuthors: authors.size,
      avgRisk,
      highRiskCount,
      actionCounts,
    };
  }, [history]);

  const clearAll = useCallback(async () => {
    setClearing(true);
    try {
      await api.clearHistory();
      await refreshSession();
      toast.push("Decision log cleared.");
      setQuery("");
      setActionFilter("ALL");
      setAuthorFilter(null);
    } catch {
      toast.push("Couldn't clear the log — retry.");
    } finally {
      setClearing(false);
    }
  }, [refreshSession, toast]);

  const resetFilters = () => {
    setQuery("");
    setActionFilter("ALL");
    setAuthorFilter(null);
  };

  if (history.length === 0 && roster.length === 0) {
    return (
      <TabEmptyState
        title="No history yet."
        body="Pick a repository and run an analysis. Each decision lands here with its final action, risk score, and author."
        icon={<History className="w-5 h-5" strokeWidth={1.75} />}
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
        kicker="History"
        title="Decision log + historical blame"
        subtitle="Every push MindMirror has decided on, and the patterns each author keeps tripping over."
        right={
          history.length > 0 ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={clearAll}
              loading={clearing}
              title="Remove every decision from the local log"
            >
              <Trash2 className="w-4 h-4" strokeWidth={1.75} />
              Clear log
            </Button>
          ) : undefined
        }
      />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <StatCard
          label="Decisions logged"
          value={stats.total.toLocaleString()}
          icon={<Clock className="w-3.5 h-3.5" strokeWidth={1.75} />}
        />
        <StatCard
          label="Unique authors"
          value={stats.uniqueAuthors.toLocaleString()}
          icon={<User className="w-3.5 h-3.5" strokeWidth={1.75} />}
        />
        <StatCard
          label="Average risk"
          value={stats.avgRisk.toString()}
          tone={stats.avgRisk >= 70 ? "warning" : stats.avgRisk >= 40 ? "amber" : "neutral"}
          icon={<BarChart3 className="w-3.5 h-3.5" strokeWidth={1.75} />}
        />
        <StatCard
          label="High-risk pushes"
          value={stats.highRiskCount.toLocaleString()}
          tone={stats.highRiskCount > 0 ? "danger" : "neutral"}
          icon={<Bug className="w-3.5 h-3.5" strokeWidth={1.75} />}
          hint={stats.total > 0 ? `${Math.round((stats.highRiskCount / stats.total) * 100)}% of log` : undefined}
        />
      </div>

      {Object.keys(stats.actionCounts).length > 0 && (
        <Card>
          <CardHeader
            icon={<BarChart3 className="w-4 h-4" strokeWidth={1.75} />}
            title="Action distribution"
            subtitle="Click an action to filter the log below"
          />
          <CardBody className="pt-1">
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => setActionFilter("ALL")}
                className={cx(
                  "px-2.5 py-1 rounded-pill text-[12px] font-medium border transition-colors",
                  actionFilter === "ALL"
                    ? "bg-accent-soft text-amber-700 border-amber-200"
                    : "bg-surface border-border text-ink-2 hover:bg-surface-2"
                )}
              >
                All · {stats.total}
              </button>
              {Object.entries(stats.actionCounts)
                .sort(([, a], [, b]) => b - a)
                .map(([act, count]) => {
                  const copy = actionCopy[act as Action];
                  const active = actionFilter === (act as Action);
                  return (
                    <button
                      key={act}
                      onClick={() => setActionFilter(act as Action)}
                      className={cx(
                        "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-pill text-[12px] font-medium border transition-colors",
                        active
                          ? "bg-accent-soft text-amber-700 border-amber-200"
                          : "bg-surface border-border text-ink-2 hover:bg-surface-2"
                      )}
                    >
                      <span
                        className={cx(
                          "w-1.5 h-1.5 rounded-pill",
                          toneDotClass(copy?.tone ?? "neutral")
                        )}
                      />
                      {copy?.label ?? act} · {count}
                    </button>
                  );
                })}
            </div>
            <ActionBar counts={stats.actionCounts} total={stats.total} />
          </CardBody>
        </Card>
      )}

      <HistoricalBlame
        roster={roster}
        activeAuthor={authorFilter}
        onPickAuthor={(a) => setAuthorFilter((prev) => (prev === a ? null : a))}
      />

      <Card>
        <CardHeader
          icon={<History className="w-4 h-4" strokeWidth={1.75} />}
          title="Decision log"
          subtitle={
            filtered.length === history.length
              ? `${history.length} entries · newest first`
              : `${filtered.length} of ${history.length} entries · filter active`
          }
          right={
            (authorFilter || actionFilter !== "ALL" || query) && (
              <Button variant="ghost" size="sm" onClick={resetFilters}>
                <Eraser className="w-3.5 h-3.5" strokeWidth={1.75} />
                Clear filters
              </Button>
            )
          }
        />
        <CardBody className="pt-1">
          <div className="flex items-center gap-2.5 mb-3 px-3 py-[7px] bg-surface border border-border rounded-md text-ink-3 text-[13px]">
            <Search className="w-4 h-4" strokeWidth={1.75} />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search author, branch, summary, scenario…"
              className="flex-1 bg-transparent outline-none text-ink-1 placeholder:text-ink-4"
            />
            {history.length > 0 && (
              <span className="text-[11px] text-ink-4 font-mono tabular">
                {filtered.length}/{history.length}
              </span>
            )}
          </div>

          {authorFilter && (
            <div className="mb-3 flex items-center gap-2 text-[12px] text-ink-3">
              <span>Filtering by author</span>
              <Chip tone="neutral" outline>
                <User className="w-3 h-3 mr-1" strokeWidth={1.75} />
                {authorFilter}
              </Chip>
              <button
                onClick={() => setAuthorFilter(null)}
                className="text-[11px] text-amber-700 hover:underline"
              >
                remove
              </button>
            </div>
          )}

          {filtered.length === 0 ? (
            <div className="text-[13px] text-ink-3 py-8 text-center">
              {history.length === 0
                ? "No decisions yet — pick a repo and analyze a commit."
                : "No matches for the current filters."}
            </div>
          ) : (
            <ul className="flex flex-col gap-1.5 list-none p-0 m-0">
              {filtered.map((e, i) => (
                <LogRow
                  key={`${e.timestamp}-${i}`}
                  entry={e}
                  onPickAuthor={(a) => setAuthorFilter((prev) => (prev === a ? null : a))}
                />
              ))}
            </ul>
          )}
        </CardBody>
      </Card>
    </motion.div>
  );
}

function LogRow({
  entry,
  onPickAuthor,
}: {
  entry: HistoryEntry;
  onPickAuthor: (author: string) => void;
}) {
  const copy = actionCopy[entry.action];
  const riskTone: Tone =
    entry.risk_score >= 85
      ? "danger"
      : entry.risk_score >= 60
        ? "warning"
        : entry.risk_score >= 40
          ? "amber"
          : "success";
  return (
    <li className="flex items-start gap-3 rounded-md border border-border bg-surface px-3 py-2.5 hover:bg-surface-2 transition-colors">
      <Chip tone={(copy?.tone as Tone) ?? "neutral"} dot>
        {copy?.label ?? entry.action}
      </Chip>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 flex-wrap text-[12px] text-ink-3">
          <button
            onClick={() => onPickAuthor(entry.author)}
            className="inline-flex items-center gap-1 font-mono text-ink-2 hover:text-amber-700 hover:underline"
            title="Filter by this author"
          >
            <User className="w-3 h-3 text-ink-4" strokeWidth={1.75} />
            {entry.author}
          </button>
          <span className="text-ink-4">·</span>
          <span className="inline-flex items-center gap-1 font-mono text-ink-2">
            <GitBranch className="w-3 h-3 text-ink-4" strokeWidth={1.75} />
            {entry.branch}
          </span>
          {entry.scenario_id && (
            <>
              <span className="text-ink-4">·</span>
              <Chip tone="neutral" outline>
                {entry.scenario_id}
              </Chip>
            </>
          )}
          <span className="ml-auto text-[11px] font-mono text-ink-4 tabular">
            {formatRelativeTime(entry.timestamp)}
          </span>
        </div>
        <div className="text-[13px] text-ink-2 mt-0.5 leading-[1.5]">{entry.summary}</div>
      </div>
      <Chip tone={riskTone} outline>
        risk {entry.risk_score}
      </Chip>
    </li>
  );
}

function HistoricalBlame({
  roster,
  activeAuthor,
  onPickAuthor,
}: {
  roster: BlameAuthor[];
  activeAuthor: string | null;
  onPickAuthor: (author: string) => void;
}) {
  const [query, setQuery] = useState("");
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const base = q
      ? roster.filter(
          (r) =>
            r.author.toLowerCase().includes(q) ||
            (r.pattern || "").toLowerCase().includes(q)
        )
      : roster.slice();
    return base.sort((a, b) => b.weight - a.weight || b.occurrences - a.occurrences);
  }, [roster, query]);

  return (
    <Card>
      <CardHeader
        icon={<History className="w-4 h-4" strokeWidth={1.75} />}
        title="Historical blame"
        subtitle="Pattern memory across 30 days of pushes · weighted by repeat offences"
        right={
          <Chip tone="neutral" outline>
            {roster.length} author{roster.length === 1 ? "" : "s"}
          </Chip>
        }
      />
      <CardBody className="pt-1">
        {roster.length === 0 ? (
          <div className="text-[13px] text-ink-3 py-6 text-center">
            No blame memory yet — the first analyzed pushes will populate this list.
          </div>
        ) : (
          <>
            <div className="flex items-center gap-2.5 mb-3 px-3 py-[7px] bg-surface border border-border rounded-md text-ink-3 text-[13px]">
              <Search className="w-4 h-4" strokeWidth={1.75} />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search author or pattern…"
                className="flex-1 bg-transparent outline-none text-ink-1 placeholder:text-ink-4"
              />
              <span className="text-[11px] text-ink-4 font-mono tabular">
                {filtered.length}/{roster.length}
              </span>
            </div>

            {filtered.length === 0 ? (
              <div className="text-[13px] text-ink-3 py-4 text-center">
                No authors match that search.
              </div>
            ) : (
              <ul className="grid grid-cols-1 md:grid-cols-2 gap-2 list-none p-0 m-0">
                {filtered.map((r) => {
                  const active = activeAuthor === r.author;
                  const weightTone =
                    r.weight >= 12
                      ? "danger"
                      : r.weight >= 8
                        ? "warning"
                        : r.weight >= 4
                          ? "amber"
                          : "neutral";
                  return (
                    <li key={r.author}>
                      <button
                        onClick={() => onPickAuthor(r.author)}
                        className={cx(
                          "w-full flex items-center gap-3 rounded-md border px-3 py-2.5 text-left transition-colors",
                          active
                            ? "bg-accent-soft border-amber-200"
                            : "bg-surface border-border hover:border-border-strong hover:bg-surface-2"
                        )}
                        title={active ? "Unpin author" : "Filter the decision log by this author"}
                      >
                        <span className="w-7 h-7 rounded-pill grid place-items-center text-[11px] font-semibold text-ink-inv bg-gradient-to-br from-amber-400 to-amber-700 shrink-0">
                          {r.author.slice(0, 1).toUpperCase()}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <div
                              className={cx(
                                "text-[13px] font-medium truncate",
                                active ? "text-amber-700" : "text-ink-1"
                              )}
                            >
                              {r.author}
                            </div>
                            {active && (
                              <Chip tone="amber" outline>
                                filtering
                              </Chip>
                            )}
                          </div>
                          <div className="text-[11px] text-ink-3 truncate">
                            {r.pattern || "no dominant pattern yet"}
                          </div>
                        </div>
                        <div className="flex flex-col items-end gap-0.5 shrink-0">
                          <Chip tone={weightTone} outline>
                            +{r.weight} weight
                          </Chip>
                          <span className="text-[11px] text-ink-4 font-mono tabular">
                            {r.occurrences} hit{r.occurrences === 1 ? "" : "s"}
                          </span>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </CardBody>
    </Card>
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
  tone?: "success" | "warning" | "danger" | "amber" | "neutral";
  icon?: React.ReactNode;
  hint?: string;
}) {
  const ink =
    tone === "danger"
      ? "text-[color:var(--dds-danger-ink)]"
      : tone === "warning"
        ? "text-[color:var(--dds-warning-ink)]"
        : tone === "amber"
          ? "text-amber-700"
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
      {hint && <div className="text-[11px] text-ink-4 mt-0.5">{hint}</div>}
    </Card>
  );
}

function ActionBar({
  counts,
  total,
}: {
  counts: Record<Action, number>;
  total: number;
}) {
  if (total === 0) return null;
  const segments = Object.entries(counts)
    .sort(([, a], [, b]) => b - a)
    .map(([act, count]) => {
      const copy = actionCopy[act as Action];
      return {
        action: act,
        count,
        width: (count / total) * 100,
        colour: toneBg(copy?.tone ?? "neutral"),
        label: copy?.label ?? act,
      };
    });
  return (
    <div className="mt-4">
      <div className="h-2 w-full rounded-pill bg-surface-3 overflow-hidden flex">
        {segments.map((s) => (
          <div
            key={s.action}
            style={{ width: `${s.width}%`, background: s.colour }}
            title={`${s.label} — ${s.count} (${Math.round(s.width)}%)`}
          />
        ))}
      </div>
    </div>
  );
}

function toneDotClass(tone: Tone): string {
  switch (tone) {
    case "success":
      return "bg-success";
    case "warning":
      return "bg-warning";
    case "amber":
      return "bg-amber-500";
    case "danger":
      return "bg-danger";
    case "info":
      return "bg-info";
    default:
      return "bg-ink-4";
  }
}

function toneBg(tone: Tone): string {
  switch (tone) {
    case "success":
      return "#0f9d58";
    case "warning":
      return "#d4a017";
    case "amber":
      return "#f67e0e";
    case "danger":
      return "#d0342c";
    case "info":
      return "#2c6ed0";
    default:
      return "#a9a191";
  }
}
