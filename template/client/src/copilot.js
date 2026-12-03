// Reusable helpers for your POC. Import these anywhere in the React app:
//
//   import { askCopilot, useCopilotChat } from "./copilot";
//
//   const answer = await askCopilot("Summarise this text: ...");     // simplest
//   const { messages, send, stop, reset } = useCopilotChat();        // full chat with streaming

import { useCallback, useRef, useState } from "react";

const API = "/api";

/** Is the local server up, who is signed in, and does Copilot accept it? { signedIn, ready, problem, user } */
export async function getStatus({ refresh = false } = {}) {
  const r = await fetch(`${API}/health${refresh ? "?refresh" : ""}`);
  return r.json();
}

/** Models your Copilot plan can use: [{ id, name, vision, reasoning }] */
export async function getModels() {
  const r = await fetch(`${API}/models`);
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || "Could not load models");
  return data.models;
}

/**
 * One question, one answer. No memory between calls.
 * @param {string} prompt
 * @param {{ model?: string, system?: string, signal?: AbortSignal }} [opts]
 * @returns {Promise<string>}
 */
export async function askCopilot(prompt, { model, system, signal } = {}) {
  const r = await fetch(`${API}/ask`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt, model, system }),
    signal,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `Request failed (${r.status})`);
  return data.answer;
}

/**
 * Send a chat message and stream the answer.
 * Pass the returned chatId back in to continue the same conversation.
 * @param {{ message: string, chatId?: string, model?: string, system?: string,
 *           onDelta?: (text: string) => void, signal?: AbortSignal }} opts
 * @returns {Promise<{ chatId: string, text: string }>}
 */
export async function streamChat({ message, chatId, model, system, onDelta, signal }) {
  const r = await fetch(`${API}/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message, chatId, model, system }),
    signal,
  });
  if (!r.ok || !r.body) {
    const data = await r.json().catch(() => ({}));
    throw new Error(data.error || `Request failed (${r.status})`);
  }

  const reader = r.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let result = null;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let split;
    while ((split = buffer.indexOf("\n\n")) !== -1) {
      const block = buffer.slice(0, split);
      buffer = buffer.slice(split + 2);
      let event = "message";
      let data = "";
      for (const line of block.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) data += line.slice(5).trim();
      }
      if (!data) continue;
      const payload = JSON.parse(data);
      if (event === "delta") onDelta?.(payload.text);
      else if (event === "done") result = payload;
      else if (event === "error") throw new Error(payload.message);
    }
  }

  if (!result) throw new Error("The connection closed before Copilot finished.");
  return result;
}

/** Forget a conversation on the server. */
export async function endChat(chatId) {
  if (!chatId) return;
  await fetch(`${API}/chat/${encodeURIComponent(chatId)}`, { method: "DELETE" }).catch(() => {});
}

/**
 * React hook for a streaming chat with memory.
 * @param {{ model?: string, system?: string }} [options]
 */
export function useCopilotChat({ model, system } = {}) {
  const [messages, setMessages] = useState([]); // { id, role: "user"|"assistant", text, error? }
  const [busy, setBusy] = useState(false);
  const chatIdRef = useRef(null);
  const abortRef = useRef(null);

  const send = useCallback(
    async (text) => {
      const message = text.trim();
      if (!message || busy) return;
      const userMsg = { id: crypto.randomUUID(), role: "user", text: message };
      const botId = crypto.randomUUID();
      setMessages((m) => [...m, userMsg, { id: botId, role: "assistant", text: "", pending: true }]);
      setBusy(true);

      const controller = new AbortController();
      abortRef.current = controller;
      const update = (fn) => setMessages((m) => m.map((x) => (x.id === botId ? fn(x) : x)));

      try {
        const result = await streamChat({
          message,
          chatId: chatIdRef.current,
          model,
          system,
          signal: controller.signal,
          onDelta: (t) => update((x) => ({ ...x, text: x.text + t })),
        });
        chatIdRef.current = result.chatId;
        update((x) => ({ ...x, text: result.text || x.text, pending: false }));
      } catch (err) {
        if (controller.signal.aborted) update((x) => ({ ...x, pending: false, stopped: true }));
        else update((x) => ({ ...x, pending: false, error: err.message }));
      } finally {
        abortRef.current = null;
        setBusy(false);
      }
    },
    [busy, model, system],
  );

  const stop = useCallback(() => abortRef.current?.abort(), []);

  const reset = useCallback(() => {
    abortRef.current?.abort();
    endChat(chatIdRef.current);
    chatIdRef.current = null;
    setMessages([]);
  }, []);

  return { messages, busy, send, stop, reset };
}
