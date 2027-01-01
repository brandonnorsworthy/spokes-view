import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

// The throwaway 3D bench. Built on its own (npm run bench:build), never part of the app.
export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  build: { outDir: "../dist-bench", emptyOutDir: true, target: "esnext", assetsInlineLimit: 0 },
});
