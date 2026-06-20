#!/usr/bin/env node
// Cross-platform setup — creates .venv, installs backend requirements,
// then installs frontend deps. Uses whichever system python is first on PATH.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { platform } from "node:os";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const isWin = platform() === "win32";
const venvDir = resolve(root, ".venv");
const venvPython = resolve(
  venvDir,
  isWin ? "Scripts\\python.exe" : "bin/python"
);

function run(cmd, args, opts = {}) {
  console.log(`\n$ ${cmd} ${args.join(" ")}`);
  const r = spawnSync(cmd, args, { cwd: root, stdio: "inherit", shell: false, ...opts });
  if (r.status !== 0) {
    console.error(`\n[mindmirror] Failed: ${cmd} ${args.join(" ")}`);
    process.exit(r.status ?? 1);
  }
}

// Try common python launcher names. On Windows `py -3` is usually available.
const systemPy = isWin
  ? ["py", "-3"]
  : ["python3"];

if (!existsSync(venvPython)) {
  console.log("[mindmirror] Creating virtualenv at .venv/ …");
  run(systemPy[0], [...systemPy.slice(1), "-m", "venv", ".venv"]);
}

console.log("[mindmirror] Installing backend dependencies …");
run(venvPython, ["-m", "pip", "install", "--upgrade", "pip", "--quiet"]);
run(venvPython, ["-m", "pip", "install", "-r", "backend/requirements.txt", "--quiet"]);

console.log("[mindmirror] Installing frontend dependencies …");
run(isWin ? "npm.cmd" : "npm", ["--prefix", "frontend", "install"]);

console.log("\n[mindmirror] Setup complete. Run `npm run dev` to start.");
