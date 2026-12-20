/** How a revision applies its new text relative to the anchor. */
export type DiffOp = 'replace' | 'insert_after' | 'insert_before'

/** A proposed edit waiting for review. Offsets are UTF-16 code units into the document. */
export interface Revision {
  id: string
  docKey: string
  anchorText: string
  newText: string
  charOffset: number
  anchorLength: number
  reason: string
  op: DiffOp
  createdAt: string
  /** Document version the revision was located against; accept refuses it once the version moves on without us. */
  baseVersion: string
}

/** Where documents live. The store reads and conditionally writes through this. */
export interface DocumentSource {
  /** The version must change whenever the content changes. */
  read(docKey: string): Promise<{ content: string; version: string }>
  /** Write only if the current version is `expectedVersion`; otherwise throw `EditNodError('version_conflict')`. Returns the new version. */
  write(docKey: string, content: string, expectedVersion: string): Promise<string>
}

export interface ProposeInput {
  anchorText: string
  newText: string
  /** Defaults to 'replace'. */
  op?: DiffOp
  /** Defaults to ''. */
  reason?: string
}

export interface AcceptOutcome {
  accepted: string[]
  drifted: string[]
  /** New document version, or null when nothing was written. */
  version: string | null
}
