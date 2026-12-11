import { defineConfig } from 'vitest/config'

const alias = { '@': `${import.meta.dirname}/src` }

/**
 * Unit and integration tests, with coverage.
 *
 * - `app`: the web app's logic (src), in a simulated browser (jsdom).
 * - `server`: the extension server (server/src), in Node.
 *
 * Browser end-to-end tests live in e2e/ and run with Playwright.
 */
export default defineConfig({
  test: {
    projects: [
      {
        resolve: { alias },
        test: {
          name: 'app',
          include: ['src/**/*.test.{ts,tsx}'],
          environment: 'jsdom',
          setupFiles: ['src/test/setup.ts'],
        },
      },
      {
        test: {
          name: 'server',
          include: ['server/src/**/*.test.ts'],
          environment: 'node',
        },
      },
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text-summary', 'text', 'html', 'lcov', 'json-summary'],
      reportsDirectory: 'coverage',
      // Logic is measured here; screens (components, pages) are covered by the
      // Playwright tests in e2e/ instead.
      include: [
        'src/lib/**/*.ts',
        'src/models/**/*.ts',
        'src/state/syncStore.ts',
        'server/src/**/*.ts',
      ],
      exclude: [
        '**/*.test.{ts,tsx}',
        'src/test/**',
        // Thin wrappers over browser APIs with nothing to assert in jsdom.
        'src/lib/useTranslation.ts',
        'src/lib/queryClient.ts',
        // The process entry point: wires the MCP server to stdio and starts
        // the HTTP server. Exercised by server/test (the built bundle).
        'server/src/index.ts',
      ],
      // The build fails if coverage drops below these.
      // Set just under the current numbers (99 / 98 / 99 / 92): new code
      // needs tests, without failing over a stray line.
      thresholds: {
        lines: 95,
        statements: 95,
        functions: 95,
        branches: 88,
      },
    },
  },
})
