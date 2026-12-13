import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { bundleLicenses } from "./scripts/bundle-licenses.mjs";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  root: "src/web",
  base: "./",
  plugins: [
    bundleLicenses({ allowlist: here("./license-allowlist.json"), root: import.meta.dirname }),
  ],
  build: {
    outDir: "../../dist-web",
    emptyOutDir: true,
    assetsDir: "",
    assetsInlineLimit: Number.MAX_SAFE_INTEGER,
    cssCodeSplit: false,
    modulePreload: false,
    target: "es2022",
  },
});
