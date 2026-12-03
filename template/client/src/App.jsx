import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { getModels, getStatus, useCopilotChat } from "./copilot";

const EXAMPLES = [
  "Explain what a REST API is in three bullet points",
  "Write a React hook that debounces a value",
  "Draft a short email asking for POC feedback",
];

export default function App() {
  const [status, setStatus] = useState(null);
  const [models, setModels] = useState([]);
  const [model, setModel] = useState("");
  const [input, setInput] = useState("");
  const { messages, busy, send, stop, reset } = useCopilotChat({ model: model || undefined });
  const listRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    getStatus()
      .then((s) => {
        setStatus(s);
        if (s.signedIn) return getModels().then(setModels);
      })
      .catch(() => setStatus({ ok: false, signedIn: false, message: "Can't reach the local API server." }));
  }, []);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [messages]);

  const submit = (text = input) => {
    if (!text.trim() || busy) return;
    send(text);
    setInput("");
    inputRef.current?.focus();
  };

  const onKeyDown = (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };

  const changeModel = (value) => {
    setModel(value);
    reset();
  };

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="logo" aria-hidden="true" />
          <span>Copilot POC Starter</span>
        </div>
        <div className="controls">
          <StatusPill status={status} />
          <select value={model} onChange={(e) => changeModel(e.target.value)} disabled={!models.length} aria-label="Model">
            <option value="">{status?.defaultModel ? `Default (${status.defaultModel})` : "Default model"}</option>
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
          <button className="ghost" onClick={reset} disabled={!messages.length}>
            New chat
          </button>
        </div>
      </header>

      {status && !status.signedIn && (
        <div className="banner">
          <strong>Not connected to Copilot.</strong> {status.message || ""} Close this app, run{" "}
          <code>npm run login</code> in the project folder (or double-click the start script again), then reload.
        </div>
      )}

      <main className="messages" ref={listRef}>
        {messages.length === 0 ? (
          <div className="empty">
            <h1>Ask Copilot anything</h1>
            <p>This chat runs on your own GitHub Copilot account, locally. Use it as the starting point for your POC.</p>
            <div className="examples">
              {EXAMPLES.map((ex) => (
                <button key={ex} onClick={() => submit(ex)} disabled={!status?.signedIn}>
                  {ex}
                </button>
              ))}
            </div>
            <p className="hint">
              Building your own UI? <code>import {"{ askCopilot }"} from "./copilot"</code> and call{" "}
              <code>await askCopilot("your prompt")</code>.
            </p>
          </div>
        ) : (
          messages.map((m) => <Message key={m.id} msg={m} />)
        )}
      </main>

      <footer className="composer">
        <textarea
          ref={inputRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={status?.signedIn ? "Message Copilot  (Enter to send, Shift+Enter for a new line)" : "Waiting for Copilot sign-in..."}
          rows={1}
          disabled={!status?.signedIn}
          autoFocus
        />
        {busy ? (
          <button className="primary" onClick={stop}>
            Stop
          </button>
        ) : (
          <button className="primary" onClick={() => submit()} disabled={!input.trim() || !status?.signedIn}>
            Send
          </button>
        )}
      </footer>
    </div>
  );
}

function StatusPill({ status }) {
  if (!status) return <span className="pill">Connecting...</span>;
  if (!status.signedIn) return <span className="pill bad">Not signed in</span>;
  return (
    <span className="pill good" title={status.authType ? `Auth: ${status.authType}` : undefined}>
      {status.user ? `@${status.user}` : "Signed in"}
    </span>
  );
}

function Message({ msg }) {
  const isUser = msg.role === "user";
  return (
    <div className={`msg ${isUser ? "user" : "bot"}`}>
      <div className="bubble">
        {isUser ? (
          <p>{msg.text}</p>
        ) : msg.text ? (
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{msg.text}</ReactMarkdown>
        ) : msg.pending ? (
          <span className="typing" aria-label="Copilot is typing">
            <i />
            <i />
            <i />
          </span>
        ) : null}
        {msg.stopped && <div className="note">Stopped.</div>}
        {msg.error && <div className="error">{msg.error}</div>}
      </div>
    </div>
  );
}
