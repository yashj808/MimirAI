import path from "path";
import tailwindcss from "@tailwindcss/vite";
import { loadEnv, type Plugin } from "vite";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import {
  buildRobotsTxt,
  buildSitemapXml,
  normalizeSiteUrl,
} from "./src/lib/seoAssets";

function mimirSeoPlugin(rawSiteUrl?: string): Plugin {
  const siteUrl = normalizeSiteUrl(rawSiteUrl);
  const robotsTxt = buildRobotsTxt(siteUrl);
  const sitemapXml = buildSitemapXml(siteUrl);

  const registerSeoMiddleware = (middlewares: {
    use: (
      handler: (
        req: { url?: string },
        res: {
          statusCode: number;
          setHeader: (name: string, value: string) => void;
          end: (chunk: string) => void;
        },
        next: () => void,
      ) => void,
    ) => void;
  }) => {
    middlewares.use((req, res, next) => {
      const requestPath = req.url?.split("?")[0];
      if (requestPath === "/robots.txt") {
        res.statusCode = 200;
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        res.end(robotsTxt);
        return;
      }
      if (requestPath === "/sitemap.xml") {
        res.statusCode = 200;
        res.setHeader("Content-Type", "application/xml; charset=utf-8");
        res.end(sitemapXml);
        return;
      }
      next();
    });
  };

  return {
    name: "mimir-seo-assets",
    configureServer(server) {
      registerSeoMiddleware(server.middlewares);
    },
    configurePreviewServer(server) {
      registerSeoMiddleware(server.middlewares);
    },
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: "robots.txt",
        source: robotsTxt,
      });
      this.emitFile({
        type: "asset",
        fileName: "sitemap.xml",
        source: sitemapXml,
      });
    },
    transformIndexHtml(html) {
      const canonicalHref = siteUrl ? `${siteUrl}/` : "/";
      const ogImageHref = siteUrl ? `${siteUrl}/og-image.png` : "/og-image.png";
      return html
        .replace(
          /<link\s+rel="canonical"\s+href="[^"]*"\s*\/?>/i,
          `<link rel="canonical" href="${canonicalHref}" />`,
        )
        .replace(
          /<meta\s+property="og:url"\s+content="[^"]*"\s*\/?>/i,
          `<meta property="og:url" content="${canonicalHref}" />`,
        )
        .replace(
          /<meta\s+property="og:image"\s+content="[^"]*"\s*\/?>/i,
          `<meta property="og:image" content="${ogImageHref}" />`,
        )
        .replace(
          /<meta\s+name="twitter:image"\s+content="[^"]*"\s*\/?>/i,
          `<meta name="twitter:image" content="${ogImageHref}" />`,
        );
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");
  const rawSiteUrl = process.env.VITE_SITE_URL ?? env.VITE_SITE_URL;

  return {
    plugins: [react(), tailwindcss(), mimirSeoPlugin(rawSiteUrl)],
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "./src"),
      },
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes("node_modules")) return undefined;
            const normalized = id.replace(/\\/g, "/");
            if (
              normalized.includes("/node_modules/react/") ||
              normalized.includes("/node_modules/react-dom/") ||
              normalized.includes("/node_modules/scheduler/")
            ) {
              return "react-vendor";
            }
            if (normalized.includes("/node_modules/lucide-react/")) {
              return "ui-icons";
            }
            if (
              normalized.includes("/node_modules/d3-") ||
              normalized.includes("/node_modules/victory-vendor/") ||
              normalized.includes("/node_modules/internmap/")
            ) {
              return "chart-deps";
            }
            if (normalized.includes("/node_modules/recharts")) {
              return "recharts-vendor";
            }
            return undefined;
          },
        },
      },
    },
    server: {
      port: 5173,
      proxy: {
        "/api": "http://127.0.0.1:8000",
        "/health": "http://127.0.0.1:8000",
      },
    },
    test: {
      environment: "jsdom",
      globals: true,
      setupFiles: "./tests/setup.ts",
      exclude: ["e2e/**", "node_modules/**"],
    },
  };
});
