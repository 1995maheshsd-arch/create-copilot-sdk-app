#!/usr/bin/env node
// create-copilot-sdk-app: scaffold a local AI POC that runs on your own GitHub Copilot subscription.
//
//   npm create copilot-sdk-app@latest my-poc
//   npx create-copilot-sdk-app my-poc --no-start

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TEMPLATE = path.join(HERE, "template");
const PKG = JSON.parse(fs.readFileSync(path.join(HERE, "package.json"), "utf8"));
const isWin = process.platform === "win32";

// Files npm would drop or rename when publishing are stored with a leading "_".
const RENAMES = {
  _gitignore: ".gitignore",
  "_env.example": ".env.example",
  "_package-lock.json": "package-lock.json",
};

const color = (code) => (s) => (process.stdout.isTTY ? `\x1b[${code}m${s}\x1b[0m` : String(s));
const bold = color(1);
const green = color(32);
const yellow = color(33);
const red = color(31);
const dim = color(2);
const cyan = color(36);

function help() {
  console.log(`
${bold("create-copilot-sdk-app")} v${PKG.version}
Scaffold a local AI proof-of-concept that runs on your own GitHub Copilot subscription.

${bold("Usage")}
  npm create copilot-sdk-app@latest [folder] [-- options]
  npx create-copilot-sdk-app [folder] [options]

${bold("Options")}
  --no-install   Only copy the files; don't run npm install
  --no-start     Install, but don't start the app afterwards
  --force        Use the folder even if it isn't empty
  -h, --help     Show this help
  -v, --version  Show the version

${bold("Examples")}
  npm create copilot-sdk-app@latest claims-bot
  npx create-copilot-sdk-app my-poc --no-start
`);
}

function parseArgs(argv) {
  const opts = { install: true, start: true, force: false, dir: undefined };
  for (const arg of argv) {
    if (arg === "-h" || arg === "--help") opts.help = true;
    else if (arg === "-v" || arg === "--version") opts.version = true;
    else if (arg === "--no-install") opts.install = false;
    else if (arg === "--no-start") opts.start = false;
    else if (arg === "--force") opts.force = true;
    else if (arg.startsWith("-")) {
      console.error(red(`Unknown option: ${arg}`));
      opts.help = true;
      opts.bad = true;
    } else if (!opts.dir) opts.dir = arg;
  }
  if (!opts.install) opts.start = false;
  return opts;
}

function nodeVersionOk() {
  const [maj, min] = process.versions.node.split(".").map(Number);
  return (maj === 20 && min >= 19) || (maj === 22 && min >= 12) || maj >= 23;
}

function toPackageName(dir) {
  const name = path
    .basename(path.resolve(dir))
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._~-]+/g, "-")
    .replace(/^[._-]+|[-]+$/g, "");
  return name || "my-copilot-app";
}

function isEmptyDir(dir) {
  if (!fs.existsSync(dir)) return true;
  const entries = fs.readdirSync(dir).filter((f) => f !== ".git" && f !== ".DS_Store");
  return entries.length === 0;
}

/** Which package manager ran us (npm, pnpm, yarn or bun)? */
function packageManager() {
  const agent = process.env.npm_config_user_agent || "";
  const name = agent.split(" ")[0].split("/")[0];
  return ["pnpm", "yarn", "bun"].includes(name) ? name : "npm";
}

function run(cmd, args, cwd) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd, stdio: "inherit", shell: isWin });
    child.on("exit", (code, signal) => resolve(signal ? 130 : (code ?? 1)));
    child.on("error", (err) => {
      console.error(red(`  Could not run ${cmd}: ${err.message}`));
      resolve(1);
    });
  });
}

function copyTemplate(dest) {
  fs.mkdirSync(dest, { recursive: true });
  fs.cpSync(TEMPLATE, dest, { recursive: true, force: true });
  for (const [from, to] of Object.entries(RENAMES)) {
    const src = path.join(dest, from);
    if (fs.existsSync(src)) fs.renameSync(src, path.join(dest, to));
  }
  if (!isWin) {
    for (const f of ["start.sh", "Start-Mac.command"]) {
      const p = path.join(dest, f);
      if (fs.existsSync(p)) fs.chmodSync(p, 0o755);
    }
  }
}

function renameProject(dest, name) {
  const pkgPath = path.join(dest, "package.json");
  const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
  pkg.name = name;
  fs.writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);

  const lockPath = path.join(dest, "package-lock.json");
  if (fs.existsSync(lockPath)) {
    const lock = JSON.parse(fs.readFileSync(lockPath, "utf8"));
    lock.name = name;
    if (lock.packages?.[""]) lock.packages[""].name = name;
    fs.writeFileSync(lockPath, `${JSON.stringify(lock, null, 2)}\n`);
  }
}

async function askFolder() {
  if (!process.stdin.isTTY) return "my-copilot-app";
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = (await rl.question(`${cyan("?")} Project folder name ${dim("(my-copilot-app)")}: `)).trim();
    return answer || "my-copilot-app";
  } finally {
    rl.close();
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.version) return console.log(PKG.version);
  if (opts.help) {
    help();
    process.exit(opts.bad ? 1 : 0);
  }

  console.log(`\n${bold("create-copilot-sdk-app")} ${dim(`v${PKG.version}`)}`);
  console.log(dim("A local AI POC powered by your own GitHub Copilot subscription.\n"));

  if (!nodeVersionOk()) {
    console.error(red(`✖ Node.js ${process.versions.node} is too old. Install Node 22 LTS or newer from https://nodejs.org`));
    process.exit(1);
  }

  const dir = opts.dir || (await askFolder());
  const dest = path.resolve(dir);
  const name = toPackageName(dir);

  if (!isEmptyDir(dest) && !opts.force) {
    console.error(red(`✖ The folder "${dir}" already exists and isn't empty.`));
    console.error("  Pick another name, or add --force to use it anyway.");
    process.exit(1);
  }

  console.log(`${green("✔")} Creating ${bold(name)} in ${dest}`);
  copyTemplate(dest);
  renameProject(dest, name);

  const pm = packageManager();
  const relPath = path.relative(process.cwd(), dest) || ".";
  const rel = /\s/.test(relPath) ? `"${relPath}"` : relPath;
  const runDev = pm === "npm" ? "npm run dev" : `${pm} dev`;

  if (opts.install) {
    console.log(`\n${bold("Installing dependencies")} ${dim(`with ${pm} (about a minute)...`)}\n`);
    const code = await run(pm, ["install"], dest);
    if (code !== 0) {
      console.error(red(`\n✖ ${pm} install failed.`));
      console.error("  Check your internet connection or company proxy, then run:");
      console.error(`    cd ${rel}\n    ${pm} install\n    ${runDev}\n`);
      process.exit(code);
    }
  }

  console.log(`\n${green("✔ Project ready.")}`);
  console.log(`
${bold("Next time, start it with:")}
  cd ${rel}
  ${runDev}

${bold("Build your POC in:")}
  client/src/App.jsx      ${dim("the chat screen, copy it for your own UI")}
  client/src/copilot.js   ${dim("askCopilot() and useCopilotChat()")}
  server/                 ${dim("the local API on http://localhost:3001/api")}

${yellow("No Copilot CLI on your account?")} It can use Copilot from VS Code instead, where your company allows it.
Start that mode with: ${pm === "npm" ? "npm run vscode" : `${pm} vscode`}
`);

  if (opts.start) {
    console.log(bold("Starting your POC now...\n"));
    const code = await run(pm, ["run", "dev"], dest);
    process.exit(code === 130 ? 0 : code);
  }
}

main().catch((err) => {
  console.error(red(`\n✖ ${err?.message || err}`));
  process.exit(1);
});
