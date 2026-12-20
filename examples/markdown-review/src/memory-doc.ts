import { EditNodError, RevisionStore, type DocumentSource } from '@editnod/core'

/** One document kept in memory. Versions are incrementing integers as strings. */
export class MemoryDoc implements DocumentSource {
  private content: string
  private version = 1

  constructor(private readonly docKey: string, content: string) {
    this.content = content
  }

  async read(docKey: string): Promise<{ content: string; version: string }> {
    this.check(docKey)
    return { content: this.content, version: String(this.version) }
  }

  async write(docKey: string, content: string, expectedVersion: string): Promise<string> {
    this.check(docKey)
    if (expectedVersion !== String(this.version)) {
      throw new EditNodError('version_conflict', 'version_conflict: the document changed since it was read.')
    }
    this.content = content
    this.version++
    return String(this.version)
  }

  private check(docKey: string): void {
    if (docKey !== this.docKey) throw new Error(`no such document: ${docKey}`)
  }
}

/** User edits and proposals must observe the same per-document ordering. */
export class DemoStore extends RevisionStore {
  constructor(private readonly doc: MemoryDoc) {
    super(doc)
  }

  save(docKey: string, content: string): Promise<void> {
    return this.serial(docKey, async () => {
      const saved = await this.doc.read(docKey)
      if (saved.content !== content) {
        const version = await this.doc.write(docKey, content, saved.version)
        this.reconcileMarks(docKey, content, saved.version, version)
      }
    })
  }
}
