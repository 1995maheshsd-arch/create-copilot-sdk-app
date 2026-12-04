# create-copilot-sdk-app

[![npm](https://img.shields.io/npm/v/create-copilot-sdk-app)](https://www.npmjs.com/package/create-copilot-sdk-app) [![Buy me a coffee](https://img.shields.io/badge/Buy%20me%20a%20coffee-FFDD00?logo=buymeacoffee&logoColor=000000)](https://buymeacoffee.com/maheshsd)

**Build an AI proof-of-concept in 2 minutes, with the GitHub Copilot you already have.**

No OpenAI key, no Azure setup, no server. One command gives you a working React chat app and a local API, both running on your own Copilot subscription through GitHub's official [Copilot SDK](https://www.npmjs.com/package/@microsoft/copilot-sdk).

```bash
npm create copilot-sdk-app@latest my-poc
```

The command creates the project and installs everything. It then signs you in to GitHub Copilot if needed and opens the chat in your browser.

---

## Who it's for

Developers who want to try an AI idea quickly (a support bot, a document summariser, an internal assistant) but don't have an AI API key. Many already have a Copilot seat; this puts it to work for prototypes.

## What you get

- **React chat app** (Vite): streaming answers, model picker, conversation memory.
- **Images and files in chat:** PNG, JPEG, WebP and GIF images, plus PDF, Word (.docx) and text files. Attach them with a button, by pasting, or by dragging them in.
- **`askCopilot(prompt)`**: one line to get an answer anywhere in your React code.
- **`useCopilotChat()`**: a React hook for a full streaming chat.
- **Local REST API** at `http://localhost:3001/api`, callable from Python, Postman, Angular or anything else on your machine.
- **One-click launchers** for Windows, macOS and Linux, for teammates who don't use a terminal.

```jsx
import { askCopilot } from "./copilot";

const summary = await askCopilot(`Summarise this complaint in 2 lines:\n${text}`);
const fields = await askCopilot("Extract the invoice number and total", { files: input.files }); // images, PDF, Word, text
```

```bash
curl -X POST http://localhost:3001/api/ask \
  -H "Content-Type: application/json" \
  -d '{"prompt": "Give me 3 names for a budgeting app"}'
```

## Requirements

- Node.js 22 LTS or newer (20.19+ also works)
- A GitHub account with Copilot. The Free plan works.
- For VS Code mode: VS Code with GitHub Copilot signed in.

## Options

```bash
npm create copilot-sdk-app@latest my-poc -- --no-start    # install, but don't launch
npm create copilot-sdk-app@latest my-poc -- --no-install  # only copy the files
npx create-copilot-sdk-app my-poc                         # same thing with npx
```

When you use `npm create`, put options after `--`.

## Use it from your other apps (OpenAI-compatible)

Once the starter is running, it also speaks the OpenAI API. Any app on your machine that already uses OpenAI can switch to your Copilot by changing two settings and no code:

| Setting | Value |
|---|---|
| Base URL | `http://localhost:3001/v1` |
| API key | anything, e.g. `copilot` (it's ignored) |

```js
// Node (openai package)
const client = new OpenAI({ baseURL: "http://localhost:3001/v1", apiKey: "copilot" });
const r = await client.chat.completions.create({ model: "gpt-4o", messages: [{ role: "user", content: "Hi" }] });
```

```python
# Python (openai package)
client = OpenAI(base_url="http://localhost:3001/v1", api_key="copilot")
```

```bash
# .env style used by many apps and frameworks (LangChain, LlamaIndex, Vercel AI SDK...)
OPENAI_BASE_URL=http://localhost:3001/v1
OPENAI_API_KEY=copilot
```

- Supported: `GET /v1/models` and `POST /v1/chat/completions`, including `stream: true`, system messages, chat history and base64 images.
- Model names: use any id from `/v1/models`. An OpenAI name Copilot doesn't have (like `gpt-4o-mini`) falls back to your default model, so existing apps work unchanged.
- Not supported: embeddings, function/tool calling, JSON mode, audio and image generation.
- Full runnable example: [examples/openai-app](examples/openai-app).
- Works in both CLI mode and VS Code mode. The server listens on your machine only (127.0.0.1), so it can't be used from other computers.

## Works even when Copilot CLI is turned off

It reaches Copilot in one of two ways and picks for you:

- **CLI mode** uses GitHub's official [Copilot SDK](https://www.npmjs.com/package/@microsoft/copilot-sdk). Best for personal Copilot plans (Free works) and for companies that allow Copilot CLI.
- **VS Code mode** uses the included **Copilot POC Bridge** extension, which serves the same local API with the Copilot models you already have in VS Code. It uses VS Code's official [Language Model API](https://code.visualstudio.com/api/extension-guides/ai/language-model). Use it when your company has turned off Copilot CLI but Copilot works in VS Code. You click **Allow** once, and VS Code stays open while you work.

Your React code is identical in both modes.

## Does my company allow this?

- **Personal plan (Free, Pro, Pro+):** works out of the box.
- **Copilot Business or Enterprise:** each mode follows your company's settings. CLI mode follows the Copilot CLI policy; VS Code mode follows the Copilot-in-VS-Code policies (models, quota). Some companies only allow approved VS Code extensions.
- **Your company's AI policy** still decides what data you may send to Copilot.

Every prompt uses **your own** Copilot quota.

## Safety defaults

- The API listens on `127.0.0.1` only, so nobody else on your network can use your Copilot account.
- Copilot's tools are off. It answers questions but can't run commands, edit files or read your project.
- It uses only official APIs (the Copilot SDK, or VS Code's Language Model API), never a reverse-engineered proxy.

## How it works

```
CLI mode:     React app ──/api──▶ local Express server ──▶ @microsoft/copilot-sdk ──▶ GitHub Copilot
VS Code mode: React app ──/api──▶ Copilot POC Bridge (in VS Code) ──▶ vscode.lm ──▶ GitHub Copilot
```

CLI mode signs in with GitHub's device login (`copilot login`). You can also use a fine-grained token with the "Copilot Requests" permission, set as `COPILOT_GITHUB_TOKEN` in `.env`.

## For prototypes only

This is for POCs and demos on your own machine. A production app needs proper API access that your company has approved.

---

## Support

This project is free and open source. If it saved you time, you can say thanks with a coffee:

<a href="https://buymeacoffee.com/maheshsd"><img src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png" alt="Buy me a coffee" height="45"></a>

---

Not affiliated with, or endorsed by, GitHub or Microsoft. "GitHub Copilot" is a trademark of GitHub, Inc.

MIT License
