import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";

import { Button } from "@/components/ui/Button";

type Theme = "light" | "dark";

function readTheme(): Theme {
  return document.documentElement.getAttribute("data-theme") === "dark"
    ? "dark"
    : "light";
}

export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(() => readTheme());

  useEffect(() => {
    if (theme === "dark") {
      document.documentElement.setAttribute("data-theme", "dark");
      localStorage.setItem("dds-theme", "dark");
    } else {
      document.documentElement.removeAttribute("data-theme");
      localStorage.setItem("dds-theme", "light");
    }
  }, [theme]);

  // Keep other mounted toggles in sync if the attribute changes elsewhere.
  useEffect(() => {
    const obs = new MutationObserver(() => setTheme(readTheme()));
    obs.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    return () => obs.disconnect();
  }, []);

  const next: Theme = theme === "light" ? "dark" : "light";

  return (
    <Button
      variant="secondary"
      size="sm"
      className="px-2.5"
      onClick={() => setTheme(next)}
      title={next === "dark" ? "Switch to dark" : "Switch to light"}
      aria-label={next === "dark" ? "Switch to dark mode" : "Switch to light mode"}
    >
      {theme === "light" ? (
        <Moon className="w-4 h-4" strokeWidth={1.75} />
      ) : (
        <Sun className="w-4 h-4" strokeWidth={1.75} />
      )}
    </Button>
  );
}
