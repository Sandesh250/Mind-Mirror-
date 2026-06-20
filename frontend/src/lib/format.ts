import type { Action, Severity } from "./types";

export function cx(...xs: Array<string | false | null | undefined>) {
  return xs.filter(Boolean).join(" ");
}

export const actionCopy: Record<Action, { label: string; tone: Tone; story: string }> = {
  BLOCK_BUILD: { label: "Block build", tone: "danger", story: "The push is stopped before merge." },
  ALERT_TEAM: { label: "Alert team", tone: "warning", story: "Route the risk to the on-call channel." },
  SUGGEST_FIX: { label: "Suggest fix", tone: "amber", story: "Offer the one-line fix inline with the PR." },
  QUARANTINE: { label: "Quarantine", tone: "info", story: "Ship to sandbox only — wait for live verification." },
  AUTO_FIX: { label: "Auto-fix & ship", tone: "amber", story: "Apply the fix automatically and proceed." },
  PASS: { label: "Pass", tone: "success", story: "Proceed with monitoring and rollback armed." },
  NEGOTIATE_WINDOW: { label: "Negotiate window", tone: "info", story: "Schedule a low-traffic canary deploy." },
  STAGED_DEPLOY: { label: "Staged deploy", tone: "info", story: "Roll out 5% → 25% → 100% with auto-rollback." },
};

export type Tone = "success" | "amber" | "warning" | "danger" | "info" | "neutral";

export const severityTone: Record<Severity, Tone> = {
  critical: "danger",
  high: "warning",
  medium: "amber",
  low: "success",
  info: "info",
};

export const toneClasses: Record<Tone, { bg: string; ink: string; border: string; dot: string }> = {
  success: { bg: "bg-success-soft", ink: "text-[color:var(--dds-success-ink)]", border: "border-success/30", dot: "bg-success" },
  amber:   { bg: "bg-accent-soft", ink: "text-amber-700", border: "border-amber-300", dot: "bg-accent" },
  warning: { bg: "bg-warning-soft", ink: "text-[color:var(--dds-warning-ink)]", border: "border-warning/30", dot: "bg-warning" },
  danger:  { bg: "bg-danger-soft", ink: "text-[color:var(--dds-danger-ink)]", border: "border-danger/30", dot: "bg-danger" },
  info:    { bg: "bg-info-soft", ink: "text-[color:var(--dds-info-ink)]", border: "border-info/30", dot: "bg-info" },
  neutral: { bg: "bg-surface-2", ink: "text-ink-2", border: "border-border", dot: "bg-ink-3" },
};

export function formatDuration(min: number): string {
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = Math.round(min - h * 60);
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

export function formatRelativeTime(iso: string): string {
  const now = Date.now();
  const then = new Date(iso).getTime();
  const s = Math.round((now - then) / 1000);
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

export function riskLevelTone(risk: string): Tone {
  if (risk === "critical") return "danger";
  if (risk === "high") return "warning";
  if (risk === "medium") return "amber";
  if (risk === "low" || risk === "safe") return "success";
  if (risk === "dead") return "neutral";
  return "neutral";
}
