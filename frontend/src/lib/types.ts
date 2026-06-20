export type Action =
  | "BLOCK_BUILD"
  | "ALERT_TEAM"
  | "SUGGEST_FIX"
  | "QUARANTINE"
  | "AUTO_FIX"
  | "PASS"
  | "NEGOTIATE_WINDOW"
  | "STAGED_DEPLOY";

export type Severity = "critical" | "high" | "medium" | "low" | "info";
export type RiskLevel = Severity | "safe" | "dead";

export interface Vulnerability {
  id: string;
  title: string;
  severity: Severity;
  line: number;
  evidence: string;
  category: string;
  fix_hint?: string;
}

export interface RiskReport {
  risk_score: number;
  vulnerabilities: Vulnerability[];
  exposed_secrets: boolean;
  vuln_type: string;
  severity: Severity;
  summary: string;
}

export interface GraphNode {
  id: string;
  name: string;
  kind: string;
  risk: RiskLevel;
  line?: number | null;
  layers: string[];
  detail: string;
  data_sensitivity: string[];
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  tainted: boolean;
  label?: string | null;
  layer: string;
}

export interface FlowGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
  taint_sources: string[];
  dead_functions: string[];
  dependency_cves: Array<Record<string, unknown>>;
  privilege_gaps: string[];
  data_sensitivity: string[];
  explanation: string;
}

export interface BlastRadius {
  user_impact_pct: number;
  affected_services: string[];
  downstream_services: string[];
  recovery_minutes: number;
  data_at_risk: Array<{ service: string; category: string; estimated_records: number }>;
  narrative: string;
}

export interface BlameIntel {
  occurrences: number;
  weight: number;
  pattern: string;
  history: Array<{ timestamp: string; action: Action; vuln_type: string; branch: string }>;
}

export interface AgentDecision {
  action: Action;
  confidence: number;
  reasoning: string;
  time_ms: number;
  model?: string | null;
}

export interface DebateTurn {
  agent: "RL" | "LLM" | "ARBITER";
  argument: string;
  confidence: number;
}

export interface DebateResult {
  conflict: boolean;
  transcript: DebateTurn[];
  winner: "RL" | "LLM" | "CONSENSUS";
  final_action: Action;
  final_confidence: number;
}

export interface CanaryPhase {
  name: string;
  traffic_pct: number;
  duration_min: number;
  health_checks: string[];
}

export interface DeploymentWindow {
  mode: "tight" | "comfortable";
  action: Action;
  hours_available: number;
  window_start: string | null;
  canary_plan: CanaryPhase[];
  fix_complexity: "simple" | "environment" | "refactor" | "dependency" | "none";
  fix_preview: string | null;
  reasoning: string;
}

export interface RollbackPlan {
  git_command: string;
  recovery_minutes: number;
  steps: string[];
  health_checks: string[];
  notify_channels: string[];
  affected_services: string[];
}

export interface DebtState {
  score: number;
  delta: number;
  requires_human: boolean;
  threshold: number;
  rolling_30d: number[];
}

export interface HistoryEntry {
  timestamp: string;
  action: Action;
  author: string;
  branch: string;
  risk_score: number;
  scenario_id: string | null;
  summary: string;
}

export interface AnalyzeResponse {
  id: string;
  risk: RiskReport;
  graph: FlowGraph;
  blast: BlastRadius;
  blame: BlameIntel;
  rl: AgentDecision;
  llm: AgentDecision;
  debate: DebateResult;
  final_action: Action;
  window: DeploymentWindow;
  rollback: RollbackPlan;
  debt: DebtState;
  history_entry: HistoryEntry;
  took_ms: number;
  llm_provider: string;
}

export interface Scenario {
  id: string;
  order: number;
  title: string;
  summary: string;
  severity: Severity;
  expected_action: Action;
  code: string;
  author: string;
  branch: string;
  repo: string;
  push_time_offset_min: number;
  deadline_offset_min: number;
}
