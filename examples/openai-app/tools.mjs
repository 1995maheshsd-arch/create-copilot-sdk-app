// Tool calling against your local Copilot. Copilot decides when to call get_weather;
// the OpenAI SDK runs it here in your app and sends the result back.
// Run: npm run tools
import OpenAI from "openai";

const client = new OpenAI({
  baseURL: process.env.OPENAI_BASE_URL || "http://localhost:3001/v1",
  apiKey: process.env.OPENAI_API_KEY || "copilot",
});

async function get_weather({ city }) {
  // Your real code would call a weather API. This is a stand-in.
  return { city, temperatureC: 24, sky: "partly cloudy" };
}

const runner = client.chat.completions.runTools({
  model: "gpt-4o",
  messages: [{ role: "user", content: "Should I carry an umbrella in Bengaluru today?" }],
  tools: [
    {
      type: "function",
      function: {
        name: "get_weather",
        description: "Current weather for a city",
        parameters: { type: "object", properties: { city: { type: "string" } }, required: ["city"] },
        function: get_weather,
        parse: JSON.parse,
      },
    },
  ],
});

runner.on("functionToolCall", (call) => console.log(`→ Copilot called ${call.name}(${call.arguments})`));
console.log("Copilot:", await runner.finalContent());
