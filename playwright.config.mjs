import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.mjs',
  workers: 1,
  timeout: 60000,
  use: {
    baseURL: 'http://127.0.0.1:5188',
    channel: process.env.BROWSER_CHANNEL || 'chrome',
    viewport: {width:1440,height:820},
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'npm run preview -- --port 5188 --strictPort',
    url: 'http://127.0.0.1:5188',
    reuseExistingServer: false,
    timeout: 15000,
  },
})
