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
import {
  clearToken,
  getToken,
  githubApi,
  setToken,
  type GithubDeviceCode,
  type GithubRepo,
  type GithubUser,
} from "./github";
import { api } from "./api";

export type AuthStatus =
  | "idle"
  | "awaiting_device"
  | "polling"
  | "signed_in"
  | "error";

interface AuthContextValue {
  githubEnabled: boolean;
  status: AuthStatus;
  user: GithubUser | null;
  repos: GithubRepo[] | null;
  deviceCode: GithubDeviceCode | null;
  errorMessage: string | null;
  signIn: () => Promise<void>;
  signOut: () => void;
  cancelDeviceFlow: () => void;
  reloadRepos: () => Promise<void>;
}

const AuthCtx = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const v = useContext(AuthCtx);
  if (!v) throw new Error("useAuth must be used inside <AuthProvider>");
  return v;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [githubEnabled, setGithubEnabled] = useState<boolean>(false);
  const [status, setStatus] = useState<AuthStatus>("idle");
  const [user, setUser] = useState<GithubUser | null>(null);
  const [repos, setRepos] = useState<GithubRepo[] | null>(null);
  const [deviceCode, setDeviceCode] = useState<GithubDeviceCode | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // keep a stable ref to the polling timer so we can cancel
  const pollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const expiryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimers = () => {
    if (pollTimer.current) {
      clearTimeout(pollTimer.current);
      pollTimer.current = null;
    }
    if (expiryTimer.current) {
      clearTimeout(expiryTimer.current);
      expiryTimer.current = null;
    }
  };

  // On mount: probe /api/health for github_enabled, and if a token is in
  // localStorage, validate it against /api/github/user.
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const h = await api.health();
        if (!mounted) return;
        setGithubEnabled(Boolean(h.github_enabled));
      } catch {
        /* backend down: show disabled */
      }
      const token = getToken();
      if (!token) return;
      try {
        const u = await githubApi.user(token);
        if (!mounted) return;
        setUser(u);
        setStatus("signed_in");
        // Repo list fetched lazily on first render of the repo picker,
        // but we prefetch here so the UI is instant.
        const { repos: rs } = await githubApi.repos(token);
        if (!mounted) return;
        setRepos(rs);
      } catch {
        // Token rejected — clear it and fall back to anonymous.
        clearToken();
      }
    })();
    return () => {
      mounted = false;
      clearTimers();
    };
  }, []);

  const signOut = useCallback(() => {
    clearTimers();
    clearToken();
    setUser(null);
    setRepos(null);
    setDeviceCode(null);
    setErrorMessage(null);
    setStatus("idle");
  }, []);

  const cancelDeviceFlow = useCallback(() => {
    clearTimers();
    setDeviceCode(null);
    setErrorMessage(null);
    setStatus(user ? "signed_in" : "idle");
  }, [user]);

  const reloadRepos = useCallback(async () => {
    const token = getToken();
    if (!token) return;
    try {
      const { repos: rs } = await githubApi.repos(token);
      setRepos(rs);
    } catch (e) {
      const err = e as Error & { status?: number };
      if (err.status === 401) {
        signOut();
      }
    }
  }, [signOut]);

  // One poll iteration. Schedules the next one if the flow is still pending.
  const scheduleNextPoll = useCallback(
    (dc: GithubDeviceCode, intervalSec: number) => {
      pollTimer.current = setTimeout(async () => {
        try {
          const r = await githubApi.pollToken(dc.device_code);
          if (r.status === "success" && r.access_token) {
            clearTimers();
            setToken(r.access_token);
            const u = await githubApi.user(r.access_token);
            setUser(u);
            setStatus("signed_in");
            setDeviceCode(null);
            setErrorMessage(null);
            try {
              const { repos: rs } = await githubApi.repos(r.access_token);
              setRepos(rs);
            } catch {
              /* non-fatal: user can retry */
            }
            return;
          }
          if (r.status === "pending") {
            scheduleNextPoll(dc, r.interval ?? intervalSec);
            return;
          }
          if (r.status === "slow_down") {
            scheduleNextPoll(dc, Math.max(intervalSec + 5, r.interval ?? intervalSec));
            return;
          }
          if (r.status === "denied") {
            clearTimers();
            setStatus("error");
            setErrorMessage(r.message ?? "Authorization cancelled on GitHub.");
            return;
          }
          if (r.status === "expired") {
            clearTimers();
            setStatus("error");
            setErrorMessage(r.message ?? "Device code expired — try again.");
            return;
          }
          // error or unknown — retry once more after a brief backoff
          scheduleNextPoll(dc, intervalSec);
        } catch {
          scheduleNextPoll(dc, intervalSec);
        }
      }, Math.max(2, intervalSec) * 1000);
    },
    []
  );

  const signIn = useCallback(async () => {
    if (!githubEnabled) {
      setErrorMessage(
        "GitHub sign-in isn't configured. Set GITHUB_CLIENT_ID in .env and restart the backend."
      );
      setStatus("error");
      return;
    }
    clearTimers();
    setErrorMessage(null);
    setStatus("awaiting_device");
    try {
      const dc = await githubApi.deviceCode();
      setDeviceCode(dc);
      setStatus("polling");
      // Expire the whole flow when GitHub says the code is no good anymore.
      expiryTimer.current = setTimeout(() => {
        clearTimers();
        setDeviceCode(null);
        setStatus("error");
        setErrorMessage("Device code expired — try again.");
      }, dc.expires_in * 1000);
      scheduleNextPoll(dc, dc.interval);
    } catch (e) {
      setStatus("error");
      setErrorMessage((e as Error).message || "Could not start GitHub sign-in.");
    }
  }, [githubEnabled, scheduleNextPoll]);

  const value = useMemo<AuthContextValue>(
    () => ({
      githubEnabled,
      status,
      user,
      repos,
      deviceCode,
      errorMessage,
      signIn,
      signOut,
      cancelDeviceFlow,
      reloadRepos,
    }),
    [githubEnabled, status, user, repos, deviceCode, errorMessage, signIn, signOut, cancelDeviceFlow, reloadRepos]
  );

  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}
