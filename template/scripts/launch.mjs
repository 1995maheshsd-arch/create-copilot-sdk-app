// One-click launcher used by `npm run dev` and the Start-* scripts.
//   1. checks Node   2. connects to Copilot (CLI mode or VS Code mode)   3. starts the API   4. opens the React app
//
// Modes (set COPILOT_MODE in .env, or pass a flag):
//   auto    (default) use Copilot CLI if your account allows it, otherwise offer VS Code mode
//   cli     (--cli)    always use Copilot CLI through the official Copilot SDK
//   vscode  (--vscode) use Copilot from VS Code through the Copilot POC Bridge extension

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(ROOT);
if (fs.existsSync(".env")) process.loadEnvFile(".env");

const API_PORT = Number(process.env.API_PORT || 3001);
const UI_PORT = Number(process.env.UI_PORT || 5173);
const isWin = process.platform === "win32";
const argv = process.argv.slice(2);
const modeFromFlag = argv.includes("--vscode") ? "vscode" : argv.includes("--cli") ? "cli" : null;
let mode = (modeFromFlag || process.env.COPILOT_MODE || "auto").toLowerCase();
if (!["auto", "cli", "vscode"].includes(mode)) mode = "auto";

let api; // CLI-mode API server (child process)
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
  cyan: (s) => `\x1b[36m${s}\x1b[0m`,
};
const step = (n, text) => console.log(`\n${c.bold(`[${n}/4]`)} ${text}`);
const ok = (text) => console.log(c.green(`  ✔ ${text}`));
const note = (text) => console.log(c.yellow(`  ${text}`));
const fail = (text) => {
  console.error(`\n${c.red("✖")} ${text}\n`);
  shuttingDown = true;
  try {
    api?.kill("SIGTERM");
  } catch {}
  process.exit(1);
};

const bridge = await import("./bridge.mjs");

console.log(c.bold("\n  Copilot POC Starter\n"));

// ---- 1. Node version ---------------------------------------------------------
step(1, "Checking Node.js");
{
  const [maj, min] = process.versions.node.split(".").map(Number);
  const nodeOk = (maj === 20 && min >= 19) || (maj === 22 && min >= 12) || maj >= 23;
  if (!nodeOk) fail(`Node.js ${process.versions.node} is too old. Install Node 22 LTS or newer from https://nodejs.org and run this again.`);
  ok(`Node ${process.versions.node}`);
}

// ---- 2. Connect to Copilot ---------------------------------------------------
step(2, `Connecting to GitHub Copilot ${c.dim(`(mode: ${mode})`)}`);

let backend; // "cli" | "vscode"
const existing = await bridge.apiHealth(API_PORT, { timeoutMs: 1500 });

if (existing?.backend === "vscode" && mode !== "cli") {
  backend = "vscode"; // the bridge is already running in VS Code
} else if (existing) {
  fail(
    `Something is already running on port ${API_PORT}${existing.backend === "sdk" ? " (probably this app in another window)" : ""}.\n` +
      "  Close the other window, or change API_PORT in .env.",
  );
} else if (mode === "vscode") {
  backend = "vscode";
} else {
  const state = await cliFlow();
  if (state.ready) {
    backend = "cli";
    ok(`Copilot CLI is ready${state.auth.login ? ` (signed in as ${state.auth.login})` : ""}`);
  } else if (mode === "cli") {
    failCli(state);
  } else {
    note("Copilot CLI isn't available for this account, so I'm switching to VS Code mode.");
    backend = "vscode";
  }
}

if (backend === "vscode") await vscodeFlow(existing);

// ---- 3. API ------------------------------------------------------------------
if (backend === "cli") {
  step(3, `Starting the Copilot API on http://localhost:${API_PORT}/api`);
  api = spawn(process.execPath, ["--watch", "server/index.mjs"], { stdio: "inherit", env: process.env });
  api.on("exit", (code) => {
    if (!shuttingDown) {
      console.error(c.red(`\n[api] stopped (code ${code}).`));
      shutdown(1);
    }
  });
  const h = await bridge.waitForHealth(API_PORT, (x) => x?.ok, { timeoutMs: 60_000, everyMs: 500 });
  if (!h?.ok) fail(`The API did not start on port ${API_PORT}. Is another app using it? Change API_PORT in .env.`);
  ok("API is up");
} else {
  step(3, `Using the Copilot POC Bridge in VS Code on http://localhost:${API_PORT}/api`);
  ok("API is served by VS Code (keep VS Code open while you work)");
}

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

// ---- CLI mode ------------------------------------------------------------------

async function cliFlow() {
  const { checkCopilot } = await import("./check-auth.mjs");
  const check = async () => {
    try {
      return await checkCopilot();
    } catch (err) {
      fail(`Could not start the Copilot runtime: ${err?.message || err}\n  Try deleting node_modules and running npm install again.`);
    }
  };

  let state = await check();
  if (state.ready) return state;

  const who = state.auth.login ? ` as ${state.auth.login}` : "";
  const signedIn = state.auth.isAuthenticated;
  const viaGh = state.auth.authType === "gh-cli";
  if (!signedIn) note("Copilot CLI isn't signed in on this computer.");
  else if (viaGh) note(`Copilot CLI found your GitHub CLI (gh) login${who}, but Copilot didn't accept it (${state.error}).`);
  else {
    note(`Copilot CLI is signed in${who}, but Copilot refused it (${state.error}).`);
    note("That usually means Copilot CLI isn't enabled for this account. For a company seat, that's your admins' setting.");
  }

  // A fresh Copilot CLI sign-in usually fixes "not signed in" and "gh login rejected".
  // When a proper sign-in is already refused, VS Code mode is the better bet.
  const suggestLogin = !signedIn || viaGh;
  let doLogin = mode === "cli" || suggestLogin;
  if (mode === "auto" && process.stdin.isTTY) {
    const choice = await ask(
      "\n  How do you want to connect?\n" +
        `    ${c.bold("1")}) Sign in to Copilot CLI  ${c.dim("(personal accounts; needs Copilot CLI allowed)")}\n` +
        `    ${c.bold("2")}) Use VS Code mode        ${c.dim("(uses Copilot from VS Code, if your company allows it)")}\n` +
        `  Choose 1 or 2 ${c.dim(`[${suggestLogin ? "1" : "2"}]`)}: `,
    );
    doLogin = choice ? choice.trim() === "1" : suggestLogin;
  }
  if (!doLogin) return state;

  console.log(c.dim("\n  A code will appear below and your browser will open github.com/login/device."));
  console.log(c.dim("  Paste the code there, approve, then come back to this window.\n"));
  const code = await run(isWin ? "npx.cmd" : "npx", ["-y", "@github/copilot@latest", "login"]);
  if (code !== 0) note(`Sign-in exited with code ${code}.`);
  state = await check();
  if (!state.ready && state.auth.isAuthenticated) note(`Copilot still refused it (${state.error}).`);
  return state;
}

function failCli(state) {
  const who = state.auth.login ? ` (${state.auth.login})` : "";
  fail(
    (state.auth.isAuthenticated
      ? `Your GitHub account${who} is signed in, but Copilot CLI refused it: ${state.error}\n`
      : "Still not signed in to GitHub Copilot CLI.\n") +
      "  Options:\n" +
      "   • Company Copilot seat without Copilot CLI? If Copilot in VS Code is allowed for this, try VS Code mode:  npm run dev -- --vscode\n" +
      "   • Check https://github.com/settings/copilot: a Copilot plan (Free works) and 'Copilot CLI' Enabled\n" +
      "   • GH_TOKEN / GITHUB_TOKEN / COPILOT_GITHUB_TOKEN set in your shell or .env are used first. Remove any that aren't for Copilot\n" +
      "   • Then run  npm run login  and start again",
  );
}

// ---- VS Code mode ----------------------------------------------------------------

async function vscodeFlow(running) {
  console.log(c.dim("  VS Code mode: the Copilot POC Bridge extension answers with your VS Code Copilot models."));
  let h = running?.backend === "vscode" ? running : null;

  if (!h) {
    const code = bridge.findCodeCli();
    if (!code) {
      fail(
        "VS Code's command-line tool ('code') wasn't found.\n" +
          "   • Install VS Code from https://code.visualstudio.com\n" +
          "   • macOS: in VS Code open the Command Palette and run 'Shell Command: Install code command in PATH'\n" +
          "   • Or install vscode-bridge/copilot-poc-bridge.vsix by hand (Extensions view > ... > Install from VSIX),\n" +
          "     open this folder in VS Code, then run  npm run dev  again",
      );
    }
    if (bridge.bridgeInstalled(code)) {
      ok(`Copilot POC Bridge ${bridge.BRIDGE_VERSION} is installed in VS Code`);
    } else {
      console.log("  Installing the Copilot POC Bridge extension into VS Code...");
      const r = bridge.installBridge(code);
      if (!r.ok) {
        fail(
          `Couldn't install the VS Code extension:\n${r.output}\n` +
            "  Your company may only allow approved extensions. Ask your admin, or install\n" +
            "  vscode-bridge/copilot-poc-bridge.vsix by hand (Extensions view > ... > Install from VSIX).",
        );
      }
      ok("Installed the Copilot POC Bridge extension");
    }
    console.log("  Opening this project in VS Code (the bridge starts there)...");
    bridge.openInVSCode(code);
    h = await bridge.waitForHealth(API_PORT, (x) => x?.backend === "vscode", { timeoutMs: 90_000 });
    if (h?.backend !== "vscode") {
      fail(
        "The bridge didn't start in VS Code.\n" +
          "   • In VS Code, open this folder, then run 'Copilot POC Bridge: Start API' from the Command Palette\n" +
          `   • If the status bar says 'port busy', something else is using port ${API_PORT}. Change API_PORT in .env\n` +
          "   • New install? Run 'Developer: Reload Window' in VS Code once\n" +
          "   Then run  npm run dev  again.",
      );
    }
  }
  ok("Copilot POC Bridge is running in VS Code");

  if (!h.signedIn) {
    note("VS Code has no Copilot models yet. Sign in to GitHub Copilot in VS Code (Accounts menu, bottom left). Waiting...");
    h = await bridge.waitForHealth(API_PORT, (x) => x?.signedIn, { timeoutMs: 180_000, everyMs: 2000 });
    if (!h?.signedIn) fail("VS Code still has no Copilot models. Make sure Copilot Chat works in VS Code, then run  npm run dev  again.");
  }

  if (h.consent === "granted") {
    ok("Copilot access is allowed");
  } else {
    if (h.consent === "denied") note("VS Code is blocking the bridge from using Copilot.");
    console.log(
      c.cyan(
        "\n  One-time approval: in VS Code, click  'Copilot POC: Allow'  in the status bar (bottom right),\n" +
          "  then click  Allow  in the dialog. Waiting for you...",
      ),
    );
    h = await bridge.waitForHealth(API_PORT, (x) => x?.consent === "granted", { timeoutMs: 300_000, everyMs: 2000 });
    if (h?.consent === "granted") ok("Copilot access is allowed");
    else note("Not approved yet. The app will start anyway and works as soon as you click Allow in VS Code.");
  }

  if (!modeFromFlag && (process.env.COPILOT_MODE || "auto").toLowerCase() !== "vscode") {
    bridge.saveEnvSetting("COPILOT_MODE", "vscode");
    console.log(c.dim("  Saved COPILOT_MODE=vscode in .env, so next time it starts straight in VS Code mode."));
  }
}

// ---- helpers -----------------------------------------------------------------

async function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  try {
    api?.kill("SIGTERM");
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

async function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await rl.question(question);
  } finally {
    rl.close();
  }
}
