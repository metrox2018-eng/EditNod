# EditNod

English · [中文](README.zh-CN.md) · **[Try the live demo](https://metrox2018-eng.github.io/EditNod/)**

EditNod is a TypeScript library for reviewing AI suggestions in a document. A model can flag a passage
or propose a change. Reviewers see each suggestion in context and choose which edits to apply.

![The assistant marks three issues. Clicking a chat card locates the passage, and clicking a highlight opens its explanation in chat. The reviewer turns one mark into a proposed edit and accepts it, changing the sync interval from 5 minutes to 1 minute.](docs/assets/editnod-review.gif)

- `@editnod/core`: anchoring, marks, pending revisions, safe batch accept and agent tools.
  Runs in Node and browsers with no runtime dependencies.
- `@editnod/react-mdxeditor`: highlights and review cards inside [MDXEditor](https://mdxeditor.dev), a review bar
  with previous/next navigation, and a hook that keeps the cards in sync.

## Run locally

Use Node.js 24 and run these commands from the repository root.

```bash
npm ci
npm run dev -w markdown-review
```

Open the local URL printed in the terminal and select **Mark issues**. The demo uses scripted
requests and needs no API key. Run `npm run build` to build both ESM packages from source.
See the [core](packages/core/README.md) and [React](packages/react-mdxeditor/README.md)
guides for package usage. [Release checks](docs/releasing.md) test both tarballs locally.

## Core

### `RevisionStore`

Pending revisions live in memory, per document. The document itself is read and written through a
`DocumentSource` you provide.

Here, `source` provides document storage and `approved` is the reviewer's decision for this edit.

```ts
import { RevisionStore } from '@editnod/core'

const store = new RevisionStore(source)
const { revision } = await store.propose('guide.md', {
  anchorText: 'The sync interval is 5 minutes.',
  newText: 'The sync interval is 1 minute.',
  reason: 'Update the sync interval',
})

if (approved) {
  const { accepted, drifted } = await store.accept('guide.md', [revision.id])
  console.log({ accepted, drifted })
} else {
  await store.reject('guide.md', [revision.id])
}
```

`propose` only reads the document. A repeated anchor raises `anchor_ambiguous`. If there is no exact
match, the store tries a fuzzy match and records the actual passage. If neither works, it raises
`anchor_not_found`.

`accept` checks the version and text recorded at proposal time and writes valid edits in one batch.
It removes stale, mismatched or conflicting revisions from the pending list and returns their IDs
in `drifted`.

`op` defaults to `replace`. Use `insert_before` or `insert_after` to keep the anchor and insert text beside it.
Repeating the same insertion at the same position supersedes the older proposal, even when the
anchors differ. Distinct insertions at that position are kept. The revisions returned by `list`,
`propose` and `applyMark` are copies. Changing them leaves the pending edits untouched.

Call `store.subscribe(docKey => render(store.list(docKey)))` to listen for changes. It returns an
unsubscribe function. Pass `onListenerError(error, docKey)` in the store options to handle subscriber
errors. By default the store logs them to the console. A failed listener cannot undo a write or
prevent other listeners from running.

### Marks

A mark flags a passage without changing the document or locking the editor. Each scan groups
1–10 marks under one `scanId`. Severity is `info` (default), `warn` or `error`. A suggestion is optional.

```ts
const [mark] = await store.markRanges('guide.md', [{
  anchorText: 'The sync interval is 5 minutes.',
  category: 'Outdated interval',
  severity: 'error',
  description: 'Sync now runs every minute.',
  suggestion: 'The sync interval is 1 minute.',
}], 'Guide review')

if (mark.status === 'active' && mark.suggestion) {
  // The reviewer still needs to accept or reject this revision.
  await store.applyMark('guide.md', mark.id)
}
```

Use `createMarkRangesTool(store, { resolveDocKey })` to expose `mark_ranges` to an agent.
It takes `document`, optional `scan_topic` and `marks` with `anchor_text` (2–200 characters)
in place of `anchorText`. Missing or ambiguous quotes get `failed_anchor`. A fuzzy match
records the actual text. Conversion checks the exact quote and version again.
An `applied` mark links to its pending revision via `appliedRevisionId`. Only `accept` writes.

Subscribe to the store and read `listMarks(docKey)`. Use `dismissMark(docKey, id)`,
`dismissMarks(docKey, scanId?)` or `deleteMark(docKey, id)` to manage annotations.
After a host save, a store subclass can call `reconcileMarks(docKey, content, oldVersion, newVersion)`
inside `serial`. The store checks each quote and its surrounding text. A change to the context may
invalidate a mark even when the quote remains unique. Scan again to review the new text.
See the [example store](examples/markdown-review/src/memory-doc.ts).

### `DocumentSource` contract

```ts
interface DocumentSource {
  read(docKey: string): Promise<{ content: string; version: string }>
  write(docKey: string, content: string, expectedVersion: string): Promise<string>
}
```

- The version **must change whenever the content changes** (a counter, an ETag, a content hash).
- `write` is conditional: if the current version is not `expectedVersion`, throw
  `new EditNodError('version_conflict', ...)` and write nothing. Return the new version.
- Offsets are JavaScript string offsets (UTF-16 code units).
- `docKey` is an opaque string. Keeping it unique is up to you, e.g. include a workspace id.

### `createProposeTool`

A tool definition for any agent framework: a name, a description, JSON Schema parameters
(`document`, `anchor_text`, `new_text`, `op`, `reason`) and an `execute` function.

```ts
import { createProposeTool } from '@editnod/core'

const tool = createProposeTool(store, {
  resolveDocKey(document) {
    if (document !== 'guide.md') throw new TypeError('Unknown document')
    return document
  },
})

const receipt = await tool.execute({
  document: 'guide.md',
  anchor_text: 'The sync interval is 5 minutes.',
  new_text: 'The sync interval is 1 minute.',
})
```

Ambiguous or missing anchors come back as text, so the model can retry with a longer anchor.
Malformed arguments throw `TypeError`. `formatResult` and `formatError` override the wording.

## React + MDXEditor

The UI package requires React 19, MDXEditor 4.x (4.2.5 or newer) and Lexical 0.48.x.

This example uses Vite to load CSS. Include `vite/client` in `compilerOptions.types` in your
`tsconfig.json` for CSS import declarations.

```tsx
import { useMemo, useRef, useState } from 'react'
import { MDXEditor, headingsPlugin, listsPlugin, type MDXEditorMethods } from '@mdxeditor/editor'
import type { LexicalEditor } from 'lexical'
import type { Revision } from '@editnod/core'
import { ReviewBar, reviewPlugin, useReviewRevisions } from '@editnod/react-mdxeditor'
import '@mdxeditor/editor/style.css'
import '@editnod/react-mdxeditor/styles.css'

type Props = { markdown: string; contentSeq: number; revisions: Revision[]; busy: boolean
  accept(ids: string[]): void; reject(ids: string[]): void; save(md: string): void }

export function ReviewEditor({ markdown, contentSeq, revisions, busy, accept, reject, save }: Props) {
  const mdxRef = useRef<MDXEditorMethods>(null)
  const [editor, setEditor] = useState<LexicalEditor | null>(null)
  const plugins = useMemo(() => [headingsPlugin(), listsPlugin(), reviewPlugin({ onEditor: setEditor })], [])
  const { unplaced, readOnly, shouldIgnoreChange } = useReviewRevisions({
    mdxRef, editor, markdown, contentSeq, revisions,
    onAccept: (id) => accept([id]), onReject: (id) => reject([id]),
  })
  return (
    <>
      <ReviewBar revisions={revisions} unplaced={unplaced} busy={busy} editor={editor} onAccept={accept} onReject={reject} />
      <MDXEditor ref={mdxRef} markdown={markdown} plugins={plugins} readOnly={readOnly}
        contentEditableClassName="rl-review-root"
        onChange={(md, initialMarkdownNormalize) => {
          if (!initialMarkdownNormalize && !readOnly && !shouldIgnoreChange()) save(md)
        }} />
    </>
  )
}
```

- `contentEditableClassName="rl-review-root"` is required: the styles that hide a replaced block
  select its direct children.
- `markdown` is the **saved** content. Bump `contentSeq` to load new saved content into the editor.
- Check `shouldIgnoreChange()` in `onChange`: the hook's own updates are not user edits.
- Pass `readOnly` to the editor.
- Set `inlineReplacements: true` on `useReviewRevisions` to show small word or number
  changes side by side within the sentence. Larger rewrites still use separate rows.
- Set CSS `color-scheme: light` or `dark` on the host container to match its theme. Use `light dark`
  to follow the system. Browsers without `light-dark()` use the light palette. Override the
  `--rl-*` variables on the container to supply custom colors.
- Set `labels.acceptTitle` and `labels.rejectTitle` on the hook to translate card button tooltips.
- Images in a card are resolved by your optional `resolveImage(src)` (pass it to `useReviewRevisions`).
  Without it, only relative paths load; an absolute URL from a proposal is shown as text, so merely
  showing a card never fetches a URL the model chose.

Pass `marks` to `useReviewRevisions` and use `MarkReviewBar` to navigate. Connect
`focusMark(root, id)` and clicks on `[data-mark-id]` to the same selected ID in your sidebar.
Keep `unplacedMarks` accessible there. Cross-block marks, overlaps and marks hidden by
pending replacements may have no visible highlight. Annotations never export to Markdown.

### While reviewing

These rules belong to the host application; the library does not track editor state.

- Revisions are anchored to the saved content, not to an unsaved draft in the editor.
- While revisions are pending, the document is read-only (`readOnly` from the hook).
- If the editor has unsaved changes, do not show review cards: ask the user to save or discard first.
- After accept or reject, read the document again. Bump `contentSeq` only if the content actually
  changed. Replacing the content clears the editor's undo history and selection.

## Known limitations

- If a document with pending revisions is changed outside the store, those revisions drift and must
  be proposed again.
- A batch accept can partly succeed: valid revisions are written, drifted ones are returned.
- Marks and revisions are kept in memory only.
- There is one card style (block-level cards).
- The Node example's `FileSource` assumes a single writer.

## Examples

- [`examples/markdown-review`](examples/markdown-review): a Markdown editor with a scripted assistant.
  Choose **Mark issues** or [open the marks demo](https://metrox2018-eng.github.io/EditNod/?marks) to inspect highlights. Select **Propose edit**
  on a mark, then accept or reject the new revision.
  Choose **Update sync and history** to revise the Orbit Notes guide. Select a chat card to
  find its edit, then click an edit to find its message. Accept faster sync in chat and reject
  longer history in the document. Open **Markdown** to check what changed.
  Edits stay in memory until you reset or reload.
- [`examples/node-agent`](examples/node-agent): a command-line agent against any OpenAI-compatible
  endpoint with your own key. It asks about each edit before writing the file.
  ```bash
  npm run build -w @editnod/core
  OPENAI_BASE_URL=https://api.openai.com/v1 OPENAI_API_KEY=... MODEL=... \
    node examples/node-agent/src/cli.ts notes.md "Fix typos"   # Node.js 22.18+
  ```

## License

EditNod is source-available under the [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE).
Section 2 excludes Anthropic, PBC and related parties as defined there. The exclusion
also applies to redistributions and derivative works. See the [license project](https://github.com/the-shop/mitnc)
for background.

`packages/core/src/sequence-matcher.ts` is ported from difflib.js; see
[THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES).
