# create-copilot-sdk-app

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
- **`askCopilot(prompt)`**: one line to get an answer anywhere in your React code.
- **`useCopilotChat()`**: a React hook for a full streaming chat.
- **Local REST API** at `http://localhost:3001/api`, callable from Python, Postman, Angular or anything else on your machine.
- **One-click launchers** for Windows, macOS and Linux, for teammates who don't use a terminal.

```jsx
import { askCopilot } from "./copilot";

const summary = await askCopilot(`Summarise this complaint in 2 lines:\n${text}`);
```

```bash
curl -X POST http://localhost:3001/api/ask \
  -H "Content-Type: application/json" \
  -d '{"prompt": "Give me 3 names for a budgeting app"}'
```

## Requirements

- Node.js 22 LTS or newer (20.19+ also works)
- A GitHub account with Copilot. The Free plan works.

## Options

```bash
npm create copilot-sdk-app@latest my-poc -- --no-start    # install, but don't launch
npm create copilot-sdk-app@latest my-poc -- --no-install  # only copy the files
npx create-copilot-sdk-app my-poc                         # same thing with npx
```

When you use `npm create`, put options after `--`.

## Does my company allow this?

It depends on how you get Copilot:

- **Personal plan (Free, Pro, Pro+):** works out of the box.
- **Copilot Business or Enterprise (seat from your employer):** the Copilot SDK runs on the same engine as **Copilot CLI**, and your admins decide whether Copilot CLI is allowed. If it's turned off, this won't work. That's intended, so ask your admin rather than trying to get around it.
- **Your company's AI policy** still decides what data you may send to Copilot.

Every prompt uses **your own** Copilot premium-request quota.

## Safety defaults

- The API listens on `127.0.0.1` only, so nobody else on your network can use your Copilot account.
- Copilot's tools are off. It answers questions but can't run commands, edit files or read your project.
- It uses GitHub's official SDK, not a reverse-engineered proxy.

## How it works

```
React app ──/api──▶ local Express server ──▶ @microsoft/copilot-sdk ──▶ your Copilot sign-in ──▶ GitHub Copilot
```

Sign-in uses GitHub's device login (`copilot login`). You can also use a fine-grained token with the "Copilot Requests" permission, set as `COPILOT_GITHUB_TOKEN` in `.env`.

## For prototypes only

This is for POCs and demos on your own machine. A production app needs proper API access that your company has approved.

---

Not affiliated with, or endorsed by, GitHub or Microsoft. "GitHub Copilot" is a trademark of GitHub, Inc.

MIT License
