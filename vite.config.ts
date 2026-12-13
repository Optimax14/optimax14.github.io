import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import fs from "node:fs";
import path from "path";
import { defineConfig } from "vite";

// dev only: the page posts frame telemetry here (see client/src/lib/devtelemetry.ts), written
// outside the repo so real-browser glitches can be studied afterwards
const telemetry = {
  name: "dev-telemetry",
  apply: "serve" as const,
  configureServer(server: { middlewares: { use: (path: string, fn: (req: NodeJS.ReadableStream & { method?: string }, res: { statusCode: number; end: () => void }) => void) => void } }) {
    const dir = path.join(process.env.HOME || "/tmp", ".cache", "yarncat-staging");
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "telemetry.jsonl");
    server.middlewares.use("/__telemetry", (req, res) => {
      if (req.method !== "POST") { res.statusCode = 405; res.end(); return; }
      let body = "";
      req.on("data", (c: Buffer) => (body += c));
      req.on("end", () => { fs.appendFile(file, body.trim() + "\n", () => {}); res.statusCode = 204; res.end(); });
    });
  },
};

const plugins = [react(), tailwindcss(), telemetry];

function computeBase() {
  // 1) Honor explicit override
  if (process.env.VITE_BASE) return process.env.VITE_BASE;

  // 2) Derive from GitHub repo context (Actions)
  const repo = process.env.GITHUB_REPOSITORY; // e.g. owner/name
  if (repo) {
    const [owner, name] = repo.split("/");
    if (owner && name) {
      const isUserSite =
        name.toLowerCase() === `${owner.toLowerCase()}.github.io`;
      return isUserSite ? "/" : `/${name}/`;
    }
  }

  // 3) Default for local dev
  return "/";
}

export default defineConfig({
  plugins,
  base: computeBase(),
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "client", "src"),
      "@shared": path.resolve(import.meta.dirname, "shared"),
      "@assets": path.resolve(import.meta.dirname, "attached_assets"),
    },
  },
  envDir: path.resolve(import.meta.dirname),
  root: path.resolve(import.meta.dirname, "client"),
  build: {
    outDir: path.resolve(import.meta.dirname, "dist/public"),
    emptyOutDir: true,
  },
  server: {
    port: 3000,
    strictPort: false, // Will find next available port if 3000 is busy
    host: true,
    allowedHosts: [
      ".manuspre.computer",
      ".manus.computer",
      ".manus-asia.computer",
      ".manuscomputer.ai",
      ".manusvm.computer",
      "localhost",
      "127.0.0.1",
    ],
    fs: {
      strict: true,
      deny: ["**/.*"],
    },
  },
});
