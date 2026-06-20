import type { ReactNode } from "react";
import { AppSidebar } from "./AppSidebar";
import { AppTopbar } from "./AppTopbar";

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="grid grid-cols-[248px_1fr] min-h-screen bg-canvas">
      <AppSidebar />
      <main className="flex flex-col min-w-0">
        <AppTopbar />
        <div className="flex-1 min-w-0">{children}</div>
      </main>
    </div>
  );
}
