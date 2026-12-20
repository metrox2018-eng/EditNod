// Exercise real tarballs outside the workspace so source aliases and hoisting cannot mask packaging errors.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const read = path => readFileSync(path, 'utf8')
const manifest = dir => JSON.parse(read(join(dir, 'package.json')))
const names = ['react-mdxeditor', 'core']
const registry = 'https://registry.npmjs.org/'
const repo = 'https://github.com/metrox2018-eng/EditNod'
const examples = []
const tmp = mkdtempSync(join(tmpdir(), 'editnod-consumer-'))

function npm(cwd, ...args) {
  const options = { cwd, stdio: 'inherit' }
  if (process.env.npm_execpath) execFileSync(process.execPath, [process.env.npm_execpath, ...args], options)
  else execFileSync('npm', args, options)
}

function verifyPackage(name) {
  const dir = join(tmp, 'node_modules', '@editnod', name)
  const pkg = manifest(dir)
  const files = ['LICENSE', 'THIRD_PARTY_NOTICES', 'README.md', 'README.zh-CN.md', 'package.json', 'dist/index.js', 'dist/index.d.ts']
  if (name === 'react-mdxeditor') files.push('dist/styles.css')
  const packed = readdirSync(dir, { recursive: true }).map(f => f.replaceAll('\\', '/')).filter(f => f !== 'dist')
  assert.deepEqual(packed.sort(), files.sort(), name + ': unexpected tarball contents')
  assert.equal(pkg.name, '@editnod/' + name)
  assert.equal(pkg.version, manifest(join(root, 'packages', name)).version)
  assert.equal(pkg.license, 'SEE LICENSE IN LICENSE')
  for (const file of ['LICENSE', 'THIRD_PARTY_NOTICES']) {
    assert.equal(read(join(dir, file)), read(join(root, file)))
  }
  for (const [field, entry] of [['main', 'import'], ['types', 'types']]) {
    assert.equal(pkg[field], pkg.exports['.'][entry])
    assert.ok(files.includes(pkg[field].slice(2)))
  }
  if (name === 'core') assert.equal(Object.keys(pkg.dependencies ?? {}).length, 0)
  else assert.equal(pkg.exports['./styles.css'], './dist/styles.css')
  assert.equal(pkg.publishConfig?.registry, registry)
  assert.equal(pkg.publishConfig?.access, 'public')
  assert.equal(pkg.author, 'Metro')
  assert.equal(pkg.homepage, 'https://metrox2018-eng.github.io/EditNod/')
  assert.equal(pkg.bugs.url, repo + '/issues')
  assert.equal(pkg.repository?.directory, 'packages/' + name)
  assert.equal(pkg.repository.url, 'git+' + repo + '.git')
  for (const doc of ['README.md', 'README.zh-CN.md']) {
    const md = read(join(dir, doc))
    assert.ok(md.includes('npm install ' + pkg.name), doc + ': missing installation instructions for ' + pkg.name)
    const example = md.match(/^```(tsx?)\n([\s\S]*?)^```/m)
    assert.ok(example, doc + ': missing TypeScript example for ' + pkg.name)
    const file = name + '-' + doc + '.' + example[1]
    writeFileSync(join(tmp, file), example[2])
    examples.push(file)
    for (const [, url] of md.matchAll(/\]\(([^)]+)\)/g)) {
      assert.ok(url.startsWith('https://') || url.startsWith('#'), doc + ': relative link ' + url)
    }
  }
  console.log(pkg.name + '@' + pkg.version + ': ' + files.length + ' files verified')
}

try {
  const core = manifest(join(root, 'packages/core'))
  const ui = manifest(join(root, 'packages/react-mdxeditor'))
  assert.equal(ui.dependencies[core.name], core.version, 'The UI must depend on the core version being tested')
  assert.match(read(join(root, 'LICENSE')), /LicenseRef-MITNC-1\.0/)

  // Pack the UI first to exercise a checkout without a prior core build.
  for (const name of names) {
    npm(join(root, 'packages', name), 'pack', '--silent', '--pack-destination', tmp)
  }
  const tarballs = readdirSync(tmp).filter(f => f.endsWith('.tgz')).map(f => join(tmp, f))
  assert.equal(tarballs.length, 2)
  writeFileSync(join(tmp, 'package.json'), JSON.stringify({ private: true, type: 'module' }))
  const demo = manifest(join(root, 'examples/markdown-review'))
  const peers = Object.keys(ui.peerDependencies).map(name => name + '@' + demo.dependencies[name])
  const types = ['@types/react', '@types/react-dom', 'vite'].map(name => name + '@' + demo.devDependencies[name])
  npm(tmp, 'install', '--ignore-scripts', '--prefer-offline', '--no-audit', '--no-fund', '--registry=' + registry,
    ...tarballs, ...peers, ...types, 'react-dom@' + demo.dependencies['react-dom'])
  for (const name of names) verifyPackage(name)

  const check = (file, ...args) => execFileSync(process.execPath, [file, ...args], { cwd: tmp, stdio: 'inherit' })
  writeFileSync(join(tmp, 'consumer.mjs'), read(join(root, 'scripts/fixtures/consumer.mjs')))
  check('consumer.mjs')
  check(join(root, 'node_modules/typescript/bin/tsc'), '--noEmit', '--strict', '--jsx', 'react-jsx',
    '--target', 'ES2022', '--module', 'ESNext', '--moduleResolution', 'bundler', '--types', 'vite/client', ...examples)
  console.log('check-pack: ok')
} finally {
  rmSync(tmp, { recursive: true, force: true })
}
