import 'dotenv/config';
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  use: { baseURL: 'http://localhost:3000', trace: 'retain-on-failure', ...devices['Desktop Chrome'],
    channel: process.env.PLAYWRIGHT_CHANNEL || undefined },
  webServer: process.env.PLAYWRIGHT_EXTERNAL ? undefined : [
    { command: 'npm run start:api', url: 'http://localhost:4000/api/health', reuseExistingServer: !process.env.CI, timeout: 60_000 },
    { command: 'npm run start:web', url: 'http://localhost:3000', reuseExistingServer: !process.env.CI, timeout: 60_000 },
  ],
});
