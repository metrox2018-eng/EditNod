# EditNod

[English](README.md) · 中文 · **[在线体验](https://metrox2018-eng.github.io/EditNod/)**

EditNod 是一个 TypeScript 文档审阅库。AI 可以标记问题、提出修改，审阅者在正文中逐条决定是否接受。只有接受的修订才会写入文档。

![AI 标出三处问题。点击对话卡片定位正文，点击正文高亮查看对应的对话说明。审阅者将同步间隔的标记转为修订，接受后原文才从 5 分钟改为 1 分钟。](docs/assets/editnod-review.gif)

- `@editnod/core`：锚定、标记、待审修订、安全的批量接受，以及与框架无关的 Agent 工具。零运行时依赖，可在 Node 和浏览器中运行。
- `@editnod/react-mdxeditor`：在 [MDXEditor](https://mdxeditor.dev) 中显示标记高亮和修订卡片，提供带上一处/下一处导航的审阅条，
  以及让卡片与修订保持同步的 Hook。

## 本地运行

使用 Node.js 24，在仓库根目录运行以下命令。

```bash
npm ci
npm run dev -w markdown-review
```

在终端显示的本地地址打开 Demo，选择 **Mark issues**。示例使用预设请求，无需 API Key。
在仓库根目录运行 `npm run build` 可构建两个 ESM 包。
用法见[核心包](packages/core/README.zh-CN.md)和 [React 界面包](packages/react-mdxeditor/README.zh-CN.md)。
[发布前检查](docs/releasing.md)会在本地验证两个安装包。

## Core

### `RevisionStore`

待审修订按文档保存在内存中。文档本身通过使用方提供的 `DocumentSource` 读写。

以下示例假设 `source` 提供文档读写，`approved` 是审阅者对这条修订的决定。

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

`propose` 只读取文档。锚文本重复时返回 `anchor_ambiguous`。没有精确匹配时会尝试模糊匹配，
记录实际命中的原文。没有可用匹配时返回 `anchor_not_found`。

`accept` 会核对提议时记录的版本和原文，一次写入仍然有效的修订。
版本过期、原文不符或与同批其他修改冲突的修订会从待审列表移除，ID 在 `drifted` 中返回。

`op` 默认为 `replace`，也可指定 `insert_before` 或 `insert_after` 在锚文本前后插入内容。
在同一位置重复插入相同内容时，即使用了不同的锚文本，新提议也会取代旧提议。内容不同的插入会分别保留。
`list`、`propose` 和 `applyMark` 返回的修订都是副本，修改副本不会改变待审内容。

使用 `store.subscribe(docKey => render(store.list(docKey)))` 监听变化，返回的函数用于取消订阅。
可以在构造选项中提供 `onListenerError(error, docKey)` 处理订阅者异常，默认输出到控制台。
单个订阅者出错不会影响写入结果或其他订阅者。

### 标记（Marks）

标记用来指出原文中的问题。它不会修改文档，只有标记时仍可编辑正文。每次扫描可生成 1–10 条标记，
共用一个 `scanId`。级别包括提示（`info`，默认）、警告（`warn`）和错误（`error`），可以附上替换建议。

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

通过 `createMarkRangesTool(store, { resolveDocKey })` 向 Agent 提供 `mark_ranges` 工具。
参数为 `document`、可选的 `scan_topic` 和 `marks` 数组。数组内使用 `anchor_text`（2–200 个字符）表示原文。
找不到或无法唯一定位的标记记为 `failed_anchor`。模糊匹配会记录实际命中的文本，转为修订前再次核对原文和版本。
`applied` 表示已通过 `appliedRevisionId` 关联修订，只有接受修订才会写入。

订阅仓库变化后，通过 `listMarks(docKey)` 读取标记。用 `dismissMark(docKey, id)` 忽略单条，
用 `dismissMarks(docKey, scanId?)` 忽略一组或全部，用 `deleteMark(docKey, id)` 删除记录。
宿主自行保存时，仓库子类可以在 `serial` 内调用 `reconcileMarks(docKey, content, oldVersion, newVersion)`，
核对标记原文和上下文。即使原文仍能唯一匹配，上下文变化也可能使标记失效，此时请重新扫描。
详见[示例存储实现](examples/markdown-review/src/memory-doc.ts)。

### `DocumentSource` 契约

```ts
interface DocumentSource {
  read(docKey: string): Promise<{ content: string; version: string }>
  write(docKey: string, content: string, expectedVersion: string): Promise<string>
}
```

- **内容变化时版本必须变化**（计数器、ETag、内容哈希均可）。
- `write` 是条件写入：当前版本不等于 `expectedVersion` 时，抛出 `new EditNodError('version_conflict', ...)`，不写入任何内容。
  成功时返回新版本。
- 偏移量是 JavaScript 字符串偏移（UTF-16 码元）。
- `docKey` 是不透明字符串，唯一性由使用方保证，例如带上工作区 id。

### `createProposeTool`

可交给任意 Agent 框架的工具定义：名称、描述、JSON Schema 参数（`document`、`anchor_text`、`new_text`、`op`、`reason`）
和 `execute` 函数。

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

锚文本歧义或未命中时以文本返回，模型可以加长锚文本重试。参数格式错误时抛出 `TypeError`。用 `formatResult` 和
`formatError` 可以改写回执文案。

## React + MDXEditor

界面包需要 React 19、MDXEditor 4.x（至少 4.2.5）和 Lexical 0.48.x。

示例使用 Vite 加载样式。TypeScript 项目可在 `tsconfig.json` 的 `compilerOptions.types` 中加入 `vite/client`，让编译器识别 CSS 导入。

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

- 必须设置 `contentEditableClassName="rl-review-root"`：隐藏被替换原块的样式按它的直接子元素选择。
- `markdown` 是**已保存**的内容。要把新保存的内容载入编辑器，就递增 `contentSeq`。
- 在 `onChange` 中检查 `shouldIgnoreChange()`：Hook 自己对编辑器的更新不是用户编辑。
- 把 `readOnly` 传给编辑器。
- 在 `useReviewRevisions` 中设置 `inlineReplacements: true`，可在同一句中并排显示替换前后的短词或数字。大段改写仍分行显示。
- 在宿主容器上设置 CSS `color-scheme: light` 或 `dark` 来匹配应用主题，设为 `light dark` 则跟随系统。
  不支持 `light-dark()` 的浏览器使用浅色配色。可在容器上覆盖 `--rl-*` 变量自定义颜色。
- 通过 Hook 的 `labels.acceptTitle` 和 `labels.rejectTitle` 自定义卡片按钮的悬浮提示。
- 卡片中的图片经可选的 `resolveImage(src)`（传给 `useReviewRevisions`）解析。不提供时只加载相对路径；
  修订中的绝对地址以文本显示，仅仅显示卡片不会请求模型指定的地址。

给 `useReviewRevisions` 传入 `marks`，通过 `MarkReviewBar` 导航。将 `focusMark(root, id)`
和正文中 `[data-mark-id]` 的点击事件关联到侧栏的选中项。跨段、重叠或被待审修订遮挡的标记可能无法在正文高亮，
可通过 `unplacedMarks` 在侧栏保留入口。标记不会写入导出的 Markdown。

### 审阅期间

以下约定由宿主应用负责，库不感知编辑器状态。

- 修订锚定在已保存的内容上，而不是编辑器里未保存的草稿。
- 有待审修订时文档只读（取 Hook 返回的 `readOnly`）。
- 编辑器有未保存修改时不显示修订卡片，提示用户先保存或放弃。
- 接受或拒绝后重新读取文档，只有内容确实变化时才递增 `contentSeq`。整篇替换内容会清空编辑器的撤销记录和选区。

## 已知限制

- 有待审修订的文档如果在修订仓之外被改动，这些修订会漂移，需要重新提议。
- 批量接受可能部分成功：有效的修订写入，漂移的修订被返回。
- 标记与修订只保存在内存中。
- 卡片样式只有一种（块级卡片）。
- Node 示例中的 `FileSource` 假定只有一个写者。

## 示例

- [`examples/markdown-review`](examples/markdown-review)：带脚本助手的 Markdown 编辑器。
  选择 **Mark issues** 或[直接体验标记功能](https://metrox2018-eng.github.io/EditNod/?marks)，点击正文高亮和右侧卡片互相定位。
  点击 **Propose edit** 将建议转为修订，再决定接受或拒绝。
  选择 **Update sync and history**，让助手修改 Orbit Notes 指南中的同步间隔和历史记录保留时间。
  点击对话卡片定位正文修订，再点击正文修订找到对应消息。
  在对话里接受缩短同步间隔，在正文中拒绝延长历史记录，再打开 **Markdown** 核对实际写入的内容。
  修改仅保存在内存中，重置或刷新页面后清空。
- [`examples/node-agent`](examples/node-agent)：命令行 Agent，使用你自己的 Key 调用任意 OpenAI 兼容接口，
  写入文件前逐条询问是否接受。
  ```bash
  npm run build -w @editnod/core
  OPENAI_BASE_URL=https://api.openai.com/v1 OPENAI_API_KEY=... MODEL=... \
    node examples/node-agent/src/cli.ts notes.md "Fix typos"   # Node.js 22.18+
  ```

## 许可

EditNod 采用 [MIT + NO CLAUDE License（MITNC-1.0）](LICENSE)，属于源码可用项目。
第 2 条排除了 Anthropic, PBC 及该条款定义的相关主体。再分发和衍生作品也须保留这一限制。
背景见[协议项目](https://github.com/the-shop/mitnc)。

`packages/core/src/sequence-matcher.ts` 移植自 difflib.js，见 [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES)。
