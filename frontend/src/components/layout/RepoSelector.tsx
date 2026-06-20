import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Github, Lock, Search, Sparkles } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { useAnalyzer } from "@/lib/analyzerStore";
import type { GithubRepo } from "@/lib/github";
import { cx } from "@/lib/format";

/** Topbar dropdown: quick-pick a repo. Picking one pushes it into the shared
 *  analyzer store so every tab (Overview, Flow graph, Analysis, …) can read
 *  from one source of truth. */
export function RepoSelector() {
  const { user, repos, githubEnabled, signIn, status } = useAuth();
  const { repo: selected, selectRepo, commitLoading, vizLoading } = useAnalyzer();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const busy = commitLoading || vizLoading;
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onClick);
    window.addEventListener("keydown", onKey);
    // give the search input focus when the menu opens
    requestAnimationFrame(() => inputRef.current?.focus());
    return () => {
      window.removeEventListener("mousedown", onClick);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const filtered = useMemo<GithubRepo[]>(() => {
    if (!repos) return [];
    const q = query.trim().toLowerCase();
    if (!q) return repos;
    return repos.filter(
      (r) =>
        r.full_name.toLowerCase().includes(q) ||
        (r.description || "").toLowerCase().includes(q) ||
        (r.language || "").toLowerCase().includes(q)
    );
  }, [repos, query]);

  // Not configured on the backend — surface nothing; sign-in CTAs live elsewhere.
  if (!githubEnabled) return null;

  if (!user) {
    return (
      <button
        type="button"
        onClick={signIn}
        disabled={status === "awaiting_device" || status === "polling"}
        className="flex items-center gap-2 px-3 py-1.5 rounded-pill bg-ink-1 text-ink-inv text-[13px] font-medium hover:bg-ink-2 disabled:opacity-60 transition-colors"
      >
        <Github className="w-4 h-4" strokeWidth={1.75} />
        {status === "awaiting_device" || status === "polling"
          ? "Signing in…"
          : "Sign in with GitHub"}
      </button>
    );
  }

  const pickRepo = (r: GithubRepo) => {
    selectRepo(r);
    setOpen(false);
    setQuery("");
  };

  const label = selected ? selected.full_name : "Select a repository";

  return (
    <div className="relative max-w-[360px]" ref={rootRef}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={cx(
          "flex items-center gap-2 w-full px-3 py-2 rounded-md border text-[13px] transition-colors",
          open
            ? "border-amber-400 bg-accent-soft"
            : "border-border bg-surface hover:bg-surface-2"
        )}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={busy}
      >
        {busy ? (
          <Sparkles className="w-4 h-4 text-amber-700 animate-pulse shrink-0" strokeWidth={1.75} />
        ) : (
          <Github className="w-4 h-4 text-ink-3 shrink-0" strokeWidth={1.75} />
        )}
        <span
          className={cx(
            "min-w-0 flex-1 text-left truncate font-mono",
            selected ? "text-ink-1" : "text-ink-3"
          )}
        >
          {busy ? "Analyzing latest commit…" : label}
        </span>
        <ChevronDown
          className={cx(
            "w-3.5 h-3.5 text-ink-3 transition-transform shrink-0",
            open && "rotate-180"
          )}
          strokeWidth={1.75}
        />
      </button>

      {open && (
        <div
          role="listbox"
          className="absolute z-40 left-0 right-0 mt-2 rounded-xl bg-surface border border-border shadow-xl overflow-hidden"
        >
          <div className="flex items-center gap-2 px-3 py-2 border-b border-border">
            <Search className="w-3.5 h-3.5 text-ink-3 shrink-0" strokeWidth={1.75} />
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search your repositories…"
              className="flex-1 bg-transparent outline-none text-[13px] text-ink-1 placeholder:text-ink-4"
            />
            {repos && (
              <span className="text-[11px] text-ink-4 font-mono tabular">
                {filtered.length}/{repos.length}
              </span>
            )}
          </div>

          <div className="max-h-[320px] overflow-y-auto scroll-tame">
            {!repos && (
              <div className="px-3 py-6 text-center text-[13px] text-ink-3">
                Loading repositories…
              </div>
            )}
            {repos && filtered.length === 0 && (
              <div className="px-3 py-6 text-center text-[13px] text-ink-3">
                {query ? "No repos match that search." : "No repos found on your account."}
              </div>
            )}
            {repos && filtered.length > 0 && (
              <ul className="p-1">
                {filtered.map((r) => (
                  <li key={r.id}>
                    <button
                      type="button"
                      onClick={() => pickRepo(r)}
                      className="w-full text-left flex items-center gap-2 px-2.5 py-2 rounded-md hover:bg-surface-2"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-[13px] font-medium text-ink-1 truncate">
                            {r.full_name}
                          </span>
                          {r.private && (
                            <Lock className="w-3 h-3 text-ink-4 shrink-0" strokeWidth={1.75} />
                          )}
                        </div>
                        {r.description && (
                          <div className="text-[11px] text-ink-3 truncate mt-0.5">
                            {r.description}
                          </div>
                        )}
                      </div>
                      {r.language && (
                        <span className="text-[11px] text-ink-4 font-mono shrink-0">
                          {r.language}
                        </span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
