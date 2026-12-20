import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { EditNodError, RevisionStore } from '@editnod/core'
import { FileSource } from '../src/file-source.ts'
import { runAgent } from '../src/run.ts'

const DOC = 'notes.md'
const ORIGINAL = '# Release notes\n\nVersion 1.2 adds dark mode.\n\nUpgrade with `npm update`.\n'
const EXPECTED = '# Release notes\n\nVersion 1.3 adds dark mode and offline sync.\n\nUpgrade with `npm update`.\n'

interface Fake {
  url: string
  bodies: Record<string, unknown>[]
  headers: Record<string, string | string[] | undefined>[]
}

/** An OpenAI-compatible /chat/completions that proposes one edit, then answers in text. */
async function fakeModel(): Promise<Fake & { server: Server }> {
  const bodies: Record<string, unknown>[] = []
  const headers: Record<string, string | string[] | undefined>[] = []
  const server = createServer((req, res) => {
    let raw = ''
    req.on('data', (c) => { raw += c })
    req.on('end', () => {
      if (req.method !== 'POST' || req.url !== '/v1/chat/completions') {
        res.writeHead(404).end()
        return
      }
      bodies.push(JSON.parse(raw))
      headers.push(req.headers)
      const message = bodies.length === 1
        ? {
            role: 'assistant',
            content: null,
            tool_calls: [{
              id: 'call_1',
              type: 'function',
              function: {
                name: 'propose_edit',
                arguments: JSON.stringify({
                  document: DOC,
                  anchor_text: 'Version 1.2 adds dark mode.',
                  new_text: 'Version 1.3 adds dark mode and offline sync.',
                  reason: 'The instruction asks for the 1.3 notes.',
                }),
              },
            }],
          }
        : { role: 'assistant', content: 'I proposed one edit.' }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ choices: [{ index: 0, message, finish_reason: bodies.length === 1 ? 'tool_calls' : 'stop' }] }))
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const { port } = server.address() as AddressInfo
  return { server, url: `http://127.0.0.1:${port}/v1`, bodies, headers }
}

let dir: string
let fake: Awaited<ReturnType<typeof fakeModel>>

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'editnod-node-agent-'))
  await writeFile(join(dir, DOC), ORIGINAL)
  fake = await fakeModel()
})

afterEach(async () => {
  await new Promise((r) => fake.server.close(r))
  await rm(dir, { recursive: true, force: true })
})

async function run(store: RevisionStore) {
  return runAgent({
    store,
    docKey: DOC,
    baseUrl: fake.url,
    apiKey: 'test-key',
    model: 'test-model',
    instruction: 'Update the notes for version 1.3, which adds offline sync.',
    documentText: ORIGINAL,
  })
}

describe('runAgent', () => {
  it('returns the proposed revision and leaves the file unchanged', async () => {
    const store = new RevisionStore(new FileSource(dir))
    const revisions = await run(store)
    expect(revisions).toHaveLength(1)
    expect(revisions[0]).toMatchObject({ docKey: DOC, op: 'replace', anchorText: 'Version 1.2 adds dark mode.' })
    expect(await readFile(join(dir, DOC), 'utf8')).toBe(ORIGINAL)

    expect(fake.bodies).toHaveLength(2)
    const first = fake.bodies[0] as { model: string; tools: { type: string; function: { name: string } }[] }
    expect(first.model).toBe('test-model')
    expect(first.tools[0]!.function.name).toBe('propose_edit')
    expect(fake.headers[0]!.authorization).toBe('Bearer test-key')
    const second = fake.bodies[1] as { messages: { role: string; tool_call_id?: string; content?: string }[] }
    const toolMsg = second.messages.find((m) => m.role === 'tool')
    expect(toolMsg?.tool_call_id).toBe('call_1')
    expect(toolMsg?.content).toContain('Proposed replace edit')
  })

  it('accepting the revision writes the edit to the file', async () => {
    const store = new RevisionStore(new FileSource(dir))
    const [revision] = await run(store)
    const outcome = await store.accept(DOC, [revision!.id])
    expect(outcome.accepted).toEqual([revision!.id])
    expect(await readFile(join(dir, DOC), 'utf8')).toBe(EXPECTED)
  })
})

describe('FileSource', () => {
  it('uses the SHA-256 of the content as the version', async () => {
    const { version } = await new FileSource(dir).read(DOC)
    expect(version).toMatch(/^[0-9a-f]{64}$/)
  })

  it('refuses to write after the file changed on disk', async () => {
    const source = new FileSource(dir)
    const { version } = await source.read(DOC)
    await writeFile(join(dir, DOC), ORIGINAL + '\nEdited elsewhere.\n')
    const err = await source.write(DOC, EXPECTED, version).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(EditNodError)
    expect((err as EditNodError).code).toBe('version_conflict')
    expect(await readFile(join(dir, DOC), 'utf8')).toBe(ORIGINAL + '\nEdited elsewhere.\n')
  })
})
