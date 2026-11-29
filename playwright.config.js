// @ts-check
const { defineConfig, devices } = require('@playwright/test');
const PORT = 4173;
const live = process.env.BASE_URL;

module.exports = defineConfig({
  testDir: 'tests',
  timeout: 30000,
  retries: live ? 1 : 0,
  reporter: [['list']],
  use: { baseURL: live || `http://localhost:${PORT}`, trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop-chrome', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile-pixel', use: { ...devices['Pixel 7'] } },
  ],
  webServer: live ? undefined : {
    command: `node tests/server.js ${PORT}`,
    url: `http://localhost:${PORT}/index.html`,
    reuseExistingServer: true,
  },
});
