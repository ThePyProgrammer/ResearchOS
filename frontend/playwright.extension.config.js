import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './extension/e2e',
  outputDir: './test-results/extension',
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  use: { trace: 'retain-on-failure' },
})
