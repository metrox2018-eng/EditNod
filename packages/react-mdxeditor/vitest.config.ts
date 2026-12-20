import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: { '@editnod/core': fileURLToPath(new URL('../core/src/index.ts', import.meta.url)) },
  },
  test: {
    name: 'react-mdxeditor',
    include: ['test/**/*.test.{ts,tsx}'],
    environment: 'jsdom',
  },
})
