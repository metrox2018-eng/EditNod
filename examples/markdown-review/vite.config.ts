import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const src = (p: string): string => fileURLToPath(new URL(p, import.meta.url))

export default defineConfig({
  base: process.env.DEMO_BASE ?? '/',
  plugins: [react()],
  resolve: {
    // Build against the packages' sources so the demo needs no prior package build.
    alias: [
      { find: /^@editnod\/core$/, replacement: src('../../packages/core/src/index.ts') },
      { find: /^@editnod\/react-mdxeditor\/styles\.css$/, replacement: src('../../packages/react-mdxeditor/src/styles.css') },
      { find: /^@editnod\/react-mdxeditor$/, replacement: src('../../packages/react-mdxeditor/src/index.ts') },
    ],
  },
})
