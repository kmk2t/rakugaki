import { resolve } from "node:path";
import { defineConfig } from "tsdown";
import { bundleLicenses } from "./scripts/bundle-licenses.mjs";

export default defineConfig({
  entry: { cli: "src/cli-bin.ts" },
  outDir: "dist",
  format: "esm",
  platform: "node",
  target: "node22",
  dts: false,
  tsconfig: false,
  fixedExtension: true,
  clean: true,
  plugins: [
    bundleLicenses({
      allowlist: resolve(import.meta.dirname, "license-allowlist.json"),
      root: import.meta.dirname,
    }),
  ],
});
