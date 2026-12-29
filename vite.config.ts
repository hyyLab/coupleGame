import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          // Keep shared CJS interop out of the lazy engine chunk.
          if (id.includes("commonjsHelpers") || /node_modules\/(react|react-dom|scheduler)\//.test(id)) return "react";
          if (id.includes("/node_modules/phaser/")) return "phaser";
        },
      },
    },
  },
  server: {
    // 本地开发：把 /api 反代到 wrangler dev（npm run dev:worker）
    proxy: {
      "/api": {
        target: "http://127.0.0.1:8787",
        ws: true,
        changeOrigin: true,
      },
    },
  },
});
