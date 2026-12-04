# Copilot POC

A local setup for building AI proof-of-concepts on top of **your own GitHub Copilot subscription**. Created with [`create-copilot-sdk-app`](https://www.npmjs.com/package/create-copilot-sdk-app).

You get:

- **A React chat app** that streams answers, lets you pick a model, remembers the conversation and accepts images, PDF, Word and text files.
- **A local Copilot API** (`http://localhost:3001/api`) that any app on your machine can call.
- **Ready-made helpers** (`askCopilot`, `useCopilotChat`) to drop Copilot into your own POC screens.

Everything runs on your laptop. Each developer signs in with their own GitHub account and uses their own Copilot quota. You don't need API keys, a server or any hosting.

---

## Start it

From a terminal in this folder:

```bash
npm run dev
```

Or double-click a launcher:

| Your computer | Double-click |
|---|---|
| Windows | `Start-Windows.bat` |
| macOS | `Start-Mac.command` (first time only: right-click → **Open** → **Open**) |
| Linux | `start.sh` (or run `./start.sh` in a terminal) |

**First run** (about 2 minutes):

1. Installs dependencies.
2. Checks whether you're signed in to GitHub Copilot. If you aren't, it shows a one-time code and opens `github.com/login/device`. Paste the code there, click **Authorize**, then return to the window.
3. Starts the API and opens the chat in your browser.

**Later runs:** the chat opens in a few seconds.

To stop, press **Ctrl+C** or close the window.

**Before you start, you need:**

- [Node.js](https://nodejs.org) 22 LTS or newer (20.19+ also works). The start script opens the download page if Node is missing.
- A GitHub account with Copilot access. The free plan works.

---

## Use it in your POC

### 1. Simplest: one question, one answer

```jsx
import { askCopilot } from "./copilot";

const summary = await askCopilot(`Summarise this customer complaint in 2 lines:\n${text}`);
```

Optional settings: `askCopilot(prompt, { model: "gpt-5", system: "Reply in JSON only" })`.

### Attach images and files

The chat accepts **images** (PNG, JPEG, WebP, GIF), **PDF**, **Word (.docx)** and **text files** (txt, md, csv, json, code). Use the **+** button, paste them, or drag them onto the page.

In your own code, pass `File` objects straight from an `<input type="file">`:

```jsx
import { askCopilot } from "./copilot";

const answer = await askCopilot("Extract the invoice number and total", { files: input.files });
```

How files are handled:

- **Images** go to the model as images. Pick a model that can read images. Images larger than 2048 px are resized first.
- **PDF and Word files** are turned into text in the browser. Scanned PDFs have no text, so attach screenshots of their pages instead.
- **Limits:** 10 files per message, 5 MB per image, about 120,000 characters per document.

### 2. Full chat with streaming and memory

```jsx
import { useCopilotChat } from "./copilot";

function SupportBot() {
  const { messages, busy, send, stop, reset } = useCopilotChat({
    system: "You are a support assistant for ACME Bank. Be brief.",
  });
  // render messages, call send("text") on submit
}
```

`client/src/App.jsx` is a complete working example. Copy it, rename it and change it for your idea.

### 3. From any other app (Python, Postman, Angular, curl...)

The API listens on `http://localhost:3001`.

**Ask once (JSON):**

```bash
curl -X POST http://localhost:3001/api/ask \
  -H "Content-Type: application/json" \
  -d '{"prompt": "Give me 3 names for a budgeting app"}'
# → {"answer": "..."}
```

**Chat with streaming (Server-Sent Events):**

```bash
curl -N -X POST http://localhost:3001/api/chat \
  -H "Content-Type: application/json" \
  -d '{"message": "Hi! Remember my name is Asha."}'
# → event: delta  data: {"text":"Hi"} ...
# → event: done   data: {"chatId":"...","text":"..."}
```

To continue the same conversation, send `"chatId"` back with your next message.

**With attachments.** Add an `attachments` array to `/api/ask` or `/api/chat`:

```json
{
  "prompt": "What's in this picture, and what do the notes say?",
  "attachments": [
    { "name": "photo.png", "mimeType": "image/png", "data": "<base64>" },
    { "name": "notes.txt", "mimeType": "text/plain", "data": "<base64>" },
    { "name": "report.pdf", "text": "<text you extracted from the PDF>" }
  ]
}
```

Images and text files can be sent as base64 `data`. Other documents, such as PDF and Word, must be sent as `text`.

| Endpoint | What it does |
|---|---|
| `GET /api/health` | Server status and the signed-in GitHub user |
| `GET /api/models` | Models your Copilot plan can use |
| `POST /api/ask` | `{ prompt, attachments?, model?, system? }` → `{ answer }` |
| `POST /api/chat` | `{ message, attachments?, chatId?, model?, system? }` → streamed answer |
| `DELETE /api/chat/:chatId` | Ends a conversation |

Other apps running on `localhost` (any port) can call the API directly. CORS is already allowed for them.

---

## Settings (optional)

Copy `.env.example` to `.env` and edit it:

| Setting | Default | Purpose |
|---|---|---|
| `COPILOT_MODE` | `auto` | `auto`, `cli` or `vscode` (see "Two ways to reach Copilot") |
| `API_PORT` | `3001` | Port for the Copilot API |
| `UI_PORT` | `5173` | Port for the React app |
| `DEFAULT_MODEL` | Copilot's default | Model used when none is picked |
| `SYSTEM_PROMPT` | empty | Instructions added to every conversation |
| `RATE_LIMIT_PER_MINUTE` | `20` | Copilot requests allowed per minute (0 = off) |
| `RATE_LIMIT_CONCURRENT` | `2` | Requests answered at once; extra ones wait in line (0 = off) |
| `COPILOT_GITHUB_TOKEN` | empty | Sign in with a token instead of the browser (see below) |

Restart the app after you change `.env`.

### Why there's a rate limit

GitHub's abuse detection watches for bulk automated use of Copilot, and accounts that trip it can get a warning or a temporary Copilot suspension. The local API therefore keeps requests at a human pace by default. Over the per-minute limit, callers get HTTP `429` with a `Retry-After` header (OpenAI clients wait and retry on their own). The defaults are conservative guesses, not numbers published by GitHub. This is a prototyping tool: don't point batch jobs or production traffic at it.

---

## Useful commands

```bash
npm run dev      # same as the start scripts (picks CLI or VS Code mode)
npm run vscode   # always use VS Code mode
npm run cli      # always use CLI mode
npm run check    # does Copilot accept my sign-in?
npm run login    # sign in again, or switch GitHub account
npm run build    # build the React app into dist/
npm run serve    # serve the built app + API together on http://localhost:3001
```

---

## Two ways to reach Copilot

`npm run dev` picks one for you (`COPILOT_MODE=auto`):

| Mode | How it works | Use it when |
|---|---|---|
| **CLI mode** | The local API uses GitHub's official Copilot SDK, which runs on the Copilot CLI engine. | Personal Copilot (Free, Pro, Pro+), or your company allows **Copilot CLI**. |
| **VS Code mode** | A small VS Code extension, the **Copilot POC Bridge**, serves the same local API with the Copilot models you already have in VS Code. It uses VS Code's official Language Model API. | Your company has turned **Copilot CLI** off but Copilot in VS Code works. |

Both modes serve the same API on `http://localhost:3001/api`, so your React code doesn't change.

**VS Code mode, step by step.** `npm run dev` does steps 1 and 2 for you:

1. Installs the bridge extension from `vscode-bridge/copilot-poc-bridge.vsix`.
2. Opens this folder in VS Code. The bridge starts automatically.
3. **One time only:** click **Copilot POC: Allow** in VS Code's status bar (bottom right), then click **Allow**.
4. Keep VS Code open while you use the app.

To choose a mode yourself, run `npm run vscode` or `npm run cli`, or set `COPILOT_MODE` in `.env`.

---

## Does my company allow this?

- **Personal Copilot plan (Free, Pro, Pro+):** works out of the box in CLI mode.
- **Copilot Business or Enterprise (seat from your employer):** your admins decide what's allowed.
  - **No Copilot CLI on your seat?** VS Code mode is an option where your company allows Copilot in VS Code for this kind of use. It follows your company's Copilot-in-VS-Code settings: the same models, quota and policies. If you're not sure, ask your admin first.
  - Some companies only allow approved VS Code extensions. If the bridge can't be installed, ask your admin.
- **Company AI policy:** check what data you're allowed to send to Copilot before you paste customer data, source code or secrets into a POC.

This is a tool for prototypes. A production app needs proper API access that your company has approved.

---

## Troubleshooting

**"Not signed in to GitHub Copilot"**
Run `npm run login` in the project folder, or double-click the start script again.

**VS Code mode: "Approve in VS Code"**
In VS Code, click **Copilot POC: Allow** in the status bar, then click **Allow**. The page updates by itself. You can also run **Copilot POC Bridge: Allow Copilot access** from the Command Palette.

**VS Code mode: "'code' command not found"**
On macOS, open VS Code's Command Palette and run **Shell Command: Install 'code' command in PATH**. Or install `vscode-bridge/copilot-poc-bridge.vsix` by hand (Extensions view > **...** > **Install from VSIX**), open this folder in VS Code, and run `npm run dev` again.

**VS Code mode: status bar says "port busy"**
Something else is using port 3001, maybe CLI mode running in another window. Close it, or change `API_PORT` in `.env`.

**"Copilot isn't available yet" or "403: not authorized to use this Copilot feature"**
In CLI mode, this usually means one of two things:
- **You're signed in through the GitHub CLI (`gh`).** Copilot often rejects that login. Run `npm run login`, then start again.
- **Copilot CLI isn't enabled for your account.** For a company seat, that's your admins' choice. If Copilot in VS Code is allowed for this kind of use, try VS Code mode: `npm run vscode`.

`npm run check` tells you whether Copilot CLI accepts your sign-in.

**Token sign-in.** If the browser sign-in doesn't work for you, you can use a token instead. Create a **fine-grained** personal access token on your personal account with the **Copilot Requests** permission, then put it in `.env` as `COPILOT_GITHUB_TOKEN=github_pat_...`. Classic tokens (`ghp_...`) are not supported.

**Login conflicts with an existing token.** If `GH_TOKEN` or `GITHUB_TOKEN` is already set on your machine for another tool, Copilot uses that token first. Remove it or replace it if sign-in keeps failing.

**"Copilot refused the request" or policy errors**
On Copilot Business or Enterprise, your organization admin must allow the Copilot CLI/SDK and the model you picked. Choose **Default model** or ask your admin.

**Limit reached**
Every message uses your own Copilot premium-request quota. Pick a cheaper model or wait for the quota to reset.

**Port already in use**
Change `API_PORT` or `UI_PORT` in `.env`.

**`npm install` fails at work**
Your network probably needs a proxy. Set it with `npm config set proxy http://your-proxy:port` and `npm config set https-proxy http://your-proxy:port`, then try again.

**macOS says the file "can't be opened"**
Right-click `Start-Mac.command` → **Open** → **Open**. You only need to do this once. If it still won't run, open Terminal in the folder and run `chmod +x Start-Mac.command start.sh`.

---

## How it works

```
React app (localhost:5173)
   │  fetch("/api/...")        ← Vite forwards /api to the local API
   ▼
Local API (localhost:3001)
   ├─ CLI mode:     server/index.mjs ─▶ @microsoft/copilot-sdk ─▶ Copilot CLI sign-in
   └─ VS Code mode: Copilot POC Bridge (inside VS Code) ─▶ vscode.lm ─▶ your VS Code Copilot
                                   ▼
                          GitHub Copilot ─▶ the AI model
```

**Safety defaults:**

- The API only listens on `127.0.0.1`, so other people on your network can't use your Copilot account.
- Copilot's tools are switched off in both modes. It only answers questions. It can't run commands, edit files or read your project.
- Conversations live in memory and are cleared after 30 minutes of inactivity or when the server stops.

**Data policy:** don't paste customer data, secrets or anything your company's AI policy doesn't allow.

---

## Project layout

```
Start-Windows.bat / Start-Mac.command / start.sh   one-click launchers
scripts/launch.mjs     checks Node → signs in → starts API + React → opens browser
scripts/check-auth.mjs sign-in check (npm run check)
vscode-bridge/         VS Code mode: the Copilot POC Bridge extension (.vsix + source)
server/index.mjs       REST + streaming API (CLI mode)
server/copilot.mjs     Copilot SDK wrapper (sessions, streaming, errors)
client/src/copilot.js  askCopilot(), streamChat(), useCopilotChat()
client/src/attachments.js  reads images, PDF, Word and text files for sending
client/src/App.jsx     the example chat UI. Copy it for your POC.
.env.example           optional settings
```
