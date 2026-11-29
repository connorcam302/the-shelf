import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  // tests/database holds node:test suites run by `bun run test:database`.
  testIgnore: 'database/**',
  fullyParallel: true,
  // The 3D scenes render in software (SwiftShader). More parallel browsers starve
  // the CPU and stretch frame-driven camera journeys past their timeouts.
  workers: 2,
  retries: 0,
  timeout: 30_000,
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:3000',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{
    name: 'chromium',
    use: {
      ...devices['Desktop Chrome'],
      launchOptions: { args: ['--enable-webgl', '--use-gl=angle', '--use-angle=swiftshader'] },
    },
  }],
});
