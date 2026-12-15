import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { build } from "vite";
import { describe, expect, it } from "vitest";
import viteConfig from "../../vite.config.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const PUBLIC_DIR = path.join(REPO_ROOT, "public");
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

interface WebManifestIcon {
  src: string;
  sizes: string;
  type?: string;
  purpose?: string;
}

interface WebManifest {
  name?: string;
  short_name?: string;
  display?: string;
  start_url?: string;
  scope?: string;
  theme_color?: string;
  background_color?: string;
  icons?: WebManifestIcon[];
}

function readPngDimensions(filePath: string): { width: number; height: number } {
  const buf = fs.readFileSync(filePath);
  expect(buf.length).toBeGreaterThanOrEqual(24);
  expect(buf.subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true);
  expect(buf.subarray(12, 16).toString("ascii")).toBe("IHDR");
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

describe("PWA web app manifest and icons", () => {
  it("provides a valid webmanifest with required fields and valid PNG icons", () => {
    const manifestPath = path.join(PUBLIC_DIR, "manifest.webmanifest");
    expect(fs.existsSync(manifestPath)).toBe(true);

    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as WebManifest;

    expect(manifest.name).toBe("NemTilbud — Samlet tilbudsavis");
    expect(manifest.short_name).toBe("NemTilbud");
    expect(manifest.display).toBe("standalone");
    expect(manifest.start_url).toBe("/");
    expect(manifest.scope).toBe("/");
    expect(manifest.theme_color).toBe("#0f5c43");
    expect(manifest.background_color).toBe("#f6f7f9");

    const icons = manifest.icons ?? [];
    expect(icons.length).toBeGreaterThanOrEqual(3);

    expect(
      icons.some(
        (icon) =>
          icon.sizes === "192x192" &&
          icon.type === "image/png" &&
          (icon.purpose ?? "any").includes("any"),
      ),
    ).toBe(true);

    expect(
      icons.some(
        (icon) =>
          icon.sizes === "512x512" &&
          icon.type === "image/png" &&
          (icon.purpose ?? "any").includes("any"),
      ),
    ).toBe(true);

    expect(
      icons.some(
        (icon) =>
          icon.sizes === "512x512" &&
          icon.type === "image/png" &&
          icon.purpose === "maskable",
      ),
    ).toBe(true);

    for (const icon of icons) {
      expect(icon.src.startsWith("/")).toBe(true);
      const iconPath = path.join(PUBLIC_DIR, icon.src.replace(/^\//, ""));
      expect(fs.existsSync(iconPath)).toBe(true);
      const dims = readPngDimensions(iconPath);
      expect(`${dims.width}x${dims.height}`).toBe(icon.sizes);
    }
  });

  it("links the manifest, apple-touch-icon, and mobile PWA meta tags in index.html", () => {
    const html = fs.readFileSync(path.join(REPO_ROOT, "index.html"), "utf8");
    const parseAttrs = (tag: string): Record<string, string> => {
      const attrs: Record<string, string> = {};
      for (const match of tag.matchAll(/([a-zA-Z0-9_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
        const key = match[1]?.toLowerCase();
        const val = match[2] ?? match[3] ?? "";
        if (key) attrs[key] = val;
      }
      return attrs;
    };

    const links = [...html.matchAll(/<link\b[^>]*>/gi)].map((m) => parseAttrs(m[0]));
    const metas = [...html.matchAll(/<meta\b[^>]*>/gi)].map((m) => parseAttrs(m[0]));

    expect(links).toContainEqual(
      expect.objectContaining({ rel: "manifest", href: "/manifest.webmanifest" }),
    );
    expect(links).toContainEqual(
      expect.objectContaining({
        rel: "apple-touch-icon",
        sizes: "180x180",
        href: "/icons/apple-touch-icon.png",
      }),
    );

    const appleTouchIconPath = path.join(PUBLIC_DIR, "icons/apple-touch-icon.png");
    expect(fs.existsSync(appleTouchIconPath)).toBe(true);
    expect(readPngDimensions(appleTouchIconPath)).toEqual({ width: 180, height: 180 });

    expect(metas).toContainEqual(
      expect.objectContaining({ name: "theme-color", content: "#0f5c43" }),
    );
    expect(metas).toContainEqual(
      expect.objectContaining({ name: "apple-mobile-web-app-capable", content: "yes" }),
    );
    expect(metas).toContainEqual(
      expect.objectContaining({ name: "mobile-web-app-capable", content: "yes" }),
    );
    expect(metas).toContainEqual(
      expect.objectContaining({ name: "apple-mobile-web-app-status-bar-style", content: "default" }),
    );
    expect(metas).toContainEqual(
      expect.objectContaining({ name: "apple-mobile-web-app-title", content: "NemTilbud" }),
    );
  });

  it("outputs manifest.webmanifest and all referenced icons in the Vite production build", async () => {
    expect(viteConfig.build?.outDir).toBe("dist/client");

    const tempOutDir = fs.mkdtempSync(path.join(os.tmpdir(), "nemtilbud-pwa-build-"));
    try {
      await build({
        configFile: path.join(REPO_ROOT, "vite.config.ts"),
        build: {
          outDir: tempOutDir,
          emptyOutDir: true,
        },
        logLevel: "silent",
      });

      const builtHtml = fs.readFileSync(path.join(tempOutDir, "index.html"), "utf8");
      expect(builtHtml).toContain('href="/manifest.webmanifest"');
      expect(builtHtml).toContain('href="/icons/apple-touch-icon.png"');

      const builtManifestPath = path.join(tempOutDir, "manifest.webmanifest");
      expect(fs.existsSync(builtManifestPath)).toBe(true);
      const builtManifest = JSON.parse(
        fs.readFileSync(builtManifestPath, "utf8"),
      ) as WebManifest;

      const builtAppleIconPath = path.join(tempOutDir, "icons/apple-touch-icon.png");
      expect(fs.existsSync(builtAppleIconPath)).toBe(true);
      expect(readPngDimensions(builtAppleIconPath)).toEqual({ width: 180, height: 180 });

      for (const icon of builtManifest.icons ?? []) {
        const builtIconPath = path.join(tempOutDir, icon.src.replace(/^\//, ""));
        expect(fs.existsSync(builtIconPath)).toBe(true);
        const dims = readPngDimensions(builtIconPath);
        expect(`${dims.width}x${dims.height}`).toBe(icon.sizes);
      }
    } finally {
      fs.rmSync(tempOutDir, { recursive: true, force: true });
    }
  }, 20_000);
});
