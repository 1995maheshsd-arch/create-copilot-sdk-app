// Helpers for VS Code mode: find the `code` command, install the bridge extension,
// open the project in VS Code and talk to the bridge's local API.

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const isWin = process.platform === "win32";

export const BRIDGE_DIR = path.join(ROOT, "vscode-bridge");
export const BRIDGE_VSIX = path.join(BRIDGE_DIR, "copilot-poc-bridge.vsix");
const bridgePkg = JSON.parse(fs.readFileSync(path.join(BRIDGE_DIR, "package.json"), "utf8"));
export const BRIDGE_ID = `${bridgePkg.publisher}.${bridgePkg.name}`;
export const BRIDGE_VERSION = bridgePkg.version;

/** Runs the VS Code CLI. On Windows `code` is a .cmd file, which needs a shell (and quoting). */
function runCode(codePath, args, { inherit = false } = {}) {
  const useShell = isWin && /\.(cmd|bat)$/i.test(codePath);
  const q = (s) => (useShell && /[\s&()]/.test(s) ? `"${s}"` : s);
  return spawnSync(useShell ? q(codePath) : codePath, args.map(q), {
    encoding: "utf8",
    shell: useShell,
    stdio: inherit ? "inherit" : "pipe",
    timeout: 120_000,
  });
}

/** Finds VS Code's command-line tool, even when it isn't on PATH. */
export function findCodeCli() {
  const names = isWin ? ["code.cmd", "code-insiders.cmd"] : ["code", "code-insiders"];
  for (const name of names) {
    const r = spawnSync(isWin ? "where" : "which", [name], { encoding: "utf8" });
    const hit = r.status === 0 && r.stdout.split(/\r?\n/).find(Boolean);
    if (hit) return hit.trim();
  }
  const home = os.homedir();
  const candidates = isWin
    ? [
        path.join(process.env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "Programs", "Microsoft VS Code", "bin", "code.cmd"),
        path.join(process.env.ProgramFiles || "C:\\Program Files", "Microsoft VS Code", "bin", "code.cmd"),
        path.join(process.env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "Programs", "Microsoft VS Code Insiders", "bin", "code-insiders.cmd"),
      ]
    : process.platform === "darwin"
      ? [
          "/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code",
          path.join(home, "Applications", "Visual Studio Code.app", "Contents", "Resources", "app", "bin", "code"),
          "/Applications/Visual Studio Code - Insiders.app/Contents/Resources/app/bin/code-insiders",
        ]
      : ["/usr/bin/code", "/usr/share/code/bin/code", "/snap/bin/code", "/usr/bin/code-insiders"];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

/** Is the bridge extension (this version) installed? */
export function bridgeInstalled(codePath) {
  const r = runCode(codePath, ["--list-extensions", "--show-versions"]);
  if (r.status !== 0) return false;
  return r.stdout.toLowerCase().split(/\r?\n/).includes(`${BRIDGE_ID}@${BRIDGE_VERSION}`.toLowerCase());
}

/** Installs (or updates) the bridge extension from the bundled .vsix. */
export function installBridge(codePath) {
  const r = runCode(codePath, ["--install-extension", BRIDGE_VSIX, "--force"]);
  return { ok: r.status === 0, output: `${r.stdout || ""}${r.stderr || ""}`.trim() };
}

/** Opens the project folder in VS Code (the bridge starts there automatically). */
export function openInVSCode(codePath, folder = ROOT) {
  const useShell = isWin && /\.(cmd|bat)$/i.test(codePath);
  const q = (s) => (useShell && /[\s&()]/.test(s) ? `"${s}"` : s);
  const child = spawn(useShell ? q(codePath) : codePath, [q(folder)], { shell: useShell, stdio: "ignore", detached: true });
  child.on("error", () => {});
  child.unref();
}

/** The bridge's /api/health, or null if nothing answers on that port. */
export async function apiHealth(port, { timeoutMs = 2500 } = {}) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(timeoutMs) });
    return await r.json();
  } catch {
    return null;
  }
}

/** Polls until `test(health)` is true or the time runs out. Returns the last health. */
export async function waitForHealth(port, test, { timeoutMs = 120_000, everyMs = 1500, onTick } = {}) {
  const end = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < end) {
    last = await apiHealth(port);
    if (test(last)) return last;
    onTick?.(last);
    await new Promise((r) => setTimeout(r, everyMs));
  }
  return last;
}

/** Saves KEY=value in the project's .env (creates it from .env.example if needed). */
export function saveEnvSetting(key, value) {
  const envPath = path.join(ROOT, ".env");
  const examplePath = path.join(ROOT, ".env.example");
  let text = fs.existsSync(envPath) ? fs.readFileSync(envPath, "utf8") : fs.existsSync(examplePath) ? fs.readFileSync(examplePath, "utf8") : "";
  const line = `${key}=${value}`;
  const re = new RegExp(`^\\s*#?\\s*${key}=.*$`, "m");
  text = re.test(text) ? text.replace(re, line) : `${text.replace(/\s*$/, "\n")}${line}\n`;
  fs.writeFileSync(envPath, text);
  process.env[key] = value;
}
