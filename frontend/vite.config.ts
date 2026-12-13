import path from "path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    rollupOptions: {
      output: {
        // Stable vendor chunks stay cached across OTA releases.
        manualChunks(id) {
          if (id.includes("node_modules/three/")) return "vendor-three";
          if (/node_modules\/(react|react-dom|react-router|react-router-dom|scheduler)\//.test(id)) return "vendor-react";
        },
      },
    },
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    watch: {
      // 编辑器/代理写文件时会先在源码目录里建 .xxx.<pid>.<uuid>.tmpdir 临时目录，
      // chokidar 去 watch 它会拿到 EBUSY 并整只 dev server 崩掉，直接忽略。
      ignored: ["**/.*.tmpdir/**", "**/.*.tmp/**"],
    },
    proxy: {
      "/api": {
        target: "http://127.0.0.1:8000",
        changeOrigin: false,
      },
    },
  },
});
