/**
 * Canonical classifier for risk-engine findings.
 *
 * The backend (backend/engines/risk_engine.py) emits one of these categories
 * on every Finding.category:
 *   secret · injection · rce · deserialization · crypto · destructive ·
 *   config · dependency · auth
 *
 * We bucket them for dashboard roll-ups. Every tab that counts findings
 * imports from this file so numbers never drift between Overview, Security
 * Report, Code Quality, etc.
 */
import type { VizFinding } from "@/lib/github";

export type FindingBucket =
  | "security"
  | "secret"
  | "sca"
  | "iac"
  | "reliability"
  | "maintainability";

/** Security issues that aren't secrets or dependency advisories. CORS wildcards
 *  and DEBUG=True (config) are real app-sec concerns, not reliability — they
 *  live here, not in the reliability bucket. */
export const SECURITY_CATEGORIES: ReadonlySet<string> = new Set([
  "injection",
  "rce",
  "deserialization",
  "crypto",
  "destructive",
  "auth",
  "config",
]);

/** Hard-coded credentials / tokens / keys. */
export const SECRET_CATEGORIES: ReadonlySet<string> = new Set(["secret"]);

/** Outdated / vulnerable third-party dependencies. Surfaces on the SCA
 *  table of the Security Report. */
export const SCA_CATEGORIES: ReadonlySet<string> = new Set(["dependency"]);

/** Infrastructure-as-Code misconfigurations — Dockerfile, Kubernetes,
 *  Terraform. Surfaces on the IAC table of the Security Report. */
export const IAC_CATEGORIES: ReadonlySet<string> = new Set(["iac"]);

/** Reliability = availability / crash-risk. Empty set today — all current
 *  risk-engine categories are covered by the three sets above. Reserved
 *  for future rules (dead-code reach, null-pointer patterns, etc.). */
export const RELIABILITY_CATEGORIES: ReadonlySet<string> = new Set<string>();

export function classifyFinding(f: VizFinding): FindingBucket {
  const cat = (f.category || "").toLowerCase();
  if (SECRET_CATEGORIES.has(cat)) return "secret";
  if (SCA_CATEGORIES.has(cat)) return "sca";
  if (IAC_CATEGORIES.has(cat)) return "iac";
  if (SECURITY_CATEGORIES.has(cat)) return "security";
  if (RELIABILITY_CATEGORIES.has(cat)) return "reliability";
  return "maintainability";
}

/** Canonical CWE + OWASP mapping per backend category. Titles that mention
 *  SQL get the more specific CWE-89 (SQL injection) over generic CWE-94. */
export function cweLabel(f: VizFinding): string {
  const cat = (f.category || "").toLowerCase();
  const title = (f.title || "").toLowerCase();
  if (cat === "secret") return "CWE-798, OWASP-A07";
  if (cat === "injection") {
    if (title.includes("sql")) return "CWE-89, OWASP-A03";
    if (title.includes("shell") || title.includes("command")) return "CWE-78, OWASP-A03";
    return "CWE-94, OWASP-A03";
  }
  if (cat === "rce") return "CWE-94, OWASP-A03";
  if (cat === "deserialization") return "CWE-502, OWASP-A08";
  if (cat === "crypto") {
    if (title.includes("random")) return "CWE-330, OWASP-A02";
    if (title.includes("hash")) return "CWE-327, OWASP-A02";
    return "CWE-327, OWASP-A02";
  }
  if (cat === "destructive") return "CWE-20, OWASP-A04";
  if (cat === "auth") {
    if (title.includes("redirect")) return "CWE-601, OWASP-A10";
    return "CWE-285, OWASP-A01";
  }
  if (cat === "config") {
    if (title.includes("cors")) return "CWE-942, OWASP-A05";
    return "CWE-1004, OWASP-A05";
  }
  if (cat === "dependency") return "CWE-1035, OWASP-A06";
  if (cat === "iac") return "CWE-732, OWASP-A05";
  return "CWE-1006, OWASP-A04";
}

export function severityTone(s: string) {
  const v = (s || "").toLowerCase();
  if (v === "critical") return "danger" as const;
  if (v === "high") return "warning" as const;
  if (v === "medium") return "amber" as const;
  if (v === "low") return "info" as const;
  return "neutral" as const;
}

export const SEVERITY_RANK: Record<string, number> = {
  critical: 5,
  high: 4,
  medium: 3,
  low: 2,
  info: 1,
  safe: 0,
};
