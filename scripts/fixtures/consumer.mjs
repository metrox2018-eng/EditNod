import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { RevisionStore, createMarkRangesTool } from '@editnod/core'
import { reviewPlugin, useReviewRevisions } from '@editnod/react-mdxeditor'

let content = 'Sync every 5 minutes.'
const store = new RevisionStore({
  async read() { return { content, version: '1' } },
  async write(_, text, version) {
    assert.equal(version, '1')
    content = text
    return '2'
  },
})
const tool = createMarkRangesTool(store, { resolveDocKey: name => name })
await tool.execute({
  document: 'guide.md',
  marks: [{ anchor_text: '5 minutes', category: 'Sync', description: 'Update interval', suggestion: '1 minute' }],
})
const [mark] = store.listMarks('guide.md')
const revision = await store.applyMark('guide.md', mark.id)
assert.equal(content, 'Sync every 5 minutes.')
await store.accept('guide.md', [revision.id])
assert.equal(content, 'Sync every 1 minute.')
assert.equal(typeof reviewPlugin, 'function')
assert.equal(typeof useReviewRevisions, 'function')
const styles = new URL(import.meta.resolve('@editnod/react-mdxeditor/styles.css'))
assert.match(readFileSync(styles, 'utf8'), /\.rl-mark/)
