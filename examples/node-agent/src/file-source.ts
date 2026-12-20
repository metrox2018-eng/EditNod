/**
 * A DocumentSource over files on disk. A document key is a path relative to the root directory,
 * and its version is the SHA-256 of the content.
 *
 * Single writer only: write() re-reads the file and compares versions before writing, but another
 * process can still change the file between that check and the write.
 */
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { EditNodError, type DocumentSource } from '@editnod/core'

function sha256(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex')
}

export class FileSource implements DocumentSource {
  private readonly root: string

  constructor(root: string = process.cwd()) {
    this.root = root
  }

  async read(docKey: string): Promise<{ content: string; version: string }> {
    const content = await readFile(resolve(this.root, docKey), 'utf8')
    return { content, version: sha256(content) }
  }

  async write(docKey: string, content: string, expectedVersion: string): Promise<string> {
    const current = await this.read(docKey)
    if (current.version !== expectedVersion) {
      throw new EditNodError('version_conflict', 'version_conflict: the file changed on disk since it was read.')
    }
    await writeFile(resolve(this.root, docKey), content, 'utf8')
    return sha256(content)
  }
}
