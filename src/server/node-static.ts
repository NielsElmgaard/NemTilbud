import fs from "node:fs";
import path from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import type { Hono } from "hono";

/**
 * Registers Node static asset serving and SPA fallback routing when `staticDir` exists.
 */
export function registerNodeStaticAssets(app: Hono, staticDir?: string): void {
  if (!staticDir || !fs.existsSync(staticDir)) {
    return;
  }

  const resolvedStaticDir = path.resolve(staticDir);
  const relativeRoot = path.relative(process.cwd(), resolvedStaticDir) || ".";
  const indexHtmlPath = path.join(resolvedStaticDir, "index.html");

  app.use("/*", serveStatic({ root: relativeRoot }));

  if (fs.existsSync(indexHtmlPath)) {
    app.get("*", (c) => {
      if (c.req.path === "/api" || c.req.path.startsWith("/api/")) {
        return c.json({ error: "Not found" }, 404);
      }
      return c.html(fs.readFileSync(indexHtmlPath, "utf8"));
    });
  }
}
