import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path, { dirname } from "path";
import { fileURLToPath } from "url";
import glsl from "vite-plugin-glsl";
import { createHash } from "crypto";
import { readFileSync, readdirSync, statSync, writeFileSync } from "fs";
import type { Plugin } from "vite";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

/**
 * Writes dist/public/sw.js from client/src/game/native/sw.template.js: injects the list of every built file
 * (precache) and a version derived from their contents, so any change produces a new cache + update prompt.
 */
function serviceWorkerPlugin(): Plugin {
  let outDir = "";
  return {
    name: "digdown-service-worker",
    apply: "build",
    configResolved(cfg) {
      outDir = cfg.build.outDir;
    },
    closeBundle() {
      const files: string[] = [];
      const walk = (dir: string) => {
        for (const name of readdirSync(dir)) {
          const full = path.join(dir, name);
          if (statSync(full).isDirectory()) walk(full);
          else files.push(path.relative(outDir, full).split(path.sep).join("/"));
        }
      };
      walk(outDir);
      const precache = files
        .filter((f) => f !== "sw.js" && !f.endsWith(".map"))
        .sort()
        .map((f) => "/" + f);
      const hash = createHash("sha1");
      for (const url of precache) {
        hash.update(url);
        hash.update(readFileSync(path.join(outDir, url)));
      }
      const version = hash.digest("hex").slice(0, 12);
      const template = readFileSync(path.resolve(__dirname, "client/src/game/native/sw.template.js"), "utf-8");
      writeFileSync(
        path.join(outDir, "sw.js"),
        template.replace("__SW_VERSION__", version).replace("__PRECACHE__", JSON.stringify(precache, null, 2)),
      );
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    glsl(), // Add GLSL shader support
    serviceWorkerPlugin(),
  ],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "client", "src"),
      "@shared": path.resolve(__dirname, "shared"),
    },
  },
  root: path.resolve(__dirname, "client"),
  build: {
    outDir: path.resolve(__dirname, "dist/public"),
    emptyOutDir: true,
  },
  // Add support for large models and audio files
  assetsInclude: ["**/*.gltf", "**/*.glb", "**/*.mp3", "**/*.ogg", "**/*.wav"],
});
