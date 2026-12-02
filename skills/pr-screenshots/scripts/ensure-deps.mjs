import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const scriptsDir = import.meta.dirname;

export function ensureDeps() {
  const isInstalled = ["sharp", "pixelmatch"].every((name) =>
    fs.existsSync(path.join(scriptsDir, "node_modules", name)),
  );
  if (isInstalled) {
    return;
  }
  console.error("pr-screenshots: installing sharp + pixelmatch (first run)…");
  execFileSync(
    "npm",
    ["install", "--no-audit", "--no-fund", "--no-package-lock", "--silent"],
    { cwd: scriptsDir, stdio: ["ignore", "ignore", "inherit"] },
  );
}
