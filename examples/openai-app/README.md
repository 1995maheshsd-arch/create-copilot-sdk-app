# OpenAI app → your local Copilot

A plain OpenAI app with two settings changed: `baseURL = http://localhost:3001/v1`, `apiKey = "copilot"` (any value).

```bash
# terminal 1: start the starter
npx create-copilot-sdk-app my-app
# terminal 2: run this app
npm install
npm start "What is a closure in JavaScript?"
```

## Tool calling

```bash
npm run tools
```

Copilot decides to call `get_weather`, the OpenAI SDK runs it in this app, and Copilot answers using the result.
