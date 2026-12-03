// Prints whether this machine is signed in to GitHub Copilot.
// Exit code 0 = signed in, 2 = not signed in, 1 = could not check.

import { CopilotClient } from "@microsoft/copilot-sdk";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
if (fs.existsSync(path.join(ROOT, ".env"))) process.loadEnvFile(path.join(ROOT, ".env"));

export async function checkAuth() {
  const client = new CopilotClient({ mode: "coding-agent", observability: { logLevel: "error" } });
  try {
    await client.start();
    return await client.getAuthStatus();
  } finally {
    await client.stop().catch(() => {});
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const s = await checkAuth();
    if (s.isAuthenticated) {
      console.log(`Signed in to GitHub Copilot${s.login ? ` as ${s.login}` : ""} (${s.authType || "unknown method"}).`);
      process.exit(0);
    }
    console.log(`Not signed in to GitHub Copilot.${s.statusMessage ? ` ${s.statusMessage}` : ""}`);
    console.log("Run: npm run login");
    process.exit(2);
  } catch (err) {
    console.error("Could not check Copilot sign-in:", err?.message || err);
    process.exit(1);
  }
}
