# @editnod/react-mdxeditor

[English](https://github.com/metrox2018-eng/EditNod/blob/main/packages/react-mdxeditor/README.md) · 中文 · **[在线体验](https://metrox2018-eng.github.io/EditNod/)**

在 MDXEditor 里显示 AI 标记和修订卡片，审阅者可直接接受或拒绝修改。支持 React 19、MDXEditor 4.x（至少 4.2.5）和 Lexical 0.48.x，使用 ESM。

```bash
npm install @editnod/react-mdxeditor @editnod/core react@19 react-dom@19 @mdxeditor/editor@^4.2.5
npm install lexical@0.48 @lexical/list@0.48 @lexical/mark@0.48 @lexical/react@0.48
```

![从标记到接受修订的演示](https://raw.githubusercontent.com/metrox2018-eng/EditNod/main/docs/assets/editnod-review.gif)

以下只读审阅面板由宿主提供原文、标记和修订。两个样式文件都需要引入。使用 Vite 时，请启用 `vite/client` 类型。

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

在回调中调用 `store.accept(docKey, [id])` 或 `store.reject(docKey, [id])`，并刷新修订列表。保存内容变化时更新 `markdown` 并递增 `contentSeq`。
`ReviewBar` 和 `MarkReviewBar` 提供导航。无法在正文显示的条目可通过 Hook 返回的 `unplaced` 和 `unplacedMarks` 在侧栏展示。

本包采用 MITNC-1.0 源码可用许可，第 2 条排除 Anthropic, PBC 及其中定义的相关主体。

[完整文档](https://github.com/metrox2018-eng/EditNod/blob/main/README.zh-CN.md) · [示例](https://github.com/metrox2018-eng/EditNod/tree/main/examples) · [MITNC-1.0](https://github.com/metrox2018-eng/EditNod/blob/main/LICENSE) · [第三方声明](https://github.com/metrox2018-eng/EditNod/blob/main/THIRD_PARTY_NOTICES)
