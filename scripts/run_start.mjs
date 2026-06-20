#!/usr/bin/env node
// Production launcher — runs uvicorn without --reload, binding 0.0.0.0 so
// the process is reachable from the local network. Picks the venv python
// with the correct path separator for the host OS.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { platform } from "node:os";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const isWin = platform() === "win32";
const candidates = isWin
  ? [".venv\\Scripts\\python.exe", ".venv/Scripts/python.exe"]
  : [".venv/bin/python", ".venv/bin/python3"];

let python = null;
for (const c of candidates) {
  const abs = resolve(root, c);
  if (existsSync(abs)) {
    python = abs;
    break;
  }
}

if (!python) {
  console.error(
    "\n[mindmirror] No virtualenv found at .venv/. Run `npm run setup` first.\n"
  );
  process.exit(1);
}

const port = process.env.PORT || "8000";
const args = [
  "-m",
  "uvicorn",
  "backend.main:app",
  "--host",
  "0.0.0.0",
  "--port",
  port,
];

const proc = spawn(python, args, { cwd: root, stdio: "inherit", shell: false });
proc.on("exit", (code) => process.exit(code ?? 0));
process.on("SIGINT", () => proc.kill("SIGINT"));
process.on("SIGTERM", () => proc.kill("SIGTERM"));
