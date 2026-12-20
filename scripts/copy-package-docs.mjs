// prepack: copy the shared documentation and legal files into the package being packed.
import { copyFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
for (const name of ['README.md', 'README.zh-CN.md', 'LICENSE', 'THIRD_PARTY_NOTICES']) {
  copyFileSync(join(root, name), join(process.cwd(), name))
}
