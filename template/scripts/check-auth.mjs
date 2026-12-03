// Checks that this machine can really use GitHub Copilot: signed in AND accepted by Copilot.
// Exit code 0 = ready, 2 = not signed in, 3 = signed in but Copilot refused, 1 = could not check.

import { CopilotClient } from "@microsoft/copilot-sdk";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { shortError } from "../server/errors.mjs";

export { shortError };

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
if (fs.existsSync(path.join(ROOT, ".env"))) process.loadEnvFile(path.join(ROOT, ".env"));

/**
 * @returns {Promise<{ auth: import("@microsoft/copilot-sdk").GetAuthStatusResponse, ready: boolean, error?: string }>}
 */
export async function checkCopilot() {
  const client = new CopilotClient({ mode: "coding-agent", observability: { logLevel: "error" } });
  try {
    await client.start();
    const auth = await client.getAuthStatus();
    if (!auth.isAuthenticated) return { auth, ready: false };
    try {
      await client.listModels(); // a real call to Copilot: proves the sign-in is accepted
      return { auth, ready: true };
    } catch (err) {
      return { auth, ready: false, error: shortError(err) };
    }
  } finally {
    await client.stop().catch(() => {});
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { auth, ready, error } = await checkCopilot();
    const who = auth.login ? ` as ${auth.login}` : "";
    const how = auth.authType === "gh-cli" ? "GitHub CLI login" : auth.authType || "unknown method";
    if (ready) {
      console.log(`Ready: signed in to GitHub Copilot${who} (${how}).`);
      process.exit(0);
    }
    if (!auth.isAuthenticated) {
      console.log("Not signed in to GitHub Copilot. Run: npm run login");
      process.exit(2);
    }
    console.log(`Signed in${who} (${how}), but Copilot refused: ${error}`);
    console.log("Run: npm run login   (and check https://github.com/settings/copilot)");
    process.exit(3);
  } catch (err) {
    console.error("Could not check Copilot:", err?.message || err);
    process.exit(1);
  }
}
