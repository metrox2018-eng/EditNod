import { EditNodError } from '../src/errors.js'
import type { DocumentSource } from '../src/types.js'

/** In-memory DocumentSource for tests; versions are incrementing integers as strings. */
export class MemorySource implements DocumentSource {
  private readonly docs = new Map<string, { content: string; version: number }>()
  reads = 0
  writes = 0
  conflictOnWrite = false
  private gate: Promise<void> | null = null

  constructor(initial: Record<string, string> = {}) {
    for (const [k, v] of Object.entries(initial)) this.docs.set(k, { content: v, version: 1 })
  }

  /** Simulate an edit made outside the store. */
  set(docKey: string, content: string): void {
    const cur = this.docs.get(docKey)
    this.docs.set(docKey, { content, version: (cur?.version ?? 0) + 1 })
  }

  content(docKey: string): string {
    return this.docs.get(docKey)!.content
  }

  /** Make subsequent reads wait until the returned function is called. */
  holdReads(): () => void {
    let release!: () => void
    this.gate = new Promise((r) => { release = r })
    return () => { this.gate = null; release() }
  }

  async read(docKey: string): Promise<{ content: string; version: string }> {
    this.reads++
    if (this.gate) await this.gate
    const doc = this.docs.get(docKey)
    if (!doc) throw new Error(`no such document: ${docKey}`)
    return { content: doc.content, version: String(doc.version) }
  }

  async write(docKey: string, content: string, expectedVersion: string): Promise<string> {
    const doc = this.docs.get(docKey)
    if (!doc || this.conflictOnWrite || String(doc.version) !== expectedVersion) {
      throw new EditNodError('version_conflict', 'version_conflict: the document changed since it was read.')
    }
    this.writes++
    doc.content = content
    doc.version++
    return String(doc.version)
  }
}
