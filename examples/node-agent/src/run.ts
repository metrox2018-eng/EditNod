/**
 * A minimal agent loop against any OpenAI-compatible /chat/completions endpoint, using only fetch.
 * The model gets one tool, propose_edit; its edits become pending revisions in the caller's store.
 */
import { createProposeTool, type Revision, type RevisionStore } from '@editnod/core'

export interface RunAgentOptions {
  store: RevisionStore
  docKey: string
  /** For example https://api.openai.com/v1 */
  baseUrl: string
  apiKey: string
  model: string
  instruction: string
  documentText: string
  fetchImpl?: typeof fetch
}

const MAX_ROUNDS = 8

interface ToolCall {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

interface AssistantMessage {
  role: 'assistant'
  content: string | null
  tool_calls?: ToolCall[]
}

type Message =
  | { role: 'system' | 'user'; content: string }
  | AssistantMessage
  | { role: 'tool'; tool_call_id: string; content: string }

function parseMessage(body: unknown): AssistantMessage {
  const message = (body as { choices?: { message?: unknown }[] } | null)?.choices?.[0]?.message
  if (typeof message !== 'object' || message === null) throw new Error('the model response has no choices[0].message')
  const m = message as { content?: unknown; tool_calls?: unknown }
  const calls = m.tool_calls ?? []
  if (!Array.isArray(calls)) throw new Error('tool_calls in the model response is not an array')
  for (const c of calls) {
    const f = (c as { function?: { name?: unknown; arguments?: unknown } } | null)?.function
    if (typeof (c as { id?: unknown })?.id !== 'string' || typeof f?.name !== 'string' || typeof f.arguments !== 'string') {
      throw new Error('a tool call in the model response is malformed')
    }
  }
  return {
    role: 'assistant',
    content: typeof m.content === 'string' ? m.content : null,
    ...(calls.length > 0 ? { tool_calls: calls as ToolCall[] } : {}),
  }
}

/** Run the loop until the model stops calling tools (at most 8 rounds); return the revisions it proposed. */
export async function runAgent(opts: RunAgentOptions): Promise<Revision[]> {
  const { store, docKey } = opts
  const fetchImpl = opts.fetchImpl ?? fetch
  const tool = createProposeTool(store, {
    resolveDocKey(document) {
      if (document !== docKey) throw new TypeError(`unknown document "${document}"; the only document is "${docKey}"`)
      return docKey
    },
  })
  const before = new Set(store.list(docKey).map((r) => r.id))
  const messages: Message[] = [
    {
      role: 'system',
      content: `You edit the document "${docKey}" by calling ${tool.name}. Your edits are proposals: a person reviews each one before it is applied. Make one call per edit, then reply with a short summary.`,
    },
    { role: 'user', content: `${opts.instruction}\n\nDocument "${docKey}":\n\n${opts.documentText}` },
  ]
  const tools = [{ type: 'function', function: { name: tool.name, description: tool.description, parameters: tool.parameters } }]

  for (let round = 0; round < MAX_ROUNDS; round++) {
    const res = await fetchImpl(`${opts.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${opts.apiKey}` },
      body: JSON.stringify({ model: opts.model, messages, tools }),
    })
    if (!res.ok) throw new Error(`chat/completions returned ${res.status}: ${(await res.text()).slice(0, 500)}`)
    const message = parseMessage(await res.json())
    messages.push(message)
    if (!message.tool_calls) break
    for (const call of message.tool_calls) {
      messages.push({ role: 'tool', tool_call_id: call.id, content: await runToolCall(tool, call) })
    }
  }
  return store.list(docKey).filter((r) => !before.has(r.id))
}

/** Bad arguments go back to the model as text so it can retry; anything else is a real failure and is thrown. */
async function runToolCall(tool: ReturnType<typeof createProposeTool>, call: ToolCall): Promise<string> {
  if (call.function.name !== tool.name) return `error: unknown tool "${call.function.name}"`
  let args: unknown
  try {
    args = JSON.parse(call.function.arguments)
  } catch {
    return 'error: arguments are not valid JSON'
  }
  try {
    return await tool.execute(args)
  } catch (e) {
    if (e instanceof TypeError) return `error: ${e.message}`
    throw e
  }
}
