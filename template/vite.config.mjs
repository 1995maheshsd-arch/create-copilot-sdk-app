import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, ROOT, "");
  const apiPort = Number(env.API_PORT || 3001);

  return {
    root: path.join(ROOT, "client"),
    envDir: ROOT,
    plugins: [react()],
    server: {
      host: "127.0.0.1",
      port: Number(env.UI_PORT || 5173),
      // The React app calls "/api/..." and Vite forwards it to the local Copilot API.
      proxy: {
        "/api": { target: `http://127.0.0.1:${apiPort}`, changeOrigin: true },
      },
    },
    build: {
      outDir: path.join(ROOT, "dist"),
      emptyOutDir: true,
    },
  };
});
