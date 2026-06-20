import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { api } from "./api";
import { useAuth } from "./auth";
import {
  getToken,
  githubApi,
  type GithubCommitAnalysis,
  type GithubRepo,
  type RepoDeployment,
  type RepoVisualization,
} from "./github";
import type { HistoryEntry } from "./types";

type BlameAuthor = {
  author: string;
  pattern: string;
  occurrences: number;
  weight: number;
};

interface AnalyzerState {
  repo: GithubRepo | null;
  commit: GithubCommitAnalysis | null;
  viz: RepoVisualization | null;
  deployments: RepoDeployment[] | null;
  commitLoading: boolean;
  vizLoading: boolean;
  deploymentsLoading: boolean;
  commitError: string | null;
  vizError: string | null;
  deploymentsError: string | null;
  history: HistoryEntry[];
  roster: BlameAuthor[];
}

interface AnalyzerCtx extends AnalyzerState {
  selectRepo: (repo: GithubRepo) => void;
  clearSelection: () => void;
  refreshSession: () => Promise<void>;
  resetDebt: () => Promise<void>;
}

const Ctx = createContext<AnalyzerCtx | null>(null);

export function useAnalyzer(): AnalyzerCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAnalyzer must be used inside <AnalyzerProvider>");
  return v;
}

export function AnalyzerProvider({ children }: { children: ReactNode }) {
  const { signOut, user } = useAuth();
  const [repo, setRepo] = useState<GithubRepo | null>(null);
  const [commit, setCommit] = useState<GithubCommitAnalysis | null>(null);
  const [viz, setViz] = useState<RepoVisualization | null>(null);
  const [deployments, setDeployments] = useState<RepoDeployment[] | null>(null);
  const [commitLoading, setCommitLoading] = useState(false);
  const [vizLoading, setVizLoading] = useState(false);
  const [deploymentsLoading, setDeploymentsLoading] = useState(false);
  const [commitError, setCommitError] = useState<string | null>(null);
  const [vizError, setVizError] = useState<string | null>(null);
  const [deploymentsError, setDeploymentsError] = useState<string | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [roster, setRoster] = useState<BlameAuthor[]>([]);

  // Monotonic request id — lets us ignore responses from stale repos when
  // the user rapidly switches from A → B while A is still in flight.
  const requestIdRef = useRef(0);

  const refreshSession = useCallback(async () => {
    try {
      const [h, b] = await Promise.all([api.history(), api.blame()]);
      setHistory(h.entries);
      setRoster(b.authors);
    } catch {
      /* best-effort — the page still renders */
    }
  }, []);

  useEffect(() => {
    refreshSession();
  }, [refreshSession]);

  const clearSelection = useCallback(() => {
    // Bump the request id so any in-flight fetch completions short-circuit.
    requestIdRef.current += 1;
    setRepo(null);
    setCommit(null);
    setViz(null);
    setDeployments(null);
    setCommitError(null);
    setVizError(null);
    setDeploymentsError(null);
    setCommitLoading(false);
    setVizLoading(false);
    setDeploymentsLoading(false);
  }, []);

  // When the user signs out, drop every selection-tied bit of state so
  // Overview doesn't keep rendering the previous account's repo.
  useEffect(() => {
    if (!user) clearSelection();
  }, [user, clearSelection]);

  const selectRepo = useCallback(
    (r: GithubRepo) => {
      const token = getToken();
      if (!token) return;

      const reqId = ++requestIdRef.current;
      setRepo(r);
      setCommit(null);
      setViz(null);
      setDeployments(null);
      setCommitError(null);
      setVizError(null);
      setDeploymentsError(null);
      setCommitLoading(true);
      setVizLoading(true);
      setDeploymentsLoading(true);
      window.dispatchEvent(new Event("mindmirror:analyze-start"));

      const [owner, name] = r.full_name.split("/");

      githubApi
        .analyzeCommit(token, owner, name)
        .then((res) => {
          if (requestIdRef.current !== reqId) return; // superseded
          setCommit(res);
          return refreshSession();
        })
        .catch((e: Error & { status?: number }) => {
          if (requestIdRef.current !== reqId) return;
          if (e.status === 401) {
            signOut();
            return;
          }
          setCommitError(e.message || "Commit analysis failed.");
        })
        .finally(() => {
          if (requestIdRef.current !== reqId) return;
          setCommitLoading(false);
          window.dispatchEvent(new Event("mindmirror:analyze-end"));
        });

      githubApi
        .visualizeRepo(token, owner, name)
        .then((res) => {
          if (requestIdRef.current !== reqId) return;
          setViz(res);
        })
        .catch((e: Error & { status?: number }) => {
          if (requestIdRef.current !== reqId) return;
          if (e.status === 401) {
            signOut();
            return;
          }
          setVizError(e.message || "Repo visualization failed.");
        })
        .finally(() => {
          if (requestIdRef.current !== reqId) return;
          setVizLoading(false);
        });

      githubApi
        .deployments(token, owner, name)
        .then((res) => {
          if (requestIdRef.current !== reqId) return;
          setDeployments(res.deployments);
        })
        .catch((e: Error & { status?: number }) => {
          if (requestIdRef.current !== reqId) return;
          if (e.status === 401) {
            signOut();
            return;
          }
          // 404 on /deployments is normal for repos that have never
          // deployed anything — treat as empty list rather than error.
          if (e.status === 404) {
            setDeployments([]);
            return;
          }
          setDeploymentsError(e.message || "Couldn't load deployments.");
        })
        .finally(() => {
          if (requestIdRef.current !== reqId) return;
          setDeploymentsLoading(false);
        });
    },
    [refreshSession, signOut]
  );

  const resetDebt = useCallback(async () => {
    await api.resetDebt(28);
    await refreshSession();
  }, [refreshSession]);

  const value = useMemo<AnalyzerCtx>(
    () => ({
      repo,
      commit,
      viz,
      deployments,
      commitLoading,
      vizLoading,
      deploymentsLoading,
      commitError,
      vizError,
      deploymentsError,
      history,
      roster,
      selectRepo,
      clearSelection,
      refreshSession,
      resetDebt,
    }),
    [
      repo,
      commit,
      viz,
      deployments,
      commitLoading,
      vizLoading,
      deploymentsLoading,
      commitError,
      vizError,
      deploymentsError,
      history,
      roster,
      selectRepo,
      clearSelection,
      refreshSession,
      resetDebt,
    ]
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
