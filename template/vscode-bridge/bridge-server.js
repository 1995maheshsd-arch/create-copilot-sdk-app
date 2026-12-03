// Local HTTP API that answers with the Copilot models VS Code already has.
// Same endpoints as the CLI-mode server (server/index.mjs), so the React app works unchanged.
// Plain Node, no dependencies. VS Code specifics are passed in as an `adapter`.

"use strict";

const http = require("node:http");
const { randomUUID } = require("node:crypto");

const CHAT_IDLE_MS = 30 * 60 * 1000;
const MAX_BODY = 2 * 1024 * 1024;
const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

/**
 * @typedef {{ role: "user" | "assistant", text: string }} Msg
 * @typedef {{
 *   status(): Promise<{ models: {id:string,name:string,family?:string}[], consent: "granted"|"denied"|"unknown", problem?: string|null }>,
 *   send(opts: { model?: string, messages: Msg[], signal: AbortSignal, onDelta?: (t: string) => void }): Promise<string>,
 *   defaults(): { systemPrompt?: string, defaultModel?: string }
 * }} Adapter
 */

/**
 * @param {{ port: number, host?: string, adapter: Adapter, log?: (m: string) => void }} opts
 */
function createBridgeServer({ port, host = "127.0.0.1", adapter, log = () => {} }) {
  /** @type {Map<string, { history: Msg[], model?: string, system?: string, busy: boolean, lastUsed: number }>} */
  const chats = new Map();

  const sweeper = setInterval(() => {
    const now = Date.now();
    for (const [id, c] of chats) if (!c.busy && now - c.lastUsed > CHAT_IDLE_MS) chats.delete(id);
  }, 60 * 1000);
  sweeper.unref?.();

  const json = (res, status, body) => {
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(body));
  };

  const readBody = (req) =>
    new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on("data", (c) => {
        size += c.length;
        if (size > MAX_BODY) {
          reject(Object.assign(new Error("Request body too large"), { status: 413 }));
          req.destroy();
        } else chunks.push(c);
      });
      req.on("end", () => {
        if (!chunks.length) return resolve({});
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
        } catch {
          reject(Object.assign(new Error("Body must be JSON"), { status: 400 }));
        }
      });
      req.on("error", reject);
    });

  /** Builds the message list: optional instructions first (the LM API has no system role). */
  function buildMessages(system, history, message) {
    const parts = [adapter.defaults().systemPrompt, system].filter(Boolean).join("\n\n");
    const msgs = [];
    if (parts) {
      msgs.push({ role: "user", text: `Instructions for this conversation:\n${parts}` });
      msgs.push({ role: "assistant", text: "Understood." });
    }
    return msgs.concat(history, [{ role: "user", text: message }]);
  }

  async function readiness() {
    const s = await adapter.status();
    const hasModels = s.models.length > 0;
    let problem = s.problem || null;
    if (!problem && !hasModels)
      problem = "VS Code has no Copilot models. Sign in to GitHub Copilot in VS Code (Accounts menu, bottom left) and check that Copilot Chat works there.";
    if (!problem && s.consent === "denied")
      problem = "VS Code is blocking this extension from using Copilot. Run 'Copilot POC Bridge: Allow Copilot access' from the Command Palette, or allow it under Extensions > Copilot POC Bridge > Manage Language Model Access.";
    if (!problem && s.consent === "unknown")
      problem = "One-time approval needed: in VS Code, click 'Copilot POC: Allow' in the status bar (bottom), then click Allow.";
    return { ...s, ready: hasModels && s.consent === "granted", problem };
  }

  async function guardReady() {
    const r = await readiness();
    if (!r.ready) throw Object.assign(new Error(r.problem), { status: r.models.length ? 403 : 503 });
  }

  const server = http.createServer(async (req, res) => {
    const origin = req.headers.origin;
    if (origin && LOCAL_ORIGIN.test(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type");
      res.setHeader("Access-Control-Allow-Methods", "GET,POST,DELETE,OPTIONS");
    }
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      return res.end();
    }

    const url = new URL(req.url || "/", "http://localhost");
    const route = `${req.method} ${url.pathname}`;

    try {
      if (route === "GET /api/health") {
        const r = await readiness();
        const d = adapter.defaults();
        return json(res, 200, {
          ok: true,
          backend: "vscode",
          signedIn: r.models.length > 0,
          ready: r.ready,
          consent: r.consent,
          problem: r.problem,
          user: null,
          authType: "vscode",
          defaultModel: d.defaultModel || null,
        });
      }

      if (route === "GET /api/models") {
        const s = await adapter.status();
        return json(res, 200, { models: s.models.map((m) => ({ id: m.id, name: m.name || m.id, vision: false, reasoning: false })) });
      }

      if (route === "POST /api/ask") {
        const { prompt, model, system } = await readBody(req);
        if (!prompt || typeof prompt !== "string") return json(res, 400, { error: 'Send JSON like { "prompt": "your question" }' });
        await guardReady();
        const controller = new AbortController();
        res.on("close", () => !res.writableFinished && controller.abort());
        const answer = await adapter.send({ model, messages: buildMessages(system, [], prompt), signal: controller.signal });
        return json(res, 200, { answer });
      }

      if (route === "POST /api/chat") {
        const { message, chatId, model, system } = await readBody(req);
        if (!message || typeof message !== "string") return json(res, 400, { error: 'Send JSON like { "message": "your question" }' });

        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          "X-Accel-Buffering": "no",
        });
        const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        const ping = setInterval(() => res.write(": ping\n\n"), 15000);
        const controller = new AbortController();
        res.on("close", () => !res.writableFinished && controller.abort());

        let id = chatId;
        let chat = id && chats.get(id);
        if (chat && model && model !== chat.model) chat = undefined; // model changed: fresh chat
        if (!chat) {
          id = id || randomUUID();
          chat = { history: [], model, system, busy: false, lastUsed: Date.now() };
          chats.set(id, chat);
        }

        let started = false;
        try {
          if (chat.busy) throw Object.assign(new Error("This chat is still answering the previous message."), { status: 409 });
          await guardReady();
          chat.busy = true;
          started = true;
          chat.lastUsed = Date.now();
          const text = await adapter.send({
            model: chat.model,
            messages: buildMessages(chat.system, chat.history, message),
            signal: controller.signal,
            onDelta: (t) => send("delta", { text: t }),
          });
          chat.history.push({ role: "user", text: message }, { role: "assistant", text });
          send("done", { chatId: id, text });
        } catch (err) {
          if (!controller.signal.aborted) send("error", { message: err.message || String(err) });
        } finally {
          if (started) chat.busy = false;
          chat.lastUsed = Date.now();
          clearInterval(ping);
          res.end();
        }
        return;
      }

      const del = req.method === "DELETE" && url.pathname.match(/^\/api\/chat\/([^/]+)$/);
      if (del) return json(res, 200, { closed: chats.delete(decodeURIComponent(del[1])) });

      if (url.pathname.startsWith("/api")) return json(res, 404, { error: "Unknown API route" });
      return json(res, 404, { error: "This is the Copilot POC Bridge API. Use /api/health, /api/ask or /api/chat." });
    } catch (err) {
      if (res.headersSent) return res.end();
      if (err?.aborted) return res.end();
      log(`[error] ${route}: ${err?.message || err}`);
      return json(res, err?.status || 500, { error: err?.message || String(err) });
    }
  });

  return {
    server,
    get chats() {
      return chats;
    },
    start() {
      return new Promise((resolve, reject) => {
        const onError = (err) => reject(err);
        server.once("error", onError);
        server.listen(port, host, () => {
          server.off("error", onError);
          log(`Copilot POC Bridge API on http://${host}:${port}/api`);
          resolve();
        });
      });
    },
    stop() {
      clearInterval(sweeper);
      return new Promise((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      });
    },
  };
}

module.exports = { createBridgeServer };
