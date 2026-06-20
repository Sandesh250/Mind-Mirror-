import { useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  Bug,
  Check,
  Copy,
  ExternalLink,
  FileText,
  GitPullRequest,
  Globe,
  Info,
  KeyRound,
  Layers,
  ListFilter,
  Package,
  Search,
  ShieldCheck,
  Sparkles,
  Wand2,
  X,
} from "lucide-react";

import { useAnalyzer } from "@/lib/analyzerStore";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { Chip } from "@/components/ui/Chip";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { cx } from "@/lib/format";
import type { RepoVisualization, VizFinding, VizNode } from "@/lib/github";
import { githubApi } from "@/lib/github";
import { TabBusy, TabEmptyState, TabHeader } from "./shared";
import { classifyFinding, SEVERITY_RANK, severityTone, type FindingBucket } from "./classify";

type UIBucket = Exclude<FindingBucket, "reliability"> | "reliability";

type AIIssue = {
  id: string;
  title: string;
  code: string;
  severity: "critical" | "high" | "medium" | "low";
  bucket: UIBucket;
  file: string;
  line: number | null;
  lang: string;
  evidence: string | null;
  fixHint: string | null;
  proposedFix: ProposedFix;
};

type ProposedFix = {
  /** The replacement line when we're confident; null when we only have
   *  a plain-language hint and shouldn't fabricate a line. */
  replacement: string | null;
  /** Short imperative commit subject. */
  commitMessage: string;
  /** When true, we have a deterministic template; PR button is enabled.
   *  When false, we only have fix_hint guidance — PR button opens a review
   *  PR that annotates the line with the hint instead of rewriting it. */
  confident: boolean;
};

const BUCKET_LABEL: Record<UIBucket, string> = {
  security: "Security",
  secret: "Secrets",
  sca: "Dependencies",
  iac: "Infrastructure",
  reliability: "Reliability",
  maintainability: "Recommended",
};

const BUCKET_ICON: Record<UIBucket, React.ReactNode> = {
  security: <ShieldCheck className="w-4 h-4" strokeWidth={1.75} />,
  secret: <KeyRound className="w-4 h-4" strokeWidth={1.75} />,
  sca: <Package className="w-4 h-4" strokeWidth={1.75} />,
  iac: <Layers className="w-4 h-4" strokeWidth={1.75} />,
  reliability: <Layers className="w-4 h-4" strokeWidth={1.75} />,
  maintainability: <Sparkles className="w-4 h-4" strokeWidth={1.75} />,
};

const BUCKET_TONE: Record<UIBucket, "danger" | "warning" | "amber" | "success" | "neutral"> = {
  secret: "danger",
  security: "danger",
  sca: "warning",
  iac: "warning",
  reliability: "amber",
  maintainability: "success",
};

function coerceSeverity(s: string): AIIssue["severity"] {
  const v = (s || "").toLowerCase();
  if (v === "critical" || v === "high" || v === "medium" || v === "low") {
    return v;
  }
  return "low";
}

/** Slugify a finding's category to a short issue code (e.g. MM-SEC-CRYPTO). */
function issueCode(f: VizFinding): string {
  const cat = (f.category || "issue").toUpperCase();
  return `MM-${cat.slice(0, 8)}`;
}

/** Comment syntax for the language. Returns either a line-prefix
 *  (e.g. `#`, `//`, `--`) OR a `{open, close}` pair for languages that
 *  only support block comments (markdown / HTML / CSS). */
function commentSyntax(
  lang: string
): { line: string } | { open: string; close: string } {
  const v = (lang || "").toLowerCase();
  // Hash-style line comments
  if (
    [
      "python",
      "ruby",
      "shell",
      "yaml",
      "toml",
      "docker",
      "makefile",
      "env",
      "config",
      "properties",
      "perl",
      "r",
      "text",
    ].includes(v)
  ) {
    return { line: "#" };
  }
  // C-family slash-slash line comments
  if (
    [
      "javascript",
      "typescript",
      "java",
      "c",
      "cpp",
      "csharp",
      "go",
      "rust",
      "php",
      "solidity",
      "swift",
      "kotlin",
      "scala",
      "dart",
    ].includes(v)
  ) {
    return { line: "//" };
  }
  if (v === "sql") return { line: "--" };
  if (["html", "xml", "markdown"].includes(v)) {
    return { open: "<!--", close: "-->" };
  }
  if (v === "css") return { open: "/*", close: "*/" };
  // Unknown / mixed — fall back to hash, the most universal.
  return { line: "#" };
}

/** Render a review annotation in the right comment syntax for the file. */
export function renderAnnotation(
  evidence: string | null,
  hint: string,
  lang: string
): string {
  const syntax = commentSyntax(lang);
  const annotation = `MindMirror: ${hint}`;
  if ("line" in syntax) {
    return evidence
      ? `${evidence}  ${syntax.line} ${annotation}`
      : `${syntax.line} ${annotation}`;
  }
  // Block-comment languages (markdown / HTML / CSS) — append the comment
  // inline so it doesn't break heading/list parsing on its own line.
  return evidence
    ? `${evidence} ${syntax.open} ${annotation} ${syntax.close}`
    : `${syntax.open} ${annotation} ${syntax.close}`;
}

/** Try to produce a deterministic replacement line. Returns `{replacement, confident}`.
 *  We never fabricate code when we can't be sure the transform is safe; in that
 *  case we only emit a review hint and the PR flow annotates the line instead. */
function proposeFix(f: VizFinding, evidence: string | null, lang: string): ProposedFix {
  const cat = (f.category || "").toLowerCase();
  const title = (f.title || "").toLowerCase();

  // === Category: secret ===
  if (cat === "secret" && evidence) {
    // 1. Source-code-style assignment with quoted value:
    //    `KEY = "value"` / `const KEY = 'value'` / `KEY: "value"`
    const quoted = evidence.match(
      /^(\s*)(?:const|let|var|export)?\s*([A-Za-z_][\w]*)\s*[=:]\s*['"][^'"]+['"]/
    );
    if (quoted) {
      const indent = quoted[1];
      const varName = quoted[2];
      const envName = varName.toUpperCase();
      if (lang === "python") {
        return {
          replacement: `${indent}${varName} = os.environ["${envName}"]  # rotate the leaked value first`,
          commitMessage: `chore: load ${varName} from environment`,
          confident: true,
        };
      }
      if (lang === "javascript" || lang === "typescript") {
        return {
          replacement: `${indent}${varName} = process.env.${envName}  // rotate the leaked value first`,
          commitMessage: `chore: load ${varName} from environment`,
          confident: true,
        };
      }
      // Other source languages — redact in place.
      return {
        replacement: `${indent}${varName} = "<redacted-rotate-and-load-from-env>"`,
        commitMessage: `chore: redact ${varName}`,
        confident: true,
      };
    }

    // 2. Env / docs / config style: `KEY=value` (no quotes, common in
    //    .env files, README code blocks, docker-compose env entries).
    const envStyle = evidence.match(
      /^(\s*)([A-Za-z_][A-Za-z0-9_]*)\s*=\s*\S+\s*$/
    );
    if (envStyle) {
      const indent = envStyle[1];
      const varName = envStyle[2];
      const placeholder = `<your-${varName.toLowerCase().replace(/_/g, "-")}>`;
      return {
        replacement: `${indent}${varName}=${placeholder}`,
        commitMessage: `chore: redact ${varName}`,
        confident: true,
      };
    }

    // 3. Last resort: redact the longest quoted-or-bare token that looks
    //    like the secret. This catches lines like `Authorization: Bearer xxx`.
    const longToken = evidence.match(
      /['"]?([A-Za-z0-9_\-./+=]{16,})['"]?/
    );
    if (longToken) {
      const replaced = evidence.replace(longToken[1], "<redacted-by-mindmirror>");
      return {
        replacement: replaced,
        commitMessage: "chore: redact leaked credential",
        confident: true,
      };
    }

    return {
      replacement: null,
      commitMessage: "chore: remove hardcoded credential",
      confident: false,
    };
  }

  // === Category: crypto (weak hash / random) ===
  if (cat === "crypto") {
    if (title.includes("hash") && lang === "python") {
      return {
        replacement: evidence
          ? evidence.replace(/hashlib\.(md5|sha1)/, "hashlib.sha256")
          : "hashlib.sha256(data.encode('utf-8')).hexdigest()",
        commitMessage: "fix: upgrade weak hash to SHA-256",
        confident: true,
      };
    }
    return {
      replacement: null,
      commitMessage: "fix: replace weak crypto primitive",
      confident: false,
    };
  }

  // === Category: config (CORS wildcard) ===
  if (cat === "config" && title.includes("cors") && evidence) {
    return {
      replacement: evidence.replace(/\[?['\"]\*['\"]\]?/, '["https://your-prod-domain"]'),
      commitMessage: "fix: restrict CORS allow_origins",
      confident: true,
    };
  }

  // === Category: dependency — bump outdated packages to known-safe versions ===
  if (cat === "dependency" && evidence) {
    const safe = depBump(evidence);
    if (safe) return safe;
  }

  // === Category: iac — single-line value swaps (K8s / Helm / Terraform / Docker) ===
  if (cat === "iac" && evidence) {
    const fix = iacFix(evidence);
    if (fix) return fix;
  }

  // === Injection, RCE, deserialization, destructive, auth ===
  // These require real code context we can't infer from a single evidence line.
  // Emit a review-only patch: the PR annotates the offending line with the
  // scanner's fix_hint as a TODO so the team can track it.
  return {
    replacement: null,
    commitMessage: `refactor: address ${(f.title || "finding").toLowerCase().slice(0, 56)}`,
    confident: false,
  };
}

// Known-safe minimum versions for the packages the OUTDATED_DEP rule
// recognises. Updated periodically; values reflect last verified in 2026.
const DEPENDENCY_SAFE_VERSIONS: Record<string, string> = {
  lodash: "4.17.21",
  requests: "2.32.0",
  urllib3: "2.2.0",
  axios: "1.6.0",
  express: "4.19.0",
};

function depBump(evidence: string): ProposedFix | null {
  // Match: `<indent>name<op><version>` — handles requirements.txt (`req==1.2`),
  // package.json (`"lodash": "^4.17"`), and gradle-style.
  const m = evidence.match(
    /^(\s*)["']?([A-Za-z][A-Za-z0-9._-]+)["']?\s*([:=]?\s*[~^<>=]+\s*|:\s*['"]?[~^<>]?\s*)?["']?[\d][\w.\-+]*["']?(.*)$/
  );
  if (!m) return null;
  const [, indent, pkgName, , trailing] = m;
  const target = DEPENDENCY_SAFE_VERSIONS[pkgName.toLowerCase()];
  if (!target) return null;

  // Preserve the surrounding shape of the line:
  //  - `requests==2.30.0`         → `requests>=2.32.0`
  //  - `"lodash": "^4.17.0"`      → `"lodash": ">=4.17.21"`
  //  - `lodash >= 4.17`           → `lodash >= 4.17.21`
  let replacement: string;
  if (/^\s*"/.test(evidence)) {
    // package.json style — preserve quotes and trailing chars
    replacement = `${indent}"${pkgName}": ">=${target}"${trailing.replace(/^[^,}\s]*/, "")}`;
  } else {
    replacement = `${indent}${pkgName}>=${target}`;
  }
  return {
    replacement,
    commitMessage: `chore: bump ${pkgName} to >=${target}`,
    confident: true,
  };
}

function iacFix(evidence: string): ProposedFix | null {
  // Each pair: a regex that captures `<prefix><needle><suffix>` and the
  // safe value to drop in. Order matters — most specific first.

  type Patch = {
    re: RegExp;
    safe: (m: RegExpMatchArray) => string;
    commit: string;
  };
  const patches: Patch[] = [
    // K8s: privileged: true → false
    {
      re: /^(\s*)(privileged\s*:\s*)true(\s*$|\s+#.*$)/,
      safe: (m) => `${m[1]}${m[2]}false${m[3]}`,
      commit: "fix: drop privileged container",
    },
    // K8s: hostNetwork / hostPID / hostIPC: true → false
    {
      re: /^(\s*)(host(?:Network|PID|IPC)\s*:\s*)true(\s*$|\s+#.*$)/,
      safe: (m) => `${m[1]}${m[2]}false${m[3]}`,
      commit: "fix: disable host namespace sharing",
    },
    // K8s: allowPrivilegeEscalation: true → false
    {
      re: /^(\s*)(allowPrivilegeEscalation\s*:\s*)true(\s*$|\s+#.*$)/,
      safe: (m) => `${m[1]}${m[2]}false${m[3]}`,
      commit: "fix: disable privilege escalation",
    },
    // K8s: runAsUser: 0 → 1000 (any non-zero UID is non-root)
    {
      re: /^(\s*)(runAsUser\s*:\s*)0(\s*$|\s+#.*$)/,
      safe: (m) => `${m[1]}${m[2]}1000${m[3]}`,
      commit: "fix: drop to a non-root UID",
    },
    // K8s: automountServiceAccountToken: true → false
    {
      re: /^(\s*)(automountServiceAccountToken\s*:\s*)true(\s*$|\s+#.*$)/,
      safe: (m) => `${m[1]}${m[2]}false${m[3]}`,
      commit: "fix: disable SA token automount",
    },
    // K8s: image: foo:latest → image: foo:<your-version>
    {
      re: /^(\s*image\s*:\s*[^\s'":]+):latest(\s*$|\s+#.*$)/,
      safe: (m) => `${m[1]}:<your-version-here>${m[2]}`,
      commit: "fix: pin image to a specific tag",
    },
    // Dockerfile: FROM image:latest → :<your-version-here>
    {
      re: /^(\s*FROM\s+\S+):latest(\s.*)?$/i,
      safe: (m) => `${m[1]}:<your-version-here>${m[2] || ""}`,
      commit: "fix: pin Docker base image",
    },
    // Terraform: acl = "public-read"|"public-read-write" → "private"
    {
      re: /^(\s*acl\s*=\s*)"public-(?:read|read-write)"(.*)$/,
      safe: (m) => `${m[1]}"private"${m[2]}`,
      commit: "fix: use private S3 ACL",
    },
    // Terraform: cidr_blocks = ["0.0.0.0/0"] → placeholder
    {
      re: /^(\s*cidr_blocks\s*=\s*\[\s*)"0\.0\.0\.0\/0"(\s*\].*)$/,
      safe: (m) => `${m[1]}"YOUR_CORPORATE_CIDR/32"${m[2]}`,
      commit: "fix: restrict ingress to a corporate CIDR",
    },
    // Terraform: storage_encrypted | encrypted = false → true
    {
      re: /^(\s*(?:storage_encrypted|encrypted)\s*=\s*)false(.*)$/,
      safe: (m) => `${m[1]}true${m[2]}`,
      commit: "fix: enable storage encryption",
    },
    // Terraform: versioning { enabled = false → true }
    {
      re: /^(\s*enabled\s*=\s*)false(.*)$/,
      safe: (m) => `${m[1]}true${m[2]}`,
      commit: "fix: enable versioning",
    },
  ];

  for (const p of patches) {
    const match = evidence.match(p.re);
    if (match) {
      return {
        replacement: p.safe(match),
        commitMessage: p.commit,
        confident: true,
      };
    }
  }
  return null;
}

function buildIssues(viz: RepoVisualization): AIIssue[] {
  const out: AIIssue[] = [];
  let seq = 0;
  const key = (n: VizNode, f: VizFinding, idx: number) =>
    `${n.path}#${f.line ?? "_"}:${idx}:${(f.category || "x").slice(0, 8)}`;

  for (const n of viz.nodes) {
    const secretEmitted = n.findings.some(
      (f) => (f.category || "").toLowerCase() === "secret"
    );

    // Fold the exposed_secrets boolean into a synthetic finding only when
    // no real secret-category finding was emitted (e.g. when the real hit
    // was past the backend's 6-finding cap). Prevents the old duplicate bug.
    if (n.exposed_secrets && !secretEmitted) {
      out.push({
        id: `${n.path}#exposed-secret-${seq++}`,
        title: "Hardcoded credential committed to source",
        code: "MM-SECRET",
        severity: "high",
        bucket: "secret",
        file: n.path,
        line: null,
        lang: n.lang,
        evidence: null,
        fixHint: "Rotate the value, then move it to the secret store.",
        proposedFix: {
          replacement: null,
          commitMessage: "chore: remove hardcoded credential",
          confident: false,
        },
      });
    }

    n.findings.forEach((f, idx) => {
      const bucket = classifyFinding(f) as UIBucket;
      out.push({
        id: key(n, f, idx),
        title: f.title,
        code: issueCode(f),
        severity: coerceSeverity(f.severity),
        bucket,
        file: n.path,
        line: f.line ?? null,
        lang: n.lang,
        evidence: f.evidence ?? null,
        fixHint: f.fix_hint ?? null,
        proposedFix: proposeFix(f, f.evidence ?? null, n.lang.toLowerCase()),
      });
    });
  }

  out.sort(
    (a, b) => (SEVERITY_RANK[b.severity] ?? 0) - (SEVERITY_RANK[a.severity] ?? 0)
  );
  return out;
}

const CATEGORY_ORDER: Array<{ key: "all" | UIBucket; label: string; icon: React.ReactNode }> = [
  { key: "all", label: "All issues", icon: <ListFilter className="w-4 h-4" strokeWidth={1.75} /> },
  { key: "security", label: BUCKET_LABEL.security, icon: BUCKET_ICON.security },
  { key: "secret", label: BUCKET_LABEL.secret, icon: BUCKET_ICON.secret },
  { key: "sca", label: BUCKET_LABEL.sca, icon: BUCKET_ICON.sca },
  { key: "iac", label: BUCKET_LABEL.iac, icon: BUCKET_ICON.iac },
  { key: "reliability", label: BUCKET_LABEL.reliability, icon: BUCKET_ICON.reliability },
  { key: "maintainability", label: BUCKET_LABEL.maintainability, icon: BUCKET_ICON.maintainability },
];

export function AutoAISuggestionsTab() {
  const { repo, viz, vizLoading, vizError } = useAnalyzer();
  const issues = useMemo(() => (viz ? buildIssues(viz) : []), [viz]);
  const [active, setActive] = useState<"all" | UIBucket>("all");
  const [query, setQuery] = useState("");
  const [session, setSession] = useState<AIIssue | null>(null);

  const counts = useMemo(() => {
    const c: Record<"all" | UIBucket, number> = {
      all: issues.length,
      security: 0,
      secret: 0,
      sca: 0,
      iac: 0,
      reliability: 0,
      maintainability: 0,
    };
    for (const i of issues) c[i.bucket] += 1;
    return c;
  }, [issues]);

  const filtered = useMemo(() => {
    const base = active === "all" ? issues : issues.filter((i) => i.bucket === active);
    const q = query.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (i) =>
        i.title.toLowerCase().includes(q) ||
        i.code.toLowerCase().includes(q) ||
        i.file.toLowerCase().includes(q) ||
        (i.evidence || "").toLowerCase().includes(q) ||
        (i.fixHint || "").toLowerCase().includes(q)
    );
  }, [issues, active, query]);

  const autofixable = useMemo(
    () => issues.filter((i) => i.proposedFix.confident).length,
    [issues]
  );

  if (!repo) {
    return (
      <TabEmptyState
        title="Auto AI suggestions needs a repo."
        body="Pick a repository from the top bar. MindMirror turns each real scan finding into a proposed fix you can review and ship."
        icon={<Wand2 className="w-5 h-5" strokeWidth={1.75} />}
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
        kicker="Auto AI suggestions"
        title={`Fixes you can ship · ${repo.full_name}`}
        subtitle="Each row is a real scan finding. Suggested fixes are generated deterministically where we're confident, and flagged for manual review otherwise."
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


      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <StatCard label="Total suggestions" value={issues.length} />
        <StatCard
          label="Deterministic fix"
          value={autofixable}
          tone={autofixable > 0 ? "success" : "neutral"}
          hint="We're confident enough to patch the line."
        />
        <StatCard
          label="Review required"
          value={issues.length - autofixable}
          tone={issues.length - autofixable > 0 ? "warning" : "neutral"}
          hint="Hint-only — human applies the fix."
        />
        <StatCard
          label="Secrets"
          value={counts.secret}
          tone={counts.secret > 0 ? "danger" : "neutral"}
        />
      </div>

      {vizLoading && !viz && <TabBusy label="Generating suggestions from the scan…" />}
      {vizError && !viz && (
        <div className="rounded-lg border border-[color:rgba(208,52,44,0.3)] bg-danger-soft px-4 py-3 text-[13px] text-[color:var(--dds-danger-ink)] flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" strokeWidth={1.75} />
          <div>{vizError}</div>
        </div>
      )}

      {viz && issues.length === 0 && (
        <Card>
          <CardHeader
            icon={<Wand2 className="w-4 h-4" strokeWidth={1.75} />}
            title="Nothing to suggest"
            subtitle="The scan produced no findings — no auto-fix candidates on this branch."
          />
        </Card>
      )}

      {viz && issues.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-[260px_1fr] gap-6">
          <Card className="self-start">
            <CardBody className="flex flex-col gap-1 py-3">
              {CATEGORY_ORDER.map((cat) => {
                const n = counts[cat.key];
                const isActive = active === cat.key;
                const disabled = cat.key !== "all" && n === 0;
                return (
                  <button
                    key={cat.key}
                    onClick={() => !disabled && setActive(cat.key)}
                    disabled={disabled}
                    className={cx(
                      "flex items-center gap-2.5 px-2.5 py-2 rounded-md text-[13px] text-left transition-colors",
                      isActive
                        ? "bg-accent-soft text-amber-700 font-medium"
                        : disabled
                          ? "text-ink-4 cursor-not-allowed"
                          : "text-ink-2 hover:text-ink-1 hover:bg-surface-2"
                    )}
                  >
                    {cat.icon}
                    <span className="flex-1 truncate">{cat.label}</span>
                    <span className="text-[11px] font-mono text-ink-4 tabular">{n}</span>
                  </button>
                );
              })}
            </CardBody>
          </Card>

          <div className="flex flex-col gap-4 min-w-0">
            <div className="flex items-center gap-2.5 px-3 py-[7px] bg-surface border border-border rounded-md text-ink-3 text-[13px]">
              <Search className="w-4 h-4" strokeWidth={1.75} />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search title, file path, evidence, fix hint…"
                className="flex-1 bg-transparent outline-none text-ink-1 placeholder:text-ink-4"
              />
              <span className="text-[11px] text-ink-4 font-mono tabular">
                {filtered.length}/{issues.length}
              </span>
            </div>

            {filtered.length === 0 ? (
              <Card>
                <CardBody className="py-12 text-center text-[13px] text-ink-3">
                  No suggestions match your filters.
                </CardBody>
              </Card>
            ) : (
              <ul className="flex flex-col gap-3">
                {filtered.map((i) => (
                  <IssueRow key={i.id} issue={i} onAutofix={() => setSession(i)} />
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      <AnimatePresence>
        {session && <AutofixSession issue={session} onClose={() => setSession(null)} />}
      </AnimatePresence>
    </motion.div>
  );
}

function IssueRow({ issue, onAutofix }: { issue: AIIssue; onAutofix: () => void }) {
  return (
    <li className="flex items-start gap-4 p-4 rounded-lg border border-border hover:border-border-strong hover:bg-surface-2/60 transition-colors">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 text-[14px] text-ink-1">
          <span className="font-medium truncate">{issue.title}</span>
          <span className="text-[12px] text-ink-4 font-mono">{issue.code}</span>
        </div>
        <div className="flex items-center flex-wrap gap-2 mt-1.5 text-[12px] text-ink-3">
          <Chip tone={BUCKET_TONE[issue.bucket]} dot>
            {BUCKET_LABEL[issue.bucket]}
          </Chip>
          <Chip tone={severityTone(issue.severity)} outline>
            {issue.severity}
          </Chip>
          <Chip tone={issue.proposedFix.confident ? "success" : "warning"} outline>
            {issue.proposedFix.confident ? "auto-fixable" : "review required"}
          </Chip>
          <span className="inline-flex items-center gap-1.5">
            <FileText className="w-3 h-3" strokeWidth={1.75} />
            <span className="font-mono truncate max-w-[360px]">{issue.file}</span>
            {issue.line != null && <span className="font-mono text-ink-4">:{issue.line}</span>}
          </span>
        </div>
      </div>
      <Button size="sm" variant="ghost" onClick={onAutofix}>
        <Sparkles className="w-4 h-4 text-amber-700" strokeWidth={1.75} />
        Autofix
      </Button>
    </li>
  );
}

function AutofixSession({ issue, onClose }: { issue: AIIssue; onClose: () => void }) {
  const { repo } = useAnalyzer();
  const toast = useToast();
  const [state, setState] = useState<{
    status: "idle" | "opening" | "opened";
    prUrl?: string;
    prNumber?: number;
    simulated?: boolean;
    errorMessage?: string;
    errorDetail?: string;
  }>({ status: "idle" });
  const [copied, setCopied] = useState(false);

  const annotatedLine = renderAnnotation(
    issue.evidence,
    issue.fixHint ?? issue.title,
    issue.lang
  );
  const newLine = issue.proposedFix.replacement ?? annotatedLine;

  // The backend needs at least a line number OR an evidence string to
  // safely locate the patch. Without either, the PR would fail server-side
  // — disable up front so the user isn't confused.
  const canPatch = issue.line != null || Boolean(issue.evidence);

  const createPr = async () => {
    if (!repo || !canPatch) return;
    setState({ status: "opening" });
    try {
      const res = await githubApi.createAutofixPR({
        owner: repo.full_name.split("/")[0],
        repo: repo.full_name.split("/")[1],
        title: issue.proposedFix.commitMessage,
        body: `MindMirror auto-generated fix for **${issue.title}** (${issue.code}) in \`${issue.file}\`${issue.line != null ? ` at line ${issue.line}` : ""}.\n\n${issue.fixHint ? `Scanner recommendation: ${issue.fixHint}` : ""}`,
        file: issue.file,
        old_line: issue.evidence ?? "",
        new_line: newLine,
        line: issue.line,
      });
      setState({
        status: "opened",
        prUrl: res.pr_url,
        prNumber: res.pr_number,
        simulated: res.simulated,
      });
      toast.push(`PR #${res.pr_number} opened`);
    } catch (e) {
      const err = e as Error & { status?: number; payload?: unknown };
      // The backend forwards GitHub's status + a small JSON payload when
      // the patch can't be located or the user lacks push access. Try to
      // surface the detail string so the user knows what went wrong.
      const payload = err.payload as { detail?: string; error?: string } | undefined;
      const detail =
        payload?.detail ??
        (payload?.error ? friendlyError(payload.error) : undefined) ??
        (typeof err.message === "string" ? err.message : undefined);
      setState({
        status: "idle",
        errorMessage: "Couldn't open the pull-request.",
        errorDetail: detail,
      });
      toast.push("PR creation failed — see the session details.");
      // eslint-disable-next-line no-console
      console.error(e);
    }
  };

  const copyPatch = async () => {
    const text =
      (issue.evidence ? `- ${issue.evidence}\n` : "") +
      `+ ${newLine}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      toast.push("Patch copied.");
      setTimeout(() => setCopied(false), 1600);
    } catch {
      toast.push("Clipboard unavailable.");
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-40 bg-ink-1/30 backdrop-blur-[2px] flex items-start justify-center p-4 pt-12 overflow-y-auto scroll-tame"
      onClick={onClose}
    >
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0, transition: { duration: 0.28, ease: [0.2, 0.8, 0.2, 1] } }}
        exit={{ opacity: 0, y: 6 }}
        className="w-full max-w-[980px] bg-surface border border-border rounded-xl shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Autofix session"
      >
        <div className="px-6 pt-6 pb-3 flex items-start gap-4 flex-wrap">
          <div className="min-w-0 flex-1">
            <div className="text-[13px] text-ink-3">{issue.proposedFix.commitMessage}</div>
            <div className="text-[20px] font-display font-semibold tracking-tight text-ink-1 mt-0.5">
              {issue.title}{" "}
              <span className="text-ink-4 font-mono text-[15px] font-normal">{issue.code}</span>
            </div>
            <div className="flex items-center gap-2 mt-1.5 flex-wrap text-[12px] text-ink-3">
              <Chip tone={BUCKET_TONE[issue.bucket]} dot>
                {BUCKET_LABEL[issue.bucket]}
              </Chip>
              <Chip tone={severityTone(issue.severity)} outline>
                {issue.severity}
              </Chip>
              <Chip tone={issue.proposedFix.confident ? "success" : "warning"} outline>
                {issue.proposedFix.confident ? "auto-fixable" : "review required"}
              </Chip>
              <span className="font-mono text-ink-2">{issue.lang}</span>
            </div>
          </div>

          {state.status !== "opened" ? (
            <Button
              onClick={createPr}
              loading={state.status === "opening"}
              disabled={!canPatch}
              title={
                !canPatch
                  ? "No line number or evidence — the patch can't be located safely"
                  : undefined
              }
            >
              <GitPullRequest className="w-4 h-4" strokeWidth={1.75} />
              Create pull-request
            </Button>
          ) : (
            <a
              href={state.prUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-pill bg-success text-ink-inv text-[13px] font-medium"
            >
              <Check className="w-4 h-4" strokeWidth={1.75} />
              PR #{state.prNumber} opened
              <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.75} />
            </a>
          )}
        </div>

        <div className="px-6 py-3 border-t border-border bg-surface-2/40 flex items-center gap-4 text-[12px] text-ink-3 flex-wrap">
          <span className="inline-flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-amber-700" strokeWidth={1.75} /> Autofix session
          </span>
          <span>
            {issue.line != null ? `1 line · ${issue.file}:${issue.line}` : issue.file}
          </span>
          <span className="ml-auto inline-flex items-center gap-1 text-ink-4">
            <Info className="w-3 h-3" strokeWidth={1.75} />
            A new branch is created on the real repo · this opens a real GitHub PR.
          </span>
        </div>

        {state.errorMessage && (
          <div className="px-6 py-3 border-t border-border bg-danger-soft text-[13px] text-[color:var(--dds-danger-ink)] flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.75} />
            <div className="min-w-0">
              <div className="font-medium">{state.errorMessage}</div>
              {state.errorDetail && (
                <div className="mt-0.5 leading-[1.55] text-[12px] opacity-90">
                  {state.errorDetail}
                </div>
              )}
            </div>
          </div>
        )}

        <div className="px-6 py-5 flex flex-col gap-4">
          <Card>
            <CardHeader
              icon={<FileText className="w-4 h-4" strokeWidth={1.75} />}
              title={<span className="font-mono text-[13px]">{issue.file}</span>}
              subtitle={
                issue.line != null ? `line ${issue.line}` : "line unknown — annotated-comment fallback"
              }
              right={
                <button
                  type="button"
                  onClick={copyPatch}
                  className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-[11px] text-ink-3 hover:text-ink-1 hover:bg-surface-2 transition-colors"
                  aria-label="Copy patch"
                >
                  {copied ? (
                    <>
                      <Check className="w-3 h-3 text-success" strokeWidth={1.75} />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" strokeWidth={1.75} />
                      Copy patch
                    </>
                  )}
                </button>
              }
            />
            <CardBody className="pt-1">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <DiffCol
                  title="before (scanner evidence)"
                  tone="danger"
                  lineNumber={issue.line}
                  text={issue.evidence || "— no evidence captured —"}
                  faded={!issue.evidence}
                />
                <DiffCol
                  title={issue.proposedFix.confident ? "after (deterministic fix)" : "after (review annotation)"}
                  tone="success"
                  lineNumber={issue.line}
                  text={newLine}
                />
              </div>
              {!issue.proposedFix.confident && (
                <div className="mt-3 rounded-md border border-border bg-surface-2 px-3 py-2 flex items-start gap-2 text-[12px] text-ink-2 leading-[1.55]">
                  <Info className="w-3.5 h-3.5 mt-0.5 shrink-0 text-ink-4" strokeWidth={1.75} />
                  <div>
                    We didn't feel safe rewriting this line automatically — the transform depends on
                    code context we don't have. The preview PR annotates the line with the scanner's
                    guidance so reviewers can implement the right fix.
                  </div>
                </div>
              )}
            </CardBody>
          </Card>

          {issue.fixHint && (
            <Card>
              <CardHeader
                icon={<Wand2 className="w-4 h-4" strokeWidth={1.75} />}
                title="Scanner recommendation"
                subtitle="From the risk engine · fix_hint"
              />
              <CardBody className="pt-1 text-[13px] text-ink-2 leading-[1.6]">
                {issue.fixHint}
              </CardBody>
            </Card>
          )}
        </div>

        <div className="px-6 py-4 border-t border-border flex items-center justify-between gap-3">
          <span className="text-[12px] text-ink-3">
            Deterministic fixes are safe to ship. Review-required fixes need a human.
          </span>
          <Button variant="ghost" size="sm" onClick={onClose}>
            <X className="w-4 h-4" strokeWidth={1.75} />
            Close
          </Button>
        </div>
      </motion.div>
    </motion.div>
  );
}

function DiffCol({
  title,
  tone,
  lineNumber,
  text,
  faded = false,
}: {
  title: string;
  tone: "danger" | "success";
  lineNumber: number | null;
  text: string;
  faded?: boolean;
}) {
  return (
    <div>
      <div className="text-[11px] uppercase tracking-wider font-medium mb-1.5 text-ink-3">
        {title}
      </div>
      <pre
        className={cx(
          "text-[12px] font-mono rounded-md px-3 py-2 overflow-x-auto scroll-tame whitespace-pre-wrap leading-[1.55]",
          tone === "danger"
            ? "bg-danger-soft text-[color:var(--dds-danger-ink)]"
            : "bg-success-soft text-[color:var(--dds-success-ink)]",
          faded && "opacity-70 italic"
        )}
      >
        {lineNumber != null && (
          <span className="text-ink-4 select-none pr-3">{lineNumber}</span>
        )}
        {text}
      </pre>
    </div>
  );
}

function friendlyError(code: string): string | undefined {
  switch (code) {
    case "no_write_access":
      return "Your GitHub account doesn't have push access to this repo. Only repos you own or can collaborate on accept auto-fix PRs.";
    case "could_not_locate_line":
      return "The scanner's evidence line wasn't found at the expected location. The file may have changed since the scan — re-run the analysis to get a fresh patch.";
    case "path_is_dir":
      return "The file path resolved to a directory rather than a file.";
    case "binary_or_undecodable_file":
      return "The file isn't UTF-8 text — the autofix only works on source files.";
    case "no_change":
      return "The proposed fix already matches the current line — nothing to change.";
    case "unexpected_encoding":
      return "GitHub returned the file in an unexpected encoding.";
    default:
      return undefined;
  }
}

function StatCard({
  label,
  value,
  tone = "neutral",
  hint,
}: {
  label: string;
  value: number;
  tone?: "success" | "warning" | "danger" | "neutral";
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
      <div className="text-[12px] uppercase tracking-wider text-ink-3 font-medium">
        {label}
      </div>
      <div
        className={`text-[22px] font-display font-semibold tracking-tighter mt-1 tabular ${ink}`}
      >
        {value.toLocaleString()}
      </div>
      {hint && <div className="text-[11px] text-ink-4 mt-0.5">{hint}</div>}
    </Card>
  );
}
