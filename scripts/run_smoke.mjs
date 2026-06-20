#!/usr/bin/env node
// Cross-platform smoke runner — hits the live API with the five seeded scenarios.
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
  console.error("[mindmirror] No virtualenv found. Run `npm run setup` first.");
  process.exit(1);
}

const proc = spawn(python, ["scripts_smoke.py"], {
  cwd: root,
  stdio: "inherit",
  shell: false,
});
proc.on("exit", (code) => process.exit(code ?? 0));
