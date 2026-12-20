# @editnod/react-mdxeditor

English · [中文](https://github.com/metrox2018-eng/EditNod/blob/main/packages/react-mdxeditor/README.zh-CN.md) · **[Live demo](https://metrox2018-eng.github.io/EditNod/)**

Show AI annotations and accept or reject edits inside MDXEditor. This ESM package uses React 19, MDXEditor 4.x (4.2.5 or newer) and Lexical 0.48.x.

```bash
npm install @editnod/react-mdxeditor @editnod/core react@19 react-dom@19 @mdxeditor/editor@^4.2.5
npm install lexical@0.48 @lexical/list@0.48 @lexical/mark@0.48 @lexical/react@0.48
```

![From an inline mark to an accepted edit](https://raw.githubusercontent.com/metrox2018-eng/EditNod/main/docs/assets/editnod-review.gif)

The host supplies the saved text, marks and revisions to this read-only review pane. Import both stylesheets. For Vite, include the `vite/client` types.

```tsx
import { useMemo, useRef, useState } from 'react'
import { MDXEditor, type MDXEditorMethods } from '@mdxeditor/editor'
import type { LexicalEditor } from 'lexical'
import type { Mark, Revision } from '@editnod/core'
import { reviewPlugin, useReviewRevisions } from '@editnod/react-mdxeditor'
import '@mdxeditor/editor/style.css'
import '@editnod/react-mdxeditor/styles.css'

type Props = {
  markdown: string
  contentSeq: number
  revisions: Revision[]
  marks?: Mark[]
  onAccept(id: string): void
  onReject(id: string): void
}

export function ReviewPane(props: Props) {
  const mdxRef = useRef<MDXEditorMethods>(null)
  const [editor, setEditor] = useState<LexicalEditor | null>(null)
  const plugins = useMemo(() => [reviewPlugin({ onEditor: setEditor })], [])
  useReviewRevisions({ ...props, mdxRef, editor, inlineReplacements: true })

  return <MDXEditor ref={mdxRef} markdown={props.markdown} plugins={plugins}
    contentEditableClassName="rl-review-root" readOnly />
}
```

Call `store.accept(docKey, [id])` or `store.reject(docKey, [id])` from the callbacks and refresh the list. When saved content changes, update `markdown` and increment `contentSeq`.
Use `ReviewBar` and `MarkReviewBar` for navigation. The hook returns `unplaced` and `unplacedMarks` so the host can list items without a visible range.

Source-available under MITNC-1.0. Section 2 excludes Anthropic, PBC and the related parties defined there.

[Full guide](https://github.com/metrox2018-eng/EditNod/blob/main/README.md) · [Examples](https://github.com/metrox2018-eng/EditNod/tree/main/examples) · [MITNC-1.0](https://github.com/metrox2018-eng/EditNod/blob/main/LICENSE) · [Third-party notices](https://github.com/metrox2018-eng/EditNod/blob/main/THIRD_PARTY_NOTICES)
