# @editnod/core

English · [中文](https://github.com/metrox2018-eng/EditNod/blob/main/packages/core/README.zh-CN.md) · **[Live demo](https://metrox2018-eng.github.io/EditNod/)**

Anchor AI suggestions to text and let people accept or reject each edit. Only accepted revisions are written. Runs in Node.js 20+ and browsers. ESM only, with no runtime dependencies.

```bash
npm install @editnod/core
```

![From an inline mark to an accepted edit](https://raw.githubusercontent.com/metrox2018-eng/EditNod/main/docs/assets/editnod-review.gif)

This example keeps one document in memory. For persistent storage, implement `DocumentSource` with an atomic version check on write.

```ts
import { RevisionStore, type DocumentSource } from '@editnod/core'

let content = 'Sync every 5 minutes.'
let version = 1
const source: DocumentSource = {
  async read() {
    return { content, version: String(version) }
  },
  async write(_, next, expected) {
    if (expected !== String(version)) throw new Error('Version conflict')
    content = next
    return String(++version)
  },
}

const store = new RevisionStore(source)
const { revision } = await store.propose('guide.md', {
  anchorText: '5 minutes',
  newText: '1 minute',
})

// Call this from the reviewer's accept or reject action.
async function decide(accept: boolean) {
  if (accept) return store.accept('guide.md', [revision.id])
  return store.reject('guide.md', [revision.id])
}
```

Use `store.list('guide.md')` to read pending revisions. Flag a passage with `markRanges` or turn a suggestion into a pending revision with `applyMark`. It still needs approval.
Use `createProposeTool` and `createMarkRangesTool` to expose these operations to a model.

Source-available under MITNC-1.0. Section 2 excludes Anthropic, PBC and the related parties defined there.

[Full guide](https://github.com/metrox2018-eng/EditNod/blob/main/README.md) · [Examples](https://github.com/metrox2018-eng/EditNod/tree/main/examples) · [MITNC-1.0](https://github.com/metrox2018-eng/EditNod/blob/main/LICENSE) · [Third-party notices](https://github.com/metrox2018-eng/EditNod/blob/main/THIRD_PARTY_NOTICES)
