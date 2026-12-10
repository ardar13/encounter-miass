import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  // GitHub Pages serves this project from a repository subpath; Vercel previews use the domain root.
  base: process.env.VERCEL === "1" ? "/" : "/encounter-miass/",
  plugins: [react()],
});
