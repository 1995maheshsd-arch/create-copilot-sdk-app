// OpenAI-compatible endpoint: lets any local app that already speaks the OpenAI API
// use your Copilot by changing only two settings:
//
//   base_url = http://localhost:3001/v1
//   api_key  = anything (e.g. "copilot") - it is never checked or sent anywhere
//
// Routes: GET /v1/models, GET /v1/models/:id, POST /v1/chat/completions (with or without "stream": true)
// Used by both the CLI-mode server (server/index.mjs) and VS Code mode (bridge-server.js),
// so this file only uses Node built-ins.

"use strict";

const { randomUUID } = require("node:crypto");

const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
const bad = (message, status = 400) => Object.assign(new Error(message), { status });

/** Text from an OpenAI message "content" (a string or an array of parts). Images are collected separately. */
function partsOf(content, images) {
  if (content == null) return "";
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) throw bad('"content" must be a string or an array of parts.');
  const texts = [];
  for (const p of content) {
    if (p?.type === "text" || p?.type === "input_text") texts.push(String(p.text ?? ""));
    else if (p?.type === "image_url" || p?.type === "input_image") {
      const url = typeof p.image_url === "string" ? p.image_url : p.image_url?.url;
      const m = /^data:([^;,]+);base64,(.+)$/s.exec(url || "");
      if (!m) throw bad("Images must be sent as base64 data URLs (data:image/png;base64,...). Web image links are not supported.");
      const mimeType = m[1].toLowerCase();
      if (!IMAGE_TYPES.has(mimeType)) throw bad(`Image type ${mimeType} is not supported. Use PNG, JPEG, WebP or GIF.`);
      if (images) images.push({ name: `image-${images.length + 1}`, mimeType, data: m[2] });
    }
  }
  return texts.join("\n");
}

/**
 * Turns an OpenAI chat request into: instructions, earlier turns, the last user message and its images.
 * @returns {{ system: string, history: {role:"user"|"assistant", text:string}[], text: string, images: object[] }}
 */
function parseChatRequest(body) {
  const messages = body?.messages;
  if (!Array.isArray(messages) || messages.length === 0)
    throw bad('Send JSON like { "model": "gpt-4o", "messages": [{ "role": "user", "content": "Hi" }] }');

  const system = [];
  const history = [];
  let lastUser = -1;
  messages.forEach((m, i) => m?.role === "user" && (lastUser = i));
  if (lastUser === -1) throw bad("The messages list needs at least one message with role \"user\".");

  let text = "";
  const images = [];
  messages.forEach((m, i) => {
    const role = m?.role;
    if (role === "system" || role === "developer") return system.push(partsOf(m.content));
    if (i === lastUser) return (text = partsOf(m.content, images));
    if (role === "user") return history.push({ role: "user", text: partsOf(m.content) });
    if (role === "assistant") {
      const t = partsOf(m.content);
      if (t) history.push({ role: "assistant", text: t });
      return;
    }
    if (role === "tool" || role === "function") history.push({ role: "user", text: `[Tool result]\n${partsOf(m.content)}` });
  });
  // Anything after the last user message (rare) is kept as context.
  if (lastUser < messages.length - 1 && !text) text = "Continue.";
  if (!text && !images.length) throw bad("The last user message is empty.");
  return { system: system.filter(Boolean).join("\n\n"), history, text, images };
}

/** Earlier turns folded into one prompt, for backends that can't take a message list. */
function transcriptPrompt(history, text) {
  if (!history.length) return text;
  const past = history.map((h) => `${h.role === "user" ? "User" : "Assistant"}: ${h.text}`).join("\n\n");
  return `Conversation so far:\n\n${past}\n\nUser: ${text}\n\nReply to the last user message.`;
}

function errorBody(err) {
  const status = err?.status || 500;
  const type =
    status === 400 ? "invalid_request_error" : status === 401 ? "authentication_error" : status === 403 ? "permission_error" : status === 404 ? "not_found_error" : status === 429 ? "rate_limit_error" : "api_error";
  return { status, body: { error: { message: err?.message || String(err), type, param: null, code: null } } };
}

const estimateTokens = (s) => Math.ceil(String(s || "").length / 4);

/**
 * Handles one /v1 request. Returns false if the path isn't an OpenAI route.
 * @param {object} o
 * @param {string} o.method
 * @param {string} o.pathname
 * @param {() => Promise<object>} o.readBody   resolves the parsed JSON body
 * @param {import("node:http").ServerResponse} o.res
 * @param {{ models: () => Promise<{id:string}[]>,
 *           complete: (a: { model?: string, system: string, history: object[], text: string, images: object[],
 *                           signal: AbortSignal, onDelta?: (t: string) => void }) => Promise<string>,
 *           explain?: (err: any) => { status: number, message: string } }} o.backend
 */
async function handleOpenAI({ method, pathname, readBody, res, backend }) {
  const p = pathname.replace(/\/+$/, "");
  if (!/^\/v1(\/|$)/.test(p)) return false;

  const send = (status, body) => {
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(body));
  };
  const fail = (err) => {
    const e = backend.explain && err?.status !== 400 ? { ...backend.explain(err) } : { status: err?.status, message: err?.message };
    const { status, body } = errorBody(Object.assign(new Error(e.message), { status: e.status }));
    if (res.headersSent) {
      res.write(`data: ${JSON.stringify(body)}\n\n`);
      return res.end();
    }
    send(status, body);
  };

  try {
    if (method === "GET" && p === "/v1/models") {
      const list = await backend.models();
      return send(200, { object: "list", data: list.map((m) => ({ id: m.id, object: "model", created: 0, owned_by: "github-copilot" })) }), true;
    }
    const one = method === "GET" && /^\/v1\/models\/(.+)$/.exec(p);
    if (one) {
      const id = decodeURIComponent(one[1]);
      const found = (await backend.models()).find((m) => m.id === id);
      if (!found) return fail(bad(`Model "${id}" isn't available in your Copilot. GET /v1/models lists the ones that are.`, 404)), true;
      return send(200, { id, object: "model", created: 0, owned_by: "github-copilot" }), true;
    }

    if (method === "POST" && p === "/v1/chat/completions") {
      const body = await readBody();
      const req = parseChatRequest(body);

      // Apps often hard-code OpenAI model names (gpt-4o, gpt-4o-mini...). Use it if Copilot has it, else the default model.
      const asked = typeof body.model === "string" ? body.model : "";
      let model;
      if (asked) {
        const ids = (await backend.models().catch(() => [])).map((m) => m.id);
        model = ids.includes(asked) ? asked : undefined;
      }
      const shownModel = model || asked || "copilot";
      const id = `chatcmpl-${randomUUID().replace(/-/g, "")}`;
      const created = Math.floor(Date.now() / 1000);

      const controller = new AbortController();
      res.on("close", () => !res.writableFinished && controller.abort());

      if (body.stream) {
        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          "X-Accel-Buffering": "no",
        });
        const chunk = (delta, finish = null) =>
          res.write(
            `data: ${JSON.stringify({ id, object: "chat.completion.chunk", created, model: shownModel, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`,
          );
        chunk({ role: "assistant", content: "" });
        try {
          let streamed = false;
          const text = await backend.complete({
            ...req,
            model,
            signal: controller.signal,
            onDelta: (t) => {
              streamed = true;
              chunk({ content: t });
            },
          });
          if (!streamed && text) chunk({ content: text });
          chunk({}, "stop");
          res.write("data: [DONE]\n\n");
          res.end();
        } catch (err) {
          if (controller.signal.aborted || err?.aborted) return res.end(), true;
          fail(err);
        }
        return true;
      }

      try {
        const text = await backend.complete({ ...req, model, signal: controller.signal });
        const prompt_tokens = estimateTokens(req.system + req.text + req.history.map((h) => h.text).join(""));
        const completion_tokens = estimateTokens(text);
        send(200, {
          id,
          object: "chat.completion",
          created,
          model: shownModel,
          choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop", logprobs: null }],
          usage: { prompt_tokens, completion_tokens, total_tokens: prompt_tokens + completion_tokens },
        });
      } catch (err) {
        if (controller.signal.aborted || err?.aborted) return res.end(), true;
        fail(err);
      }
      return true;
    }

    fail(
      bad(
        `${method} ${p} isn't supported here. This local Copilot server supports GET /v1/models and POST /v1/chat/completions (streaming too).`,
        404,
      ),
    );
    return true;
  } catch (err) {
    fail(err);
    return true;
  }
}

module.exports = { handleOpenAI, parseChatRequest, transcriptPrompt };
