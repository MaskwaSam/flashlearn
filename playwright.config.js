import os from "node:os";
import path from "node:path";
import { defineConfig } from "@playwright/test";

const dataFile = path.join(os.tmpdir(), `flashlearn-playwright-${Date.now()}.json`);

export default defineConfig({
  testDir: "./e2e",
  timeout: 30_000,
  expect: {
    timeout: 5_000
  },
  use: {
    baseURL: "http://127.0.0.1:5735",
    trace: "retain-on-failure"
  },
  webServer: {
    command: `env FLASHLEARN_DATA=${dataFile} PORT=5735 HOST=127.0.0.1 node src/web-server.js`,
    url: "http://127.0.0.1:5735/healthz",
    reuseExistingServer: false,
    timeout: 10_000
  }
});
