// Release check: what `npm pack` would publish for each package. Run after `npm run build`.
// `npm pack --dry-run` runs prepack, which copies the READMEs and legal files into the package.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const COMMON = ['LICENSE', 'THIRD_PARTY_NOTICES', 'README.md', 'README.zh-CN.md', 'dist/index.js', 'dist/index.d.ts']

const checks = [
  { dir: 'packages/core', files: COMMON, noDependencies: true },
  { dir: 'packages/react-mdxeditor', files: [...COMMON, 'dist/styles.css'] },
]

const failures = []
for (const { dir, files, noDependencies } of checks) {
  const cwd = join(root, dir)
  const out = execFileSync('npm', ['pack', '--dry-run', '--json'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  // Lifecycle output may precede the JSON report.
  const report = JSON.parse(out.slice(out.indexOf('[')))[0]
  const expectedName = dir.replace('packages/', '@editnod/')
  if (report.name !== expectedName) failures.push(`Expected ${expectedName}, packed ${report.name}`)
  const packed = new Set(report.files.map((f) => f.path))
  for (const f of files) if (!packed.has(f)) failures.push(`${report.name}: ${f} is missing from the package`)
  for (const f of packed) if (/(^|\/)(test|src)\//.test(f)) failures.push(`${report.name}: ${f} should not be published`)
  const pkg = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8'))
  const license = readFileSync(join(cwd, 'LICENSE'), 'utf8')
  if (pkg.license !== 'SEE LICENSE IN LICENSE' || !license.includes('LicenseRef-MITNC-1.0') ||
      license !== readFileSync(join(root, 'LICENSE'), 'utf8')) {
    failures.push(`${report.name}: package metadata and LICENSE must match the project MITNC-1.0 terms`)
  }
  for (const field of ['main', 'types']) {
    const entry = pkg.exports['.'][field === 'main' ? 'import' : 'types']
    if (!pkg[field] || pkg[field] !== entry || !packed.has(entry.slice(2))) {
      failures.push(`${report.name}: ${field} must point to the packaged entry ${entry}`)
    }
  }
  if (expectedName === '@editnod/react-mdxeditor' && !pkg.dependencies?.['@editnod/core']) {
    failures.push(`${expectedName}: missing dependency on @editnod/core`)
  }
  if (noDependencies && pkg.dependencies && Object.keys(pkg.dependencies).length > 0) {
    failures.push(`${report.name}: must have no runtime dependencies, has ${Object.keys(pkg.dependencies).join(', ')}`)
  }
  console.log(`${report.name}@${report.version}: ${report.files.length} files, ${report.size} bytes packed`)
}

if (failures.length > 0) {
  for (const f of failures) console.error(`check-pack: ${f}`)
  process.exit(1)
}
console.log('check-pack: ok')
