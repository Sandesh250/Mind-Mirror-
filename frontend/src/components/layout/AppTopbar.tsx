import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { RepoSelector } from "./RepoSelector";

export function AppTopbar() {
  return (
    <div className="h-16 flex items-center gap-3 px-8 border-b border-border bg-canvas">
      <div className="flex-1 min-w-0">
        <RepoSelector />
      </div>

      <ThemeToggle />
    </div>
  );
}
