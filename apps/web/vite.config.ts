import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const root = new URL("../../", import.meta.url);

function readReleases(folder: string) {
  const directory = new URL(`${folder}/`, root);
  return readdirSync(directory)
    .filter((name) => name.endsWith(".json"))
    .map((name) => JSON.parse(readFileSync(new URL(name, directory), "utf8")));
}

export default defineConfig({
  define: {
    // Release images build from VERSION. The browser tests pick a version that has notes.
    BOOKIE_VERSION: JSON.stringify(
      process.env.APP_VERSION ?? readFileSync(new URL("VERSION", root), "utf8").trim(),
    ),
    BOOKIE_RELEASES: JSON.stringify(readReleases("releases")),
    BOOKIE_ORGANIZER_RELEASES: JSON.stringify(readReleases("releases-organizers")),
  },
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { "~": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  server: {
    host: "127.0.0.1",
    port: 5174,
    strictPort: true,
    proxy: {
      "/api/": process.env.VITE_API_PROXY_TARGET ?? "http://127.0.0.1:3102",
    },
  },
});
