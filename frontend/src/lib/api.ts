import type { AnalyzeResponse, DebtState, HistoryEntry, Scenario } from "./types";

async function json<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => res.statusText);
    throw new Error(`${res.status} ${text}`);
  }
  return res.json();
}

export interface AnalyzeRequest {
  code: string;
  author: string;
  branch: string;
  repo?: string;
  push_time?: string;
  deadline?: string;
  scenario_id?: string;
}

export const api = {
  health: () =>
    json<{
      status: string;
      llm_enabled: boolean;
      llm_provider: string;
      github_enabled?: boolean;
    }>("/api/health"),
  scenarios: () => json<{ scenarios: Scenario[] }>("/api/scenarios"),
  analyze: (body: AnalyzeRequest) =>
    json<AnalyzeResponse>("/api/analyze", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  debt: () => json<DebtState>("/api/debt"),
  resetDebt: (to = 28) =>
    json<DebtState>("/api/debt/reset", { method: "POST", body: JSON.stringify({ to }) }),
  blame: () =>
    json<{ authors: Array<{ author: string; pattern: string; occurrences: number; weight: number }> }>(
      "/api/blame"
    ),
  history: () => json<{ entries: HistoryEntry[] }>("/api/history"),
  clearHistory: () => json<{ ok: boolean }>("/api/history/clear", { method: "POST" }),
};
