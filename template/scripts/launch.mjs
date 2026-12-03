// One-click launcher used by Start-Windows.bat, Start-Mac.command and start.sh.
// 1. checks Node   2. signs you in to Copilot if needed   3. starts the API + React app   4. opens the browser

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(ROOT);
if (fs.existsSync(".env")) process.loadEnvFile(".env");

const API_PORT = Number(process.env.API_PORT || 3001);
const UI_PORT = Number(process.env.UI_PORT || 5173);
const isWin = process.platform === "win32";

let api; // API server child process
let vite; // Vite dev server
let shuttingDown = false;
process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

const c = {
  bold: (s) => `\x1b[1m${s}\x1b[0m`,
  green: (s) => `\x1b[32m${s}\x1b[0m`,
  yellow: (s) => `\x1b[33m${s}\x1b[0m`,
  red: (s) => `\x1b[31m${s}\x1b[0m`,
  dim: (s) => `\x1b[2m${s}\x1b[0m`,
};
const step = (n, text) => console.log(`\n${c.bold(`[${n}/4]`)} ${text}`);
const fail = (text) => {
  console.error(`\n${c.red("✖")} ${text}\n`);
  shuttingDown = true;
  try {
    api?.kill("SIGTERM");
  } catch {}
  process.exit(1);
};

console.log(c.bold("\n  Copilot POC Starter\n"));

// ---- 1. Node version ---------------------------------------------------------
step(1, "Checking Node.js");
{
  const [maj, min] = process.versions.node.split(".").map(Number);
  const ok = (maj === 20 && min >= 19) || (maj === 22 && min >= 12) || maj >= 23;
  if (!ok) fail(`Node.js ${process.versions.node} is too old. Install Node 22 LTS or newer from https://nodejs.org and run this again.`);
  console.log(c.green(`  ✔ Node ${process.versions.node}`));
}

// ---- 2. Copilot sign-in ------------------------------------------------------
step(2, "Checking GitHub Copilot sign-in");
const { checkAuth } = await import("./check-auth.mjs");

async function signedIn() {
  try {
    return await checkAuth();
  } catch (err) {
    fail(`Could not start the Copilot runtime: ${err?.message || err}\n  Try deleting node_modules and running the start script again.`);
  }
}

let auth = await signedIn();
if (!auth.isAuthenticated) {
  console.log(c.yellow("  You're not signed in yet. Starting GitHub sign-in..."));
  console.log(c.dim("  A code will appear below and your browser will open github.com/login/device."));
  console.log(c.dim("  Paste the code there, approve, then come back to this window.\n"));
  const code = await run(isWin ? "npx.cmd" : "npx", ["-y", "@github/copilot@latest", "login"]);
  if (code !== 0) console.log(c.yellow(`  Sign-in exited with code ${code}.`));
  auth = await signedIn();
}
if (!auth.isAuthenticated) {
  fail(
    "Still not signed in to GitHub Copilot.\n" +
      "  Options:\n" +
      "   • Run  npm run login  and finish the browser step\n" +
      "   • Or put a fine-grained token (github_pat_..., 'Copilot Requests' permission) in .env as COPILOT_GITHUB_TOKEN\n" +
      "   • Make sure your GitHub account has Copilot (the free plan works)",
  );
}
console.log(c.green(`  ✔ Signed in${auth.login ? ` as ${auth.login}` : ""}`));

// ---- 3. API server -----------------------------------------------------------
step(3, `Starting the Copilot API on http://localhost:${API_PORT}/api`);
api = spawn(process.execPath, ["--watch", "server/index.mjs"], { stdio: "inherit", env: process.env });
api.on("exit", (code) => {
  if (!shuttingDown) {
    console.error(c.red(`\n[api] stopped (code ${code}).`));
    shutdown(1);
  }
});
await waitForApi();
console.log(c.green("  ✔ API is up"));

// ---- 4. React app ------------------------------------------------------------
step(4, "Starting the React app and opening your browser");
const { createServer } = await import("vite");
vite = await createServer({
  configFile: path.join(ROOT, "vite.config.mjs"),
  server: { port: UI_PORT, open: true },
});
await vite.listen();
console.log("");
vite.printUrls();
console.log(`\n${c.green("  Ready!")} Edit files in client/src and the page reloads automatically.`);
console.log(c.dim("  Press Ctrl+C (or close this window) to stop.\n"));

// ---- helpers -----------------------------------------------------------------

async function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  try {
    api.kill("SIGTERM");
  } catch {}
  try {
    await vite?.close();
  } catch {}
  process.exit(code);
}
function run(cmd, args) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: "inherit", shell: isWin });
    child.on("exit", (code) => resolve(code ?? 1));
    child.on("error", (err) => {
      console.error(c.red(`  Could not run ${cmd}: ${err.message}`));
      resolve(1);
    });
  });
}

async function waitForApi() {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`http://127.0.0.1:${API_PORT}/api/health`);
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  fail(`The API did not start on port ${API_PORT}. Is another app using it? Change API_PORT in .env.`);
}
