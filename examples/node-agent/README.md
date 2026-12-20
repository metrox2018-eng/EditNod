# node-agent

A command-line agent that asks a model for edits to a Markdown file, then asks you about each edit.
The file changes only when you accept an edit.

It talks to any OpenAI-compatible `/chat/completions` endpoint with plain `fetch`: no SDK.

## Run it

Requires Node.js 22.18 or later, which runs the TypeScript sources directly.

```bash
npm install
npm run build -w @editnod/core

export OPENAI_BASE_URL=https://api.openai.com/v1
export OPENAI_API_KEY=...
export MODEL=...
node examples/node-agent/src/cli.ts README.md "Fix typos and tighten the wording"
```

For each proposed edit you see the old text, the new text and the model's reason, then `accept? [y/N]`.
Accepted edits are written in one go. An edit whose text no longer matches the file is skipped and reported.

## How it fits together

| File | Role |
| --- | --- |
| `src/file-source.ts` | `FileSource`, a `DocumentSource` over files. The version is the SHA-256 of the content. |
| `src/run.ts` | `runAgent()`, the tool-calling loop (at most 8 rounds). Returns the revisions proposed in this run. |
| `src/cli.ts` | Reads the environment, runs the agent, asks about each revision, calls `store.accept()`. |

`runAgent()` takes the `RevisionStore` from the caller, so the same store can serve a UI, an HTTP API
or this prompt:

```ts
const store = new RevisionStore(new FileSource())
const revisions = await runAgent({ store, docKey: 'notes.md', baseUrl, apiKey, model, instruction, documentText })
await store.accept('notes.md', revisions.map((r) => r.id))
```

`FileSource` is for a single writer. It re-reads the file and compares versions before writing, but
another process can still change the file between that check and the write.
