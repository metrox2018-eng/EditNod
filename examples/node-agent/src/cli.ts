import { createInterface } from 'node:readline'
import { RevisionStore } from '@editnod/core'
import { FileSource } from './file-source.ts'
import { runAgent } from './run.ts'

function env(name: string): string {
  const v = process.env[name]
  if (!v) {
    console.error(`${name} is not set`)
    process.exit(2)
  }
  return v
}

const [file, ...words] = process.argv.slice(2)
if (!file || words.length === 0) {
  console.error('usage: node src/cli.ts <file> <instruction...>')
  process.exit(2)
}

const source = new FileSource()
const store = new RevisionStore(source)
const { content } = await source.read(file)
const revisions = await runAgent({
  store,
  docKey: file,
  baseUrl: env('OPENAI_BASE_URL'),
  apiKey: env('OPENAI_API_KEY'),
  model: env('MODEL'),
  instruction: words.join(' '),
  documentText: content,
})

if (revisions.length === 0) {
  console.log('The model proposed no edits.')
  process.exit(0)
}

// Read answers through the line iterator: it buffers lines, so piped input (`printf 'y\nn\n' | ...`) works too.
const rl = createInterface({ input: process.stdin })
const answers = rl[Symbol.asyncIterator]()
async function ask(prompt: string): Promise<string> {
  process.stdout.write(prompt)
  const next = await answers.next()
  return next.done ? '' : next.value
}
const chosen: string[] = []
for (const [i, r] of revisions.entries()) {
  console.log(`\n[${i + 1}/${revisions.length}] ${r.op}${r.reason ? ` — ${r.reason}` : ''}`)
  const show = (text: string, sign: string): string => `${sign} ${text.replace(/^\n+|\n+$/g, '').split('\n').join(`\n${sign} `)}`
  if (r.op === 'replace') console.log(show(r.anchorText, '-'))
  else console.log(`(${r.op === 'insert_after' ? 'after' : 'before'}: ${r.anchorText.split('\n')[0]})`)
  console.log(show(r.newText, '+'))
  if ((await ask('accept? [y/N] ')).trim().toLowerCase() === 'y') chosen.push(r.id)
}
rl.close()

if (chosen.length === 0) {
  console.log('\nNothing accepted; the file is unchanged.')
} else {
  const outcome = await store.accept(file, chosen)
  console.log(`\nWrote ${outcome.accepted.length} edit(s) to ${file}.`)
  if (outcome.drifted.length > 0) console.log(`${outcome.drifted.length} edit(s) no longer matched the file and were skipped.`)
}
