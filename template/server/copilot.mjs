// Thin wrapper around the official GitHub Copilot SDK.
// One Copilot runtime is shared by the whole server; each chat gets its own session.

import { CopilotClient } from "@microsoft/copilot-sdk";
import { randomUUID } from "node:crypto";
import { shortError } from "./errors.mjs";
import { buildPrompt, normalizeAttachments } from "./attachments.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const SESSION_IDLE_MS = 30 * 60 * 1000; // drop chats unused for 30 minutes
const TURN_TIMEOUT_MS = 5 * 60 * 1000; // give up on a single answer after 5 minutes

// An empty folder for the runtime, so it never reads or indexes your project files.
const WORKSPACE = path.join(os.tmpdir(), "copilot-poc-workspace");
fs.mkdirSync(WORKSPACE, { recursive: true });

let client;
let starting;

export async function getClient() {
  if (client) return client;
  if (!starting) {
    starting = (async () => {
      // "coding-agent" mode uses the developer's own Copilot sign-in (single user, local machine).
      const c = new CopilotClient({ mode: "coding-agent", observability: { logLevel: "error" } });
      await c.start();
      client = c;
      return c;
    })().catch((err) => {
      starting = undefined;
      throw err;
    });
  }
  return starting;
}

export async function stopClient() {
  if (!client) return;
  for (const id of [...chats.keys()]) await closeChat(id);
  await client.stop().catch(() => {});
  client = undefined;
  starting = undefined;
}

export async function getAuthStatus() {
  const c = await getClient();
  return c.getAuthStatus();
}

export async function listModels() {
  const c = await getClient();
  const models = await c.listModels();
  return models
    .filter((m) => m.policy?.state !== "disabled")
    .map((m) => ({
      id: m.id,
      name: m.name || m.id,
      vision: Boolean(m.capabilities?.supports?.vision),
      reasoning: Boolean(m.capabilities?.supports?.reasoningEffort),
    }));
}

/**
 * Caller-supplied tools (OpenAI "tools"): Copilot may call them, but they never run here.
 * The first call(s) are captured and handed back to the caller, OpenAI-style.
 */
function captureTools(tools, onCall) {
  const calls = [];
  const definitions = tools.map((t) => ({
    name: t.name,
    description: t.description || t.name,
    parameters: t.parameters || { type: "object", properties: {} },
    skipPermission: true,
    overridesBuiltInTool: true,
    handler: (args, invocation) => {
      calls.push({ id: invocation?.toolCallId, name: t.name, arguments: args ?? {} });
      onCall();
      return "The caller will run this tool and reply with the result. Stop here.";
    },
  }));
  return { calls, definitions };
}

function sessionConfig({ model, system, toolDefs }) {
  const extra = [process.env.SYSTEM_PROMPT, system].filter(Boolean).join("\n\n");
  const chosenModel = model || process.env.DEFAULT_MODEL || undefined;
  return {
    ...(chosenModel ? { model: chosenModel } : {}),
    clientName: "copilot-poc-starter",
    workingDirectory: WORKSPACE,
    events: { streaming: true },
    // Plain question-and-answer only: no shell, no file edits, no web fetches.
    // Only tools the caller declared through /v1 (they run in the caller's app, not here).
    tools: toolDefs?.length
      ? { availableTools: toolDefs.map((t) => t.name), definitions: toolDefs }
      : { availableTools: [] },
    permissions: {
      onRequest: (request) =>
        request?.kind === "custom-tool" && toolDefs?.some((t) => t.name === request.toolName)
          ? { kind: "approve-once" }
          : {
              kind: "reject",
              feedback: "Tools are turned off in this POC server. Answer from your own knowledge.",
            },
    },
    state: { enableCrossSessionStore: false },
    git: { enableHostGitOperations: false },
    ...(extra ? { systemMessage: { mode: "append", content: extra } } : {}),
  };
}

// ---- Multi-turn chats -------------------------------------------------------

/** @type {Map<string, { session: any, model?: string, busy: boolean, lastUsed: number }>} */
const chats = new Map();

setInterval(() => {
  const now = Date.now();
  for (const [id, chat] of chats) {
    if (!chat.busy && now - chat.lastUsed > SESSION_IDLE_MS) closeChat(id);
  }
}, 60 * 1000).unref();

export async function closeChat(id) {
  const chat = chats.get(id);
  if (!chat) return false;
  chats.delete(id);
  await chat.session.disconnect().catch(() => {});
  return true;
}

async function openChat({ chatId, model, system, toolDefs }) {
  const existing = chatId && chats.get(chatId);
  if (existing && (!model || model === existing.model)) return { id: chatId, chat: existing };
  if (existing) await closeChat(chatId); // model changed: start fresh

  const c = await getClient();
  const session = await c.createSession(sessionConfig({ model, system, toolDefs }));
  const id = chatId || randomUUID();
  const chat = { session, model, busy: false, lastUsed: Date.now() };
  chats.set(id, chat);
  return { id, chat };
}

/**
 * Send one message and stream the answer.
 * @param {object} opts
 * @param {string} opts.message
 * @param {Array} [opts.attachments] images ({name,mimeType,data}) and documents ({name,text}); see attachments.mjs
 * @param {string} [opts.chatId]  reuse to keep conversation memory
 * @param {string} [opts.model]
 * @param {string} [opts.system]  extra instructions for a new chat
 * @param {(text: string) => void} [opts.onDelta]
 * @param {AbortSignal} [opts.signal]
 * @param {boolean} [opts.keep=true] keep the chat open for follow-up messages
 * @param {{name:string, description?:string, parameters?:object}[]} [opts.tools] caller-run tools (OpenAI style, one-shot only)
 */
export async function sendMessage({ message, attachments, chatId, model, system, onDelta, signal, keep = true, tools }) {
  const { images, files } = normalizeAttachments(attachments); // throws a 400 for bad input, before any Copilot call
  const prompt = buildPrompt(message, files, images);
  let toolCalled;
  const toolHit = new Promise((resolve) => (toolCalled = resolve));
  let timer;
  const captured = tools?.length
    ? captureTools(tools, () => {
        // Give parallel calls a moment to arrive, then stop the turn and hand them back.
        if (!timer) timer = setTimeout(() => toolCalled(), 300);
      })
    : null;
  if (captured && keep) throw Object.assign(new Error("Tools only work for one-shot requests."), { status: 400 });
  const { id, chat } = await openChat({ chatId, model, system, toolDefs: captured?.definitions });
  if (chat.busy) {
    const err = new Error("This chat is still answering the previous message.");
    err.status = 409;
    throw err;
  }
  chat.busy = true;
  chat.lastUsed = Date.now();
  const { session } = chat;
  const offs = [];
  let finalText = "";
  let streamed = "";

  try {
    const done = new Promise((resolve, reject) => {
      offs.push(
        session.on("assistant.message_delta", (e) => {
          const t = e.data?.deltaContent || "";
          if (!t) return;
          streamed += t;
          onDelta?.(t);
        }),
      );
      offs.push(
        session.on("assistant.message", (e) => {
          const t = e.data?.content || "";
          if (t) finalText = finalText ? `${finalText}\n\n${t}` : t;
        }),
      );
      offs.push(
        session.on("session.error", (e) => {
          const err = new Error(e.data?.message || "Copilot returned an error.");
          err.type = e.data?.errorType;
          err.code = e.data?.errorCode;
          reject(err);
        }),
      );
      offs.push(session.on("session.idle", () => resolve()));
    });

    const timeout = new Promise((_, reject) => {
      const t = setTimeout(() => reject(new Error("Copilot took too long to answer.")), TURN_TIMEOUT_MS);
      t.unref();
      offs.push(() => clearTimeout(t));
    });

    const aborted = new Promise((_, reject) => {
      if (!signal) return;
      const onAbort = () => {
        session.abort().catch(() => {});
        const err = new Error("Stopped.");
        err.aborted = true;
        reject(err);
      };
      if (signal.aborted) onAbort();
      signal.addEventListener("abort", onAbort, { once: true });
      offs.push(() => signal.removeEventListener("abort", onAbort));
    });

    await session.send({
      prompt,
      ...(images.length
        ? { attachments: images.map((img) => ({ type: "blob", data: img.data, mimeType: img.mimeType, displayName: img.name })) }
        : {}),
    });
    const winner = await Promise.race([done, timeout, aborted, toolHit.then(() => "tools")]);
    if (winner === "tools") {
      await session.abort().catch(() => {});
      return { chatId: id, text: streamed || finalText, toolCalls: captured.calls };
    }
    return { chatId: id, text: finalText || streamed, ...(captured?.calls.length ? { toolCalls: captured.calls } : {}) };
  } finally {
    clearTimeout(timer);
    for (const off of offs) {
      try {
        off();
      } catch {}
    }
    chat.busy = false;
    chat.lastUsed = Date.now();
    if (!keep) await closeChat(id);
  }
}

/** One-shot question: opens a chat, gets the answer, closes the chat. */
export async function ask({ prompt, attachments, model, system, signal }) {
  const { text } = await sendMessage({ message: prompt, attachments, model, system, signal, keep: false });
  return text;
}

/** Turn SDK / auth errors into something a developer can act on. */
export function explainError(err) {
  const detail = shortError(err);
  const lower = String(err?.message || err || "").toLowerCase();
  const fixSignIn =
    "Stop the app (Ctrl+C), run  npm run login  (a GitHub CLI 'gh' login is not enough), then start it again.";

  if (lower.includes("not authorized to use this copilot feature") || /"status"\s*:\s*403/.test(lower)) {
    return {
      status: 403,
      message: `GitHub Copilot refused the request (${detail}). ${fixSignIn} Also check that 'Copilot CLI' is enabled at github.com/settings/copilot.`,
    };
  }
  if (
    err?.type === "authentication" ||
    lower.includes("not signed in") ||
    lower.includes("not authenticated") ||
    lower.includes("no authentication") ||
    /"status"\s*:\s*401/.test(lower)
  ) {
    return { status: 401, message: `Copilot didn't accept your sign-in (${detail}). ${fixSignIn}` };
  }
  if (err?.type === "authorization" || err?.type === "policy") {
    return {
      status: 403,
      message: `Copilot refused the request (${detail}). Your account or organization may not allow this model or Copilot CLI.`,
    };
  }
  if (err?.type === "quota" || err?.type === "rate_limit") {
    return { status: 429, message: `Copilot limit reached: ${detail}` };
  }
  return { status: err?.status || 500, message: detail };
}

// ---- Is Copilot actually usable? (cached so /api/health stays fast) -----------

let readiness = { at: 0, value: null };

/** Makes one cheap real call to Copilot (list models) to prove the sign-in works. */
export async function copilotReadiness({ force = false } = {}) {
  const fresh = Date.now() - readiness.at < (readiness.value?.ready ? 5 * 60_000 : 15_000);
  if (!force && fresh && readiness.value) return readiness.value;
  let value;
  try {
    const models = await listModels();
    value = { ready: true, problem: null, models: models.length };
  } catch (err) {
    value = { ready: false, problem: explainError(err).message, models: 0 };
  }
  readiness = { at: Date.now(), value };
  return value;
}
