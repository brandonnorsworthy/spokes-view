import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// `npm run dev` proxies the API to a locally running spokes-view backend.
export default defineConfig({
  plugins: [react()],
  build: { outDir: "dist", emptyOutDir: true, sourcemap: false },
  server: {
    // The release notes sit one folder up.
    fs: { allow: [".."] },
    proxy: { "/api": "http://127.0.0.1:8788" },
  },
  // Stylesheets are left out of tests unless asked for; the palette test reads two.
  test: { environment: "node", include: ["src/**/*.test.ts"], css: true },
});
