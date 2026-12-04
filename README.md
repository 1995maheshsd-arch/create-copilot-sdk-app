# create-copilot-sdk-app

[![npm](https://img.shields.io/npm/v/create-copilot-sdk-app)](https://www.npmjs.com/package/create-copilot-sdk-app) [![npm downloads](https://img.shields.io/npm/dw/create-copilot-sdk-app)](https://www.npmjs.com/package/create-copilot-sdk-app) [![MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE) [![Buy me a coffee](https://img.shields.io/badge/Buy%20me%20a%20coffee-FFDD00?logo=buymeacoffee&logoColor=000000)](https://buymeacoffee.com/maheshsd)

**No OpenAI key? Prototype AI apps with the GitHub Copilot you already have.**

One command gives you a working React chat app, a local API and an OpenAI-compatible endpoint, all running on your own Copilot subscription through GitHub's official [Copilot SDK](https://www.npmjs.com/package/@microsoft/copilot-sdk). No API key, no cloud setup. The Copilot Free plan works.

```bash
npm create copilot-sdk-app@latest my-poc
```

It creates the project, installs everything, signs you in to Copilot if needed and opens the chat in your browser.

![One command to a working AI prototype](docs/demo.gif)

---

## What can I build with it?

Anything you'd normally need an AI API key to try:

- **A support-ticket summariser:** paste a complaint, get two lines and a suggested reply.
- **An invoice or receipt extractor:** drop in a PDF or photo, get the fields as JSON.
- **An internal FAQ bot:** give it your team's docs as attachments and ask questions.
- **An AI feature in an app you already have:** point its OpenAI settings at your local Copilot.

## What you get

- **React chat app** (Vite): streaming answers, model picker, conversation memory.
- **Images and files in chat:** PNG, JPEG, WebP and GIF images, plus PDF, Word (.docx) and text files. Attach them with a button, by pasting, or by dragging them in.
- **`askCopilot(prompt)`**: one line to get an answer anywhere in your React code.
- **`useCopilotChat()`**: a React hook for a full streaming chat.
- **Local REST API** at `http://localhost:3001/api`, callable from Python, Postman, Angular or anything else on your machine.
- **OpenAI-compatible endpoint** at `http://localhost:3001/v1` for LangChain, LlamaIndex, the OpenAI SDKs and other tools.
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

Once the starter is running, it also speaks the OpenAI API. An app on your machine that already uses OpenAI can try your Copilot by changing two settings and no code:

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

- Supported: `GET /v1/models` and `POST /v1/chat/completions`, including `stream: true`, system messages, chat history, base64 images and **tool calling** (`tools`, `tool_choice`).
- Tool calling works the OpenAI way: Copilot asks for a tool, your app runs it and sends the result back. Tools always run in your app, never in this server. Agent frameworks (LangChain agents, the Vercel AI SDK's tools, the OpenAI SDK's `runTools`) work as-is. Each tool round trip is a separate request, so long agent loops hit the rate limit sooner.
- Model names: use any id from `/v1/models`. An OpenAI name Copilot doesn't have (like `gpt-4o-mini`) falls back to your default model, so existing apps work unchanged.
- Not supported: embeddings, JSON mode / structured outputs, audio and image generation.
- Full runnable example: [examples/openai-app](examples/openai-app).
- Works in both CLI mode and VS Code mode. The server listens on your machine only (127.0.0.1), so it can't be used from other computers.
- It's for trying ideas, not for batch jobs: requests are rate-limited (see below).

## Two ways to connect to Copilot

The starter picks one for you:

- **CLI mode** uses GitHub's official [Copilot SDK](https://www.npmjs.com/package/@microsoft/copilot-sdk). It's the default, and the one to use with a personal Copilot plan (Free works).
- **VS Code mode** uses the included **Copilot POC Bridge** extension, which serves the same local API with the Copilot models you already have in VS Code, through VS Code's official [Language Model API](https://code.visualstudio.com/api/extension-guides/ai/language-model). It's for accounts where Copilot in VS Code is available but Copilot CLI isn't. You click **Allow** once, and VS Code stays open while you work.

Your React code is identical in both modes.

## Does my company allow this?

- **Personal plan (Free, Pro, Pro+):** works out of the box.
- **Copilot Business or Enterprise (a seat from your employer):** your admins decide what's allowed. Each mode follows their settings: CLI mode follows the Copilot CLI policy, and VS Code mode follows the Copilot-in-VS-Code policies (models, quota). Some companies only allow approved VS Code extensions. **If you're not sure this use is allowed, ask your IT or security team before you start.**
- **Your company's AI policy** decides what data you may send to Copilot. Don't paste customer data, source code or secrets into a prototype unless that's allowed.

Every prompt uses **your own** Copilot quota. Copilot is billed by usage, so heavy use eats into your allowance.

## Safety defaults

- The API listens on `127.0.0.1` only, so nobody else on your network can use your Copilot account.
- **Rate-limited:** 20 Copilot requests a minute and 2 at a time by default. GitHub's abuse detection watches for bulk automated use, and accounts that trip it can get a warning or a temporary Copilot suspension. Over the limit, callers get HTTP `429` with `Retry-After`, and OpenAI clients retry on their own. Change it with `RATE_LIMIT_PER_MINUTE` and `RATE_LIMIT_CONCURRENT` in `.env`.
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

## Feedback and ideas

Found a bug or want a template for your use case? [Open an issue](https://github.com/1995maheshsd-arch/create-copilot-sdk-app/issues). If it helped you, a ⭐ on GitHub helps other developers find it.

## Support

This project is free and open source. If it saved you time, you can say thanks with a coffee:

<a href="https://buymeacoffee.com/maheshsd"><img src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png" alt="Buy me a coffee" height="45"></a>

---

Not affiliated with, or endorsed by, GitHub or Microsoft. "GitHub Copilot" is a trademark of GitHub, Inc.

MIT License
