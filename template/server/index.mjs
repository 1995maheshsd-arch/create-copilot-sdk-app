// Local API server: your React app (or curl, Postman, another app) talks to Copilot through here.
// Listens on 127.0.0.1 only, so nobody else on your network can use your Copilot account.

import express from "express";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ask,
  closeChat,
  copilotReadiness,
  explainError,
  getAuthStatus,
  listModels,
  sendMessage,
  stopClient,
} from "./copilot.mjs";

const require = createRequire(import.meta.url);
const { handleOpenAI, transcriptPrompt, toolInstructions } = require("../vscode-bridge/openai-compat.js");
const { createRateLimiter, withRateLimit } = require("../vscode-bridge/rate-limit.js");

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
if (fs.existsSync(path.join(ROOT, ".env"))) process.loadEnvFile(path.join(ROOT, ".env"));

const PORT = Number(process.env.API_PORT || 3001);
const HOST = process.env.API_HOST || "127.0.0.1";

// Keeps requests at a human pace so a script can't flood your Copilot account (see vscode-bridge/rate-limit.js).
const limiter = createRateLimiter({
  perMinute: process.env.RATE_LIMIT_PER_MINUTE,
  concurrent: process.env.RATE_LIMIT_CONCURRENT,
  log: (m) => console.warn(`[api] ${m}`),
});

const app = express();
app.use(express.json({ limit: "25mb" })); // room for image attachments

// Let other local apps (any localhost port) call this API directly.
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,DELETE,OPTIONS");
  }
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

// ---- Status ------------------------------------------------------------------

// signedIn = a GitHub login was found; ready = Copilot actually accepted it.
app.get("/api/health", async (req, res) => {
  try {
    const auth = await getAuthStatus();
    const signedIn = Boolean(auth.isAuthenticated);
    const check = signedIn
      ? await copilotReadiness({ force: req.query.refresh !== undefined })
      : { ready: false, problem: "Not signed in to GitHub Copilot. Stop the app (Ctrl+C), run  npm run login, then start it again." };
    res.json({
      ok: true,
      backend: "sdk",
      signedIn,
      ready: check.ready,
      problem: check.problem,
      user: auth.login || null,
      authType: auth.authType || null,
      defaultModel: process.env.DEFAULT_MODEL || null,
    });
  } catch (err) {
    res.status(500).json({ ok: false, backend: "sdk", signedIn: false, ready: false, problem: explainError(err).message });
  }
});

app.get("/api/models", async (_req, res) => {
  try {
    res.json({ models: await listModels() });
  } catch (err) {
    const e = explainError(err);
    res.status(e.status).json({ error: e.message });
  }
});

// ---- Simple: one question in, one answer out (JSON) --------------------------
// curl -X POST http://localhost:3001/api/ask -H "Content-Type: application/json" -d "{\"prompt\":\"Hi\"}"

app.post("/api/ask", async (req, res) => {
  const { prompt, attachments, model, system } = req.body || {};
  const hasFiles = Array.isArray(attachments) && attachments.length > 0;
  if ((!prompt || typeof prompt !== "string") && !hasFiles)
    return res.status(400).json({ error: "Send JSON like { \"prompt\": \"your question\", \"attachments\": [] }" });

  await withRateLimit(limiter, req, res, async () => {
    const controller = new AbortController();
    res.on("close", () => {
      if (!res.writableFinished) controller.abort();
    });

    try {
      const answer = await ask({ prompt, attachments, model, system, signal: controller.signal });
      res.json({ answer });
    } catch (err) {
      if (err.aborted) return;
      const e = explainError(err);
      res.status(e.status).json({ error: e.message });
    }
  });
});

// ---- Chat with memory + streaming (Server-Sent Events) -----------------------
// Body: { message, attachments?, chatId?, model?, system? }
// Events: chat {chatId} -> delta {text} ... -> done {chatId, text}  |  error {message}

app.post("/api/chat", async (req, res) => {
  const { message, attachments, chatId, model, system } = req.body || {};
  const hasFiles = Array.isArray(attachments) && attachments.length > 0;
  if ((!message || typeof message !== "string") && !hasFiles)
    return res.status(400).json({ error: "Send JSON like { \"message\": \"your question\", \"attachments\": [] }" });

  await withRateLimit(limiter, req, res, () => streamChat(req, res, { message, attachments, chatId, model, system }));
});

async function streamChat(req, res, { message, attachments, chatId, model, system }) {
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders?.();
  const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

  const controller = new AbortController();
  res.on("close", () => {
    if (!res.writableFinished) controller.abort();
  });
  const ping = setInterval(() => res.write(": ping\n\n"), 15000);

  try {
    const result = await sendMessage({
      message,
      attachments,
      chatId,
      model,
      system,
      signal: controller.signal,
      onDelta: (text) => send("delta", { text }),
    });
    send("done", result);
  } catch (err) {
    if (!err.aborted) send("error", { message: explainError(err).message });
  } finally {
    clearInterval(ping);
    res.end();
  }
}

app.delete("/api/chat/:chatId", async (req, res) => {
  res.json({ closed: await closeChat(req.params.chatId) });
});

// ---- OpenAI-compatible API: point any OpenAI client at http://localhost:3001/v1 ----
// Any API key works (it's ignored). Supports GET /v1/models and POST /v1/chat/completions.

const openaiBackend = {
  models: () => listModels(),
  explain: explainError,
  complete: async ({ model, system, messages, tools, toolChoice, signal, onDelta }) => {
    const lastUser = [...messages].reverse().find((m) => m.role === "user");
    const out = await sendMessage({
      message: transcriptPrompt(messages),
      attachments: lastUser?.images,
      model,
      system: [system, toolInstructions(tools, toolChoice)].filter(Boolean).join("\n\n"),
      signal,
      onDelta,
      keep: false,
      tools,
    });
    return { text: out.text, toolCalls: out.toolCalls };
  },
};

app.use("/v1", async (req, res, next) => {
  const run = () =>
    handleOpenAI({
      method: req.method,
      pathname: req.baseUrl + req.path,
      readBody: async () => req.body || {},
      res,
      backend: openaiBackend,
    });
  const asksCopilot = req.method === "POST" && req.path.replace(/\/+$/, "") === "/chat/completions";
  const handled = asksCopilot ? (await withRateLimit(limiter, req, res, run, { openai: true }), true) : await run();
  if (!handled) next();
});

app.use("/api", (_req, res) => res.status(404).json({ error: "Unknown API route" }));

// Readable JSON errors for oversized or malformed request bodies.
app.use((err, _req, res, next) => {
  if (err?.type === "entity.too.large") return res.status(413).json({ error: "Request too large (max 25 MB). Attach fewer or smaller files." });
  if (err?.type === "entity.parse.failed") return res.status(400).json({ error: "Request body must be JSON." });
  next(err);
});

// ---- Serve the built React app (after `npm run build`) on the same port --------

const DIST = path.join(ROOT, "dist");
if (fs.existsSync(path.join(DIST, "index.html"))) {
  app.use(express.static(DIST));
  app.get(/^(?!\/(api|v1)\/).*/, (_req, res) => res.sendFile(path.join(DIST, "index.html")));
}

// ---- Start -------------------------------------------------------------------

const server = app.listen(PORT, HOST, () => {
  console.log(`[api] Copilot API ready on http://localhost:${PORT}/api`);
  console.log(`[api] OpenAI-compatible: base_url http://localhost:${PORT}/v1  (any API key)`);
  const { perMinute, concurrent } = limiter.limits;
  console.log(
    `[api] Rate limit: ${perMinute ? `${perMinute} requests/minute` : "off"}, ${concurrent ? `${concurrent} at a time` : "no concurrency cap"}  (RATE_LIMIT_* in .env)`,
  );
});
server.on("error", (err) => {
  if (err.code === "EADDRINUSE") {
    console.error(`[api] Port ${PORT} is already in use. Close the other app or set API_PORT in .env`);
  } else {
    console.error("[api]", err);
  }
  process.exit(1);
});

async function shutdown() {
  server.close();
  await stopClient();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
