import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { Github } from "lucide-react";
import { Logo } from "@/components/brand/Logo";
import { Button } from "@/components/ui/Button";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { UserMenu } from "@/components/auth/UserMenu";
import { useAuth } from "@/lib/auth";

export function MarketingNav() {
  const [scrolled, setScrolled] = useState(false);
  const loc = useLocation();
  const { status, githubEnabled, signIn, user } = useAuth();
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [loc.pathname]);

  return (
    <nav
      className={`sticky top-0 z-40 backdrop-blur-xl transition-colors duration-base ease-out-dds
      ${scrolled ? "border-b border-border" : "border-b border-transparent"}
      bg-canvas/75`}
    >
      <div className="max-w-marketing mx-auto px-8 h-16 flex items-center gap-8">
        <Link to="/" className="focus:outline-none">
          <Logo />
        </Link>
        <div className="hidden md:flex gap-1">
          <a href="#features" className="px-3 py-2 rounded-md text-sm text-ink-2 hover:text-ink-1 hover:bg-surface-2 transition-colors">
            Product
          </a>
          <a href="#how-it-works" className="px-3 py-2 rounded-md text-sm text-ink-2 hover:text-ink-1 hover:bg-surface-2 transition-colors">
            How it works
          </a>
          <a href="#scenarios" className="px-3 py-2 rounded-md text-sm text-ink-2 hover:text-ink-1 hover:bg-surface-2 transition-colors">
            Demos
          </a>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <ThemeToggle />
          {user ? (
            <UserMenu variant="nav" />
          ) : githubEnabled ? (
            <Button
              size="sm"
              onClick={signIn}
              loading={status === "awaiting_device" || status === "polling"}
            >
              <Github className="w-4 h-4" strokeWidth={1.75} />
              Sign in with GitHub
            </Button>
          ) : null}
        </div>
      </div>
    </nav>
  );
}
