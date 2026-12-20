# @editnod/core

[English](https://github.com/metrox2018-eng/EditNod/blob/main/packages/core/README.md) · 中文 · **[在线体验](https://metrox2018-eng.github.io/EditNod/)**

把 AI 建议定位到原文，交给用户逐条审阅。只有接受修订才会写入文档。支持 Node.js 20+ 和浏览器，使用 ESM，零运行时依赖。

```bash
npm install @editnod/core
```

![从标记到接受修订的演示](https://raw.githubusercontent.com/metrox2018-eng/EditNod/main/docs/assets/editnod-review.gif)

以下示例在内存中管理一份文档。实际接入时，用你的存储实现 `DocumentSource`，并在写入时原子地检查版本。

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

用 `store.list('guide.md')` 读取待审修订。`markRanges` 可以只标记问题，`applyMark` 把建议转为待审修订，仍需人工接受。
通过 `createProposeTool` 和 `createMarkRangesTool` 将这两种操作接入模型。

本包采用 MITNC-1.0 源码可用许可，第 2 条排除 Anthropic, PBC 及其中定义的相关主体。

[完整文档](https://github.com/metrox2018-eng/EditNod/blob/main/README.zh-CN.md) · [示例](https://github.com/metrox2018-eng/EditNod/tree/main/examples) · [MITNC-1.0](https://github.com/metrox2018-eng/EditNod/blob/main/LICENSE) · [第三方声明](https://github.com/metrox2018-eng/EditNod/blob/main/THIRD_PARTY_NOTICES)
