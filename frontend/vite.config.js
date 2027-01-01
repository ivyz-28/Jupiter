import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

// `host: true` binds to 0.0.0.0, so the iPad can open the dev server at
// http://<laptop-ip>:5173 over Wi-Fi.
export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["favicon.svg", "apple-touch-icon.png"],
      workbox: { navigateFallbackDenylist: [/^\/api\//] }, // or a download link gets the app's own page from the browser's cache
      manifest: {
        name: "Jupiter",
        short_name: "Jupiter",
        description: "Handwritten notes to LaTeX, live. For engineering, physics and mathematics.",
        theme_color: "#FCFBF8",
        background_color: "#FCFBF8",
        display: "standalone",
        orientation: "any",
        icons: [
          { src: "icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png" },
        ],
      },
    }),
  ],
  server: { host: true, port: 5173, strictPort: true },
  preview: { host: true, port: 5173 },
});
