// Copilot POC Bridge: serves your VS Code Copilot models on a local API
// (http://127.0.0.1:3001/api) so the Copilot POC React app can use them.
// Uses VS Code's official Language Model API. You approve access once.

"use strict";

const vscode = require("vscode");
const fs = require("node:fs");
const path = require("node:path");
const { createBridgeServer } = require("./bridge-server");

const PREFERRED_FAMILIES = ["gpt-4.1", "gpt-4o", "gpt-5-mini", "gpt-5.1-mini", "gpt-4o-mini"];
const JUSTIFICATION = "Answer requests from your local Copilot POC app (http://localhost).";

/** @type {vscode.ExtensionContext} */
let ctx;
/** @type {ReturnType<typeof createBridgeServer> | undefined} */
let bridge;
let bridgePort;
let bridgeState = "stopped"; // stopped | running | port-busy | error
/** @type {vscode.StatusBarItem} */
let statusItem;
/** @type {vscode.OutputChannel} */
let output;

const log = (m) => output.appendLine(`[${new Date().toLocaleTimeString()}] ${m}`);

// ---- settings: project .env wins, then VS Code settings ----------------------

function readProjectEnv() {
  const env = {};
  for (const folder of vscode.workspace.workspaceFolders || []) {
    const file = path.join(folder.uri.fsPath, ".env");
    if (!fs.existsSync(file)) continue;
    for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && !(m[1] in env)) env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
    }
  }
  return env;
}

function settings() {
  const env = readProjectEnv();
  const cfg = vscode.workspace.getConfiguration("copilotPocBridge");
  return {
    port: Number(env.API_PORT || cfg.get("port") || 3001),
    systemPrompt: env.SYSTEM_PROMPT || cfg.get("systemPrompt") || "",
    defaultModel: env.DEFAULT_MODEL || cfg.get("defaultModel") || "",
    autoStart: cfg.get("autoStart") || "pocProjects",
    rateLimit: {
      perMinute: env.RATE_LIMIT_PER_MINUTE ?? cfg.get("rateLimitPerMinute"),
      concurrent: env.RATE_LIMIT_CONCURRENT ?? cfg.get("rateLimitConcurrent"),
    },
  };
}

/** A folder made by create-copilot-sdk-app. */
function isPocProject() {
  return (vscode.workspace.workspaceFolders || []).some((f) => {
    const root = f.uri.fsPath;
    return fs.existsSync(path.join(root, "scripts", "launch.mjs")) && fs.existsSync(path.join(root, "client", "src", "copilot.js"));
  });
}

// ---- language models -----------------------------------------------------------

async function copilotModels() {
  return vscode.lm.selectChatModels({ vendor: "copilot" });
}

function pickModel(models, wanted) {
  if (wanted) {
    const w = wanted.toLowerCase();
    const hit = models.find((m) => [m.id, m.family, m.name].some((v) => String(v || "").toLowerCase() === w));
    if (hit) return hit;
  }
  for (const fam of PREFERRED_FAMILIES) {
    const hit = models.find((m) => m.family === fam);
    if (hit) return hit;
  }
  return models[0];
}

function consentFor(model) {
  if (!model) return "unknown";
  const v = ctx.languageModelAccessInformation.canSendRequest(model);
  return v === true ? "granted" : v === false ? "denied" : "unknown";
}

function explain(err) {
  if (err instanceof vscode.LanguageModelError) {
    if (err.code === vscode.LanguageModelError.NoPermissions().code)
      return Object.assign(new Error("VS Code blocked access to Copilot. Click 'Copilot POC: Allow' in the VS Code status bar."), { status: 403 });
    if (err.code === vscode.LanguageModelError.Blocked().code)
      return Object.assign(new Error(`Copilot blocked the request (quota, rate limit or policy): ${err.message}`), { status: 429 });
    if (err.code === vscode.LanguageModelError.NotFound().code)
      return Object.assign(new Error(`That model isn't available in VS Code: ${err.message}`), { status: 404 });
  }
  if (err instanceof vscode.CancellationError) return Object.assign(new Error("Stopped."), { aborted: true });
  return Object.assign(new Error(err?.message || String(err)), { status: 500 });
}

const adapter = {
  defaults() {
    const s = settings();
    return { systemPrompt: s.systemPrompt, defaultModel: s.defaultModel };
  },

  async status() {
    const models = await copilotModels();
    const chosen = pickModel(models, settings().defaultModel);
    return {
      models: models.map((m) => ({ id: m.id, name: m.name, family: m.family })),
      consent: consentFor(chosen),
    };
  },

  async send({ model, messages, signal, onDelta, tools, toolChoice }) {
    const models = await copilotModels();
    if (!models.length) throw Object.assign(new Error("VS Code has no Copilot models. Sign in to GitHub Copilot in VS Code."), { status: 503 });
    const chosen = pickModel(models, model || settings().defaultModel);
    const useTools = Array.isArray(tools) && tools.length > 0;
    if (useTools && !vscode.LanguageModelToolCallPart)
      throw Object.assign(new Error("This VS Code version doesn't support tool calling. Update VS Code."), { status: 400 });

    const lmMessages = [];
    for (const m of messages) {
      if (m.role === "tool") {
        // Tool results go back as a user message; consecutive results share one message.
        const part = new vscode.LanguageModelToolResultPart(m.toolCallId, [new vscode.LanguageModelTextPart(m.text || "")]);
        const prev = lmMessages[lmMessages.length - 1];
        if (prev?._toolResults) prev.content.push(part);
        else {
          const msg = vscode.LanguageModelChatMessage.User([part]);
          msg._toolResults = true;
          lmMessages.push(msg);
        }
        continue;
      }
      if (m.role === "assistant") {
        if (!m.toolCalls?.length) {
          lmMessages.push(vscode.LanguageModelChatMessage.Assistant(m.text));
          continue;
        }
        const parts = m.text ? [new vscode.LanguageModelTextPart(m.text)] : [];
        for (const c of m.toolCalls) {
          let input = {};
          try {
            input = JSON.parse(c.arguments || "{}");
          } catch {}
          parts.push(new vscode.LanguageModelToolCallPart(c.id, c.name, input));
        }
        lmMessages.push(vscode.LanguageModelChatMessage.Assistant(parts));
        continue;
      }
      if (!m.images?.length) {
        lmMessages.push(vscode.LanguageModelChatMessage.User(m.text));
        continue;
      }
      if (!vscode.LanguageModelDataPart?.image)
        throw Object.assign(new Error("This VS Code version can't send images to Copilot. Update VS Code, or send text only."), { status: 400 });
      lmMessages.push(
        vscode.LanguageModelChatMessage.User([
          new vscode.LanguageModelTextPart(m.text),
          ...m.images.map((img) => vscode.LanguageModelDataPart.image(Buffer.from(img.data, "base64"), img.mimeType)),
        ]),
      );
    }

    const options = { justification: JUSTIFICATION };
    if (useTools) {
      const wanted = toolChoice?.name ? tools.filter((t) => t.name === toolChoice.name) : tools;
      options.tools = wanted.map((t) => ({ name: t.name, description: t.description || t.name, inputSchema: t.parameters }));
      if (toolChoice === "required" || toolChoice?.name) options.toolMode = vscode.LanguageModelChatToolMode.Required;
    }
    const cts = new vscode.CancellationTokenSource();
    const onAbort = () => cts.cancel();
    signal?.addEventListener("abort", onAbort);
    try {
      const response = await chosen.sendRequest(lmMessages, options, cts.token);
      let text = "";
      const toolCalls = [];
      if (useTools) {
        for await (const part of response.stream) {
          if (part instanceof vscode.LanguageModelTextPart) {
            text += part.value;
            onDelta?.(part.value);
          } else if (part instanceof vscode.LanguageModelToolCallPart) {
            toolCalls.push({ id: part.callId, name: part.name, arguments: part.input });
          }
        }
        return { text, toolCalls };
      }
      for await (const part of response.text) {
        text += part;
        onDelta?.(part);
      }
      return text;
    } catch (err) {
      throw explain(err);
    } finally {
      signal?.removeEventListener("abort", onAbort);
      cts.dispose();
      refreshStatus();
    }
  },
};

// ---- server lifecycle ------------------------------------------------------------

async function startBridge() {
  if (bridge) await stopBridge();
  const { port, rateLimit } = settings();
  bridgePort = port;
  bridge = createBridgeServer({ port, adapter, log, rateLimit });
  try {
    await bridge.start();
    bridgeState = "running";
  } catch (err) {
    bridge = undefined;
    bridgeState = err?.code === "EADDRINUSE" ? "port-busy" : "error";
    log(err?.code === "EADDRINUSE" ? `Port ${port} is already in use (another VS Code window or the CLI-mode server?).` : `Could not start: ${err?.message || err}`);
  }
  refreshStatus();
}

async function stopBridge() {
  if (!bridge) return;
  await bridge.stop().catch(() => {});
  bridge = undefined;
  bridgeState = "stopped";
  refreshStatus();
}

// ---- status bar ------------------------------------------------------------------

async function refreshStatus() {
  if (!statusItem) return;
  const port = bridgePort || settings().port;
  if (bridgeState === "stopped") {
    statusItem.hide();
    return;
  }
  if (bridgeState === "port-busy") {
    statusItem.text = `$(warning) Copilot POC: port ${port} busy`;
    statusItem.tooltip = `Port ${port} is used by something else. Close the other app or change API_PORT in .env, then click to retry.`;
    statusItem.command = "copilotPocBridge.start";
    statusItem.show();
    return;
  }
  if (bridgeState === "error") {
    statusItem.text = "$(error) Copilot POC: error";
    statusItem.tooltip = "The bridge couldn't start. Click to see the log.";
    statusItem.command = "copilotPocBridge.showLog";
    statusItem.show();
    return;
  }
  let consent = "unknown";
  let count = 0;
  try {
    const s = await adapter.status();
    consent = s.consent;
    count = s.models.length;
  } catch {}
  if (!count) {
    statusItem.text = "$(copilot) Copilot POC: sign in to Copilot";
    statusItem.tooltip = "No Copilot models in VS Code yet. Sign in to GitHub Copilot (Accounts menu).";
    statusItem.command = "copilotPocBridge.showLog";
  } else if (consent !== "granted") {
    statusItem.text = "$(copilot) Copilot POC: Allow";
    statusItem.tooltip = "Click once to let Copilot POC Bridge use your Copilot models.";
    statusItem.command = "copilotPocBridge.allow";
  } else {
    statusItem.text = `$(copilot) Copilot POC :${port}`;
    statusItem.tooltip = `Serving your Copilot models on http://127.0.0.1:${port}/api`;
    statusItem.command = "copilotPocBridge.showLog";
  }
  statusItem.show();
}

// ---- commands ----------------------------------------------------------------------

async function allowAccess() {
  try {
    const models = await copilotModels();
    if (!models.length) {
      vscode.window.showWarningMessage("No Copilot models found. Sign in to GitHub Copilot in VS Code first.");
      return;
    }
    const model = pickModel(models, settings().defaultModel);
    if (consentFor(model) === "granted") {
      vscode.window.showInformationMessage("Copilot POC Bridge already has access. Your POC app is ready.");
      return;
    }
    // The first request shows VS Code's consent dialog. A user click started it, as VS Code requires.
    const cts = new vscode.CancellationTokenSource();
    const res = await model.sendRequest(
      [vscode.LanguageModelChatMessage.User("Reply with the single word: OK")],
      { justification: JUSTIFICATION },
      cts.token,
    );
    for await (const _ of res.text) {
      cts.cancel(); // consent was granted; no need for the full reply
      break;
    }
    cts.dispose();
    vscode.window.showInformationMessage("Copilot access allowed. Your POC app can use Copilot now.");
  } catch (err) {
    const e = explain(err);
    if (!e.aborted) vscode.window.showWarningMessage(`Copilot POC Bridge: ${e.message}`);
  } finally {
    refreshStatus();
  }
}

// ---- activation ----------------------------------------------------------------------

async function activate(context) {
  ctx = context;
  output = vscode.window.createOutputChannel("Copilot POC Bridge");
  statusItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);

  context.subscriptions.push(
    output,
    statusItem,
    vscode.commands.registerCommand("copilotPocBridge.start", startBridge),
    vscode.commands.registerCommand("copilotPocBridge.stop", stopBridge),
    vscode.commands.registerCommand("copilotPocBridge.allow", allowAccess),
    vscode.commands.registerCommand("copilotPocBridge.showLog", () => output.show()),
    vscode.lm.onDidChangeChatModels(() => refreshStatus()),
    context.languageModelAccessInformation.onDidChange(() => refreshStatus()),
    vscode.workspace.onDidChangeConfiguration((e) => e.affectsConfiguration("copilotPocBridge") && bridge && startBridge()),
    { dispose: () => stopBridge() },
  );

  const { autoStart } = settings();
  if (autoStart === "always" || (autoStart === "pocProjects" && isPocProject())) await startBridge();
}

function deactivate() {
  return stopBridge();
}

module.exports = { activate, deactivate };
