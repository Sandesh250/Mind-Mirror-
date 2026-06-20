import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Logo } from "@/components/brand/Logo";
import { cx } from "@/lib/format";
import { useAuth } from "@/lib/auth";
import { UserMenu } from "@/components/auth/UserMenu";
import { Button } from "@/components/ui/Button";
import {
  Bug,
  Github,
  History,
  LayoutDashboard,
  Network,
  Rocket,
  Scale,
  Shield,
  ShieldAlert,
  Wand2,
  type LucideIcon,
} from "lucide-react";

type NavItem = {
  icon: LucideIcon;
  label: string;
  hash: string;
  hint?: string;
};

const DASHBOARD_NAV: NavItem[] = [
  { icon: LayoutDashboard, label: "Overview", hash: "#overview", hint: "Repo stats and blast radius" },
  { icon: Network, label: "Flow graph", hash: "#flow", hint: "Architecture map coloured by severity" },
  { icon: Scale, label: "Analysis", hash: "#analysis", hint: "Latest commit · agents and debate" },
  { icon: Rocket, label: "Deployment", hash: "#deployment", hint: "Window plan + pre-armed rollback" },
  { icon: History, label: "History", hash: "#history", hint: "Decision log for this session" },
];

const REPORTS_NAV: NavItem[] = [
  { icon: Shield, label: "Security report", hash: "#security", hint: "Issues, CVEs, secrets, SBOMs" },
  { icon: Bug, label: "Code quality", hash: "#quality", hint: "Antipatterns, bugs, complexity, duplication" },
  { icon: Wand2, label: "Auto AI suggestions", hash: "#autofix", hint: "AI-generated fixes + pull-request" },
  { icon: ShieldAlert, label: "AI exploitation", hash: "#exploit", hint: "Run a custom security prompt on the repo" },
];

function useCurrentHash() {
  const [hash, setHash] = useState<string>(() =>
    typeof window !== "undefined" ? window.location.hash || "#overview" : "#overview"
  );
  useEffect(() => {
    const sync = () => setHash(window.location.hash || "#overview");
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  return hash;
}

function goToTab(hash: string) {
  if (typeof window === "undefined") return;
  if (window.location.hash === hash) return;
  history.replaceState(null, "", hash);
  window.dispatchEvent(new Event("hashchange"));
  window.scrollTo({ top: 0, behavior: "smooth" });
}

export function AppSidebar() {
  const current = useCurrentHash();
  const { user, signIn, status } = useAuth();

  return (
    <aside className="w-[248px] shrink-0 bg-surface border-r border-border flex flex-col gap-1 p-[14px] min-h-screen">
      <Link to="/" className="flex items-center gap-2.5 px-2 pt-1 pb-4 focus:outline-none">
        <Logo />
      </Link>

      <Section label="Dashboard" />
      {DASHBOARD_NAV.map((it) => (
        <SidebarItem key={it.hash} item={it} active={current === it.hash} onClick={goToTab} />
      ))}

      <Section label="Reports" />
      {REPORTS_NAV.map((it) => (
        <SidebarItem key={it.hash} item={it} active={current === it.hash} onClick={goToTab} />
      ))}

      <div className="mt-auto pt-3">
        {user ? (
          <UserMenu variant="sidebar" />
        ) : (
          <div className="flex flex-col gap-2 p-2.5 border border-border rounded-xl">
            <div className="text-[12px] text-ink-3 leading-[1.5]">
              Sign in to analyze your own repos.
            </div>
            <Button
              size="sm"
              onClick={signIn}
              loading={status === "awaiting_device" || status === "polling"}
              className="justify-center"
            >
              <Github className="w-4 h-4" strokeWidth={1.75} />
              Sign in with GitHub
            </Button>
          </div>
        )}
      </div>
    </aside>
  );
}

function Section({ label, className }: { label: string; className?: string }) {
  return (
    <div
      className={cx(
        "text-[11px] tracking-wider uppercase text-ink-4 px-2.5 pt-3 pb-1.5 font-medium",
        className
      )}
    >
      {label}
    </div>
  );
}

function SidebarItem({
  item,
  active,
  onClick,
}: {
  item: NavItem;
  active: boolean;
  onClick: (hash: string) => void;
}) {
  const Icon = item.icon;
  return (
    <a
      href={item.hash}
      onClick={(e) => {
        e.preventDefault();
        onClick(item.hash);
      }}
      title={item.hint}
      className={cx(
        "flex items-center gap-2.5 px-2.5 py-2 rounded-md text-[14px] transition-colors duration-[160ms] ease-out-dds",
        active
          ? "bg-accent-soft text-amber-700 dark:text-amber-300 font-medium"
          : "text-ink-2 hover:text-ink-1 hover:bg-surface-2"
      )}
    >
      <Icon className="w-4 h-4 shrink-0" strokeWidth={1.75} />
      <span className="truncate flex-1">{item.label}</span>
    </a>
  );
}

