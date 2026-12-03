import { useCallback, useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { ACCEPT, formatSize, getModels, getStatus, prepareFile, useCopilotChat } from "./copilot";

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
  const [checking, setChecking] = useState(false);
  const [pending, setPending] = useState([]); // files being attached: { id, name, size, status, att?, error? }
  const [dragging, setDragging] = useState(false);
  const { messages, busy, send, stop, reset } = useCopilotChat({ model: model || undefined });
  const ready = Boolean(status?.ready);
  const listRef = useRef(null);
  const inputRef = useRef(null);
  const fileRef = useRef(null);
  const dragDepth = useRef(0);

  const refreshStatus = useCallback((refresh = false, silent = false) => {
    if (!silent) setChecking(true);
    getStatus({ refresh })
      .then((s) => {
        setStatus(s);
        if (s.ready) getModels().then(setModels).catch(() => setModels([]));
      })
      .catch(() =>
        setStatus({
          ok: false,
          signedIn: false,
          ready: false,
          problem: "Can't reach the local API server. Is the Terminal window that started this app still running?",
        }),
      )
      .finally(() => setChecking(false));
  }, []);

  useEffect(() => refreshStatus(), [refreshStatus]);

  // While Copilot isn't ready (e.g. waiting for "Allow" in VS Code), check again every few seconds.
  useEffect(() => {
    if (!status || status.ready) return;
    const t = setInterval(() => refreshStatus(false, true), 4000);
    return () => clearInterval(t);
  }, [status, refreshStatus]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [messages]);

  // ---- attachments -------------------------------------------------------------

  const addFiles = useCallback((fileList) => {
    for (const file of Array.from(fileList || [])) {
      const id = crypto.randomUUID();
      setPending((p) => [...p, { id, name: file.name || "pasted image", size: file.size, status: "reading" }]);
      prepareFile(file)
        .then((att) => setPending((p) => p.map((x) => (x.id === id ? { ...x, status: "ready", att } : x))))
        .catch((err) => setPending((p) => p.map((x) => (x.id === id ? { ...x, status: "error", error: err.message } : x))));
    }
  }, []);

  const removePending = (id) =>
    setPending((p) => {
      const gone = p.find((x) => x.id === id);
      if (gone?.att?.previewUrl) URL.revokeObjectURL(gone.att.previewUrl);
      return p.filter((x) => x.id !== id);
    });

  const readyFiles = pending.filter((p) => p.status === "ready").map((p) => p.att);
  const stillReading = pending.some((p) => p.status === "reading");

  const onDragEnter = (e) => {
    if (!e.dataTransfer?.types?.includes("Files")) return;
    e.preventDefault();
    dragDepth.current += 1;
    setDragging(true);
  };
  const onDragLeave = () => {
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (!dragDepth.current) setDragging(false);
  };
  const onDrop = (e) => {
    e.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    if (ready) addFiles(e.dataTransfer.files);
  };

  // ---- sending -----------------------------------------------------------------------

  const canSend = ready && !busy && !stillReading && (input.trim() || readyFiles.length > 0);

  const submit = (text = input) => {
    if (busy || stillReading || (!text.trim() && !readyFiles.length)) return;
    send(text, readyFiles);
    setInput("");
    setPending([]); // previews stay alive: the sent message still shows them
    inputRef.current?.focus();
  };

  const onKeyDown = (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };

  const onPaste = (e) => {
    if (e.clipboardData?.files?.length) {
      e.preventDefault();
      addFiles(e.clipboardData.files);
    }
  };

  const changeModel = (value) => {
    setModel(value);
    reset();
  };

  return (
    <div className="app" onDragEnter={onDragEnter} onDragOver={(e) => e.preventDefault()} onDragLeave={onDragLeave} onDrop={onDrop}>
      {dragging && (
        <div className="dropzone" aria-hidden="true">
          <div>Drop images, PDFs, Word or text files to attach</div>
        </div>
      )}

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

      {status && !status.ready && (
        <div className="banner">
          <div>
            <strong>{status.signedIn ? "Copilot isn't available yet." : "Not connected to Copilot."}</strong>{" "}
            {status.problem}
          </div>
          <button className="ghost" onClick={() => refreshStatus(true)} disabled={checking}>
            {checking ? "Checking..." : "Check again"}
          </button>
        </div>
      )}

      <main className="messages" ref={listRef}>
        {messages.length === 0 ? (
          <div className="empty">
            <h1>Ask Copilot anything</h1>
            <p>This chat runs on your own GitHub Copilot account, locally. Use it as the starting point for your POC.</p>
            <div className="examples">
              {EXAMPLES.map((ex) => (
                <button key={ex} onClick={() => submit(ex)} disabled={!ready}>
                  {ex}
                </button>
              ))}
            </div>
            <p className="hint">
              Attach images, PDFs, Word or text files with <strong>+</strong>, by pasting, or by dropping them here.
              <br />
              Building your own UI? <code>import {"{ askCopilot }"} from "./copilot"</code> and call{" "}
              <code>await askCopilot("your prompt", {"{ files }"})</code>.
            </p>
          </div>
        ) : (
          messages.map((m) => <Message key={m.id} msg={m} />)
        )}
      </main>

      <footer className="composer">
        {pending.length > 0 && (
          <div className="chips">
            {pending.map((p) => (
              <AttachmentChip key={p.id} item={p} onRemove={() => removePending(p.id)} />
            ))}
          </div>
        )}
        <div className="composer-row">
          <button
            className="attach"
            onClick={() => fileRef.current?.click()}
            disabled={!ready}
            title="Attach images, PDF, Word or text files"
            aria-label="Attach files"
          >
            +
          </button>
          <input
            ref={fileRef}
            type="file"
            multiple
            accept={ACCEPT}
            hidden
            onChange={(e) => {
              addFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <textarea
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            placeholder={ready ? "Message Copilot  (Enter to send, Shift+Enter for a new line)" : "Waiting for Copilot..."}
            rows={1}
            disabled={!ready}
            autoFocus
          />
          {busy ? (
            <button className="primary" onClick={stop}>
              Stop
            </button>
          ) : (
            <button className="primary" onClick={() => submit()} disabled={!canSend}>
              Send
            </button>
          )}
        </div>
      </footer>
    </div>
  );
}

function StatusPill({ status }) {
  if (!status) return <span className="pill">Connecting...</span>;
  const viaVSCode = status.backend === "vscode";
  if (!status.signedIn) return <span className="pill bad">Not signed in</span>;
  if (!status.ready) return <span className="pill bad">{viaVSCode ? "Approve in VS Code" : "Copilot unavailable"}</span>;
  if (viaVSCode)
    return (
      <span className="pill good" title="Answers come from your Copilot in VS Code (Copilot POC Bridge)">
        VS Code Copilot
      </span>
    );
  return (
    <span className="pill good" title={status.authType ? `Copilot CLI · auth: ${status.authType}` : "Copilot CLI"}>
      {status.user ? `@${status.user}` : "Signed in"}
    </span>
  );
}

function FileIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
      <path d="M14 3v5h5" />
    </svg>
  );
}

function AttachmentChip({ item, onRemove }) {
  const { status, att, name, size, error } = item;
  return (
    <div className={`chip ${status}`} title={error || att?.note || name}>
      {att?.kind === "image" ? <img src={att.previewUrl} alt="" /> : <FileIcon />}
      <div className="chip-text">
        <span className="chip-name">{name}</span>
        <span className="chip-meta">
          {status === "reading" ? "Reading..." : status === "error" ? error : `${formatSize(size)}${att?.note ? ` · ${att.note}` : ""}`}
        </span>
      </div>
      <button onClick={onRemove} aria-label={`Remove ${name}`}>
        ×
      </button>
    </div>
  );
}

function Message({ msg }) {
  const isUser = msg.role === "user";
  const images = msg.attachments?.filter((a) => a.kind === "image") || [];
  const files = msg.attachments?.filter((a) => a.kind !== "image") || [];
  return (
    <div className={`msg ${isUser ? "user" : "bot"}`}>
      <div className="bubble">
        {images.length > 0 && (
          <div className="msg-images">
            {images.map((a) => (
              <img key={a.id} src={a.previewUrl} alt={a.name} title={a.name} />
            ))}
          </div>
        )}
        {files.length > 0 && (
          <div className="msg-files">
            {files.map((a) => (
              <span key={a.id} className="msg-file">
                <FileIcon /> {a.name}
              </span>
            ))}
          </div>
        )}
        {isUser ? (
          msg.text && <p>{msg.text}</p>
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
