# Copilot POC Bridge (VS Code extension)

Lets your create-copilot-sdk-app project use the **Copilot models you already have in VS Code**. Use it when Copilot CLI is turned off for your account, which is common with a Copilot seat from your employer.

It runs the same local API as CLI mode (`http://127.0.0.1:3001/api`), so your React app and `askCopilot()` work without changes.

## How it works

- It uses VS Code's official [Language Model API](https://code.visualstudio.com/api/extension-guides/ai/language-model). You approve access once, when VS Code asks.
- It follows your Copilot-in-VS-Code plan and settings: the same models, quota and organization policies.
- It listens on `127.0.0.1` only, so nobody else on your network can use it.
- It only starts automatically in folders made by create-copilot-sdk-app. Change that with the `copilotPocBridge.autoStart` setting.

## Commands (Command Palette)

- **Copilot POC Bridge: Allow Copilot access.** The one-time approval. The status bar shows **Copilot POC: Allow** until you've done it.
- **Copilot POC Bridge: Start API / Stop API**
- **Copilot POC Bridge: Show log**

## Install

`npm run dev` installs it for you when VS Code mode is needed. To install it by hand, run:

```bash
code --install-extension vscode-bridge/copilot-poc-bridge.vsix
```

VS Code has to stay open while your POC runs.
