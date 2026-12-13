import { playwright } from "@vitest/browser-playwright";
import { configDefaults, defineConfig } from "vitest/config";
import { launchOptions } from "./testing/launch-options.mjs";

const wsEndpoint = process.env.PW_TEST_CONNECT_WS_ENDPOINT;
const chromium = playwright(wsEndpoint ? { connectOptions: { wsEndpoint } } : { launchOptions });
const e2e = "src/**/*.e2e*.test.ts";
const browser = "src/**/*.browser.test.ts";

export default defineConfig({
  test: {
    reporters: ["default", "./testing/e2e-limit-reporter.mjs"],
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          environment: "node",
          include: ["src/**/*.test.ts", "scripts/*.test.ts"],
          exclude: [...configDefaults.exclude, e2e, browser],
          testTimeout: 30_000,
        },
      },
      {
        extends: true,
        test: {
          name: "browser",
          include: [browser],
          setupFiles: ["./testing/browser-setup.ts"],
          browser: {
            enabled: true,
            headless: true,
            provider: playwright(),
            instances: [{ browser: "chromium", provider: chromium }],
          },
        },
      },
      {
        extends: true,
        test: {
          name: "e2e",
          environment: "node",
          include: [e2e],
          fileParallelism: false,
          testTimeout: 30_000,
        },
      },
    ],
  },
});
