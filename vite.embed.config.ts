import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  base: "/",
  plugins: [react()],
  build: {
    outDir: "dist-embed",
    emptyOutDir: true,
    cssCodeSplit: false,
    lib: {
      entry: "src/encounter-embed.tsx",
      name: "EncounterMiassEmbed",
      formats: ["iife"],
      fileName: () => "encounter-miass-embed.js",
      cssFileName: "encounter-miass-embed",
    },
    rollupOptions: {
      output: {
        inlineDynamicImports: true,
      },
    },
  },
});
