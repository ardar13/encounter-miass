import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The config only needs this small environment shape; avoid pulling Node typings
// into the browser application's TypeScript project.
declare const process: { env: Record<string, string | undefined> };

const release343 = process.env.ENCOUNTER_RELEASE === "343" ||
  process.env.VERCEL_ENV === "production" ||
  process.env.VERCEL_GIT_COMMIT_REF === "release/encounter-343-staged";
export default defineConfig({
  // GitHub Pages serves this project from a repository subpath; Vercel previews use the domain root.
  base: process.env.VERCEL === "1" ? "/" : "/encounter-miass/",
  plugins: [react()],
  define: {
    __APP_PREVIEW__: JSON.stringify(!release343 && process.env.VERCEL_ENV === "preview"),
    __APP_RELEASE_343__: JSON.stringify(release343),
  },
});
