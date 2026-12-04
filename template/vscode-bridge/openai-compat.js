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
 * Turns an OpenAI chat request into instructions, an ordered message list and tool declarations.
 * Message shapes:
 *   { role: "user", text, images? }
 *   { role: "assistant", text, toolCalls?: [{ id, name, arguments }] }   arguments is a JSON string
 *   { role: "tool", toolCallId, name?, text }
 * @returns {{ system: string, messages: object[], tools: {name:string, description:string, parameters:object}[], toolChoice: string|{name:string} }}
 */
function parseChatRequest(body) {
  const input = body?.messages;
  if (!Array.isArray(input) || input.length === 0)
    throw bad('Send JSON like { "model": "gpt-4o", "messages": [{ "role": "user", "content": "Hi" }] }');

  // Tool declarations: { type: "function", function: { name, description, parameters } } (legacy "functions" too).
  let tools = [];
  if (Array.isArray(body.tools)) {
    for (const t of body.tools) {
      if (t?.type && t.type !== "function") throw bad(`Tool type "${t.type}" isn't supported. Only "function" tools work here.`);
      const f = t?.function || {};
      if (!f.name || !/^[a-zA-Z0-9_-]{1,64}$/.test(f.name)) throw bad("Every tool needs a function.name made of letters, digits, _ or - (max 64).");
      tools.push({ name: f.name, description: String(f.description || ""), parameters: f.parameters || { type: "object", properties: {} } });
    }
  } else if (Array.isArray(body.functions)) {
    tools = body.functions.map((f) => ({ name: f.name, description: String(f.description || ""), parameters: f.parameters || { type: "object", properties: {} } }));
  }
  let toolChoice = body.tool_choice ?? body.function_call ?? "auto";
  if (toolChoice && typeof toolChoice === "object") {
    const name = toolChoice.function?.name || toolChoice.name;
    if (!tools.some((t) => t.name === name)) throw bad(`tool_choice names "${name}", which isn't in "tools".`);
    toolChoice = { name };
  }
  if (toolChoice === "none") tools = [];

  const system = [];
  const messages = [];
  let lastUser = -1;
  input.forEach((m, i) => m?.role === "user" && (lastUser = i));

  input.forEach((m, i) => {
    const role = m?.role;
    if (role === "system" || role === "developer") return system.push(partsOf(m.content));
    if (role === "user") {
      const images = i === lastUser ? [] : null;
      const text = partsOf(m.content, images);
      return messages.push(images?.length ? { role: "user", text, images } : { role: "user", text });
    }
    if (role === "assistant") {
      const text = partsOf(m.content);
      const calls = (m.tool_calls || []).map((c) => ({
        id: String(c.id || `call_${randomUUID().slice(0, 8)}`),
        name: String(c.function?.name || ""),
        arguments: typeof c.function?.arguments === "string" ? c.function.arguments : JSON.stringify(c.function?.arguments ?? {}),
      }));
      if (m.function_call) calls.push({ id: `call_${randomUUID().slice(0, 8)}`, name: m.function_call.name, arguments: m.function_call.arguments || "{}" });
      if (text || calls.length) messages.push(calls.length ? { role: "assistant", text, toolCalls: calls } : { role: "assistant", text });
      return;
    }
    if (role === "tool") return messages.push({ role: "tool", toolCallId: String(m.tool_call_id || ""), text: partsOf(m.content) });
    if (role === "function") return messages.push({ role: "tool", toolCallId: "", name: m.name, text: partsOf(m.content) });
  });

  if (!messages.some((m) => m.role === "user")) throw bad('The messages list needs at least one message with role "user".');
  const last = messages[messages.length - 1];
  if (last.role === "user" && !last.text && !last.images?.length) throw bad("The last user message is empty.");
  return { system: system.filter(Boolean).join("\n\n"), messages, tools, toolChoice };
}

/** The whole conversation folded into one prompt, for backends that take a single message. */
function transcriptPrompt(messages) {
  const names = new Map();
  for (const m of messages) for (const c of m.toolCalls || []) names.set(c.id, c.name);
  if (messages.length === 1 && messages[0].role === "user") return messages[0].text;
  const lines = messages.map((m) => {
    if (m.role === "user") return `User: ${m.text}`;
    if (m.role === "tool") return `Result of tool ${m.name || names.get(m.toolCallId) || ""} (call ${m.toolCallId}):\n${m.text}`;
    const calls = (m.toolCalls || []).map((c) => `[Called tool ${c.name} with ${c.arguments}] (call ${c.id})`).join("\n");
    return `Assistant: ${[m.text, calls].filter(Boolean).join("\n")}`;
  });
  const lastRole = messages[messages.length - 1].role;
  const ask = lastRole === "tool" ? "Use the tool results above to continue." : "Reply to the last user message.";
  return `Conversation so far:\n\n${lines.join("\n\n")}\n\n${ask}`;
}

/** Instructions for the model about the caller's tools (used by backends without native tool calling). */
function toolInstructions(tools, toolChoice) {
  if (!tools.length) return "";
  const must = toolChoice === "required" ? " You must call at least one tool." : toolChoice?.name ? ` You must call the tool "${toolChoice.name}".` : "";
  return `The caller has given you tools. When a tool would help, call it instead of guessing.${must} Only call the tools listed for this conversation.`;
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
 *           complete: (a: { model?: string, system: string, messages: object[], tools: object[], toolChoice: any,
 *                           signal: AbortSignal, onDelta?: (t: string) => void })
 *                     => Promise<string | { text: string, toolCalls?: {id?:string, name:string, arguments:any}[] }>,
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

      const run = async (onDelta) => {
        const out = await backend.complete({ ...req, model, signal: controller.signal, onDelta });
        const text = typeof out === "string" ? out : out?.text || "";
        const allowed = new Set(req.tools.map((t) => t.name));
        const toolCalls = (typeof out === "object" && out?.toolCalls ? out.toolCalls : [])
          .filter((c) => allowed.has(c.name))
          .map((c) => ({
            id: c.id || `call_${randomUUID().replace(/-/g, "").slice(0, 24)}`,
            type: "function",
            function: { name: c.name, arguments: typeof c.arguments === "string" ? c.arguments : JSON.stringify(c.arguments ?? {}) },
          }));
        return { text, toolCalls };
      };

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
          const { text, toolCalls } = await run((t) => {
            streamed = true;
            chunk({ content: t });
          });
          if (!streamed && text) chunk({ content: text });
          if (toolCalls.length) {
            toolCalls.forEach((c, index) => chunk({ tool_calls: [{ index, ...c }] }));
            chunk({}, "tool_calls");
          } else chunk({}, "stop");
          res.write("data: [DONE]\n\n");
          res.end();
        } catch (err) {
          if (controller.signal.aborted || err?.aborted) return res.end(), true;
          fail(err);
        }
        return true;
      }

      try {
        const { text, toolCalls } = await run();
        const prompt_tokens = estimateTokens(req.system + req.messages.map((m) => m.text).join(""));
        const completion_tokens = estimateTokens(text);
        send(200, {
          id,
          object: "chat.completion",
          created,
          model: shownModel,
          choices: [
            {
              index: 0,
              message: toolCalls.length
                ? { role: "assistant", content: text || null, tool_calls: toolCalls }
                : { role: "assistant", content: text },
              finish_reason: toolCalls.length ? "tool_calls" : "stop",
              logprobs: null,
            },
          ],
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

module.exports = { handleOpenAI, parseChatRequest, transcriptPrompt, toolInstructions };
