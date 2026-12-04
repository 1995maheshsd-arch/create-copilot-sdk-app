// A normal OpenAI app. The only change: base URL + a dummy key point it at your local Copilot.
// 1. Start your Copilot starter (npx create-copilot-sdk-app my-app)
// 2. Here: npm install && npm start "your question"
import OpenAI from "openai";

const client = new OpenAI({
  baseURL: process.env.OPENAI_BASE_URL || "http://localhost:3001/v1",
  apiKey: process.env.OPENAI_API_KEY || "copilot", // dummy, never checked
});

const question = process.argv.slice(2).join(" ") || "Give me 3 name ideas for a todo app.";

const models = await client.models.list();
console.log("Models:", models.data.map((m) => m.id).join(", "), "\n");
console.log("You:", question, "\nCopilot: ");

const stream = await client.chat.completions.create({
  model: "gpt-4o", // falls back to your default Copilot model if not available
  stream: true,
  messages: [
    { role: "system", content: "Answer briefly." },
    { role: "user", content: question },
  ],
});
for await (const chunk of stream) process.stdout.write(chunk.choices[0]?.delta?.content || "");
console.log();
