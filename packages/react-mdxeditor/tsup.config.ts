import { copyFile } from 'node:fs/promises'
import { defineConfig } from 'tsup'

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  clean: true,
  tsconfig: 'tsconfig.build.json',
  external: ['react', 'react-dom'],
  // Lexical uses Disposable even when the host targets ES2022.
  dts: { banner: '/// <reference lib="esnext.disposable" />' },
  async onSuccess() {
    await copyFile('src/styles.css', 'dist/styles.css')
  },
})
