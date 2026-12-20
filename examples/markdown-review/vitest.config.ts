import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: {
      '@editnod/core': fileURLToPath(new URL('../../packages/core/src/index.ts', import.meta.url)),
      '@editnod/react-mdxeditor': fileURLToPath(new URL('../../packages/react-mdxeditor/src/index.ts', import.meta.url)),
    },
  },
  test: {
    name: 'markdown-review',
    include: ['test/**/*.test.{ts,tsx}'],
  },
})
