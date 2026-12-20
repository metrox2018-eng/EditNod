import type { DiffOp, ProposeTool } from '@editnod/core'

export const DEMO_DOC = 'sample.md'

export interface ScriptStep {
  anchor_text: string
  new_text: string
  op?: DiffOp
  reason: string
}

export interface Prompt {
  label: string
  request: string
  icon: 'mark' | 'edit' | 'grammar' | 'expand' | 'reset'
  steps: ScriptStep[]
}

const historyProbe: ScriptStep = { anchor_text: '30 days', new_text: '90 days', reason: 'Extend note history' }

export const prompts: Prompt[] = [
  {
    label: 'Update sync and history',
    request: 'Sync every minute and keep 90 days of note history.',
    icon: 'reset',
    steps: [
      {
        anchor_text: 'The sync interval is 5 minutes.',
        new_text: 'The sync interval is 1 minute.',
        reason: 'Sync · 5 minutes → 1 minute',
      },
      historyProbe,
      {
        anchor_text: 'Every plan keeps 30 days of note history.',
        new_text: 'Every plan keeps 90 days of note history.',
        reason: 'Note history · 30 days → 90 days',
      },
    ],
  },
  {
    label: 'Improve writing',
    request: 'Make the introduction and offline instructions more concise.',
    icon: 'edit',
    steps: [
      {
        anchor_text: 'Orbit Notes gives you the ability to keep your Markdown notes in sync across all of your devices.',
        new_text: 'Orbit Notes syncs your Markdown notes across devices.',
        reason: 'Shorten the introduction',
      },
      {
        anchor_text: 'You can continue to work on your notes even when you do not have an internet connection.',
        new_text: 'Keep writing even when you’re offline.',
        reason: 'Simplify the offline instructions',
      },
    ],
  },
  {
    label: 'Fix grammar',
    request: 'Check the guide for grammar mistakes.',
    icon: 'grammar',
    steps: [
      {
        anchor_text: 'You can restore a earlier version from the History menu.',
        new_text: 'You can restore an earlier version from the History menu.',
        reason: 'a → an',
      },
      {
        anchor_text: 'Our team respond to questions on weekdays.',
        new_text: 'Our team responds to questions on weekdays.',
        reason: 'respond → responds',
      },
    ],
  },
  {
    label: 'Expand content',
    request: 'Add a privacy section and explain how to finish setup.',
    icon: 'expand',
    steps: [
      {
        anchor_text: '## Support',
        new_text: '## Privacy\n\nNotes are encrypted on your device before upload.',
        op: 'insert_before',
        reason: 'Explain where encryption happens',
      },
      {
        anchor_text: '```bash\nnpm install -g orbit-notes\n```',
        new_text: 'Run `orbit init` in your notes folder.',
        op: 'insert_after',
        reason: 'Add the missing setup command',
      },
    ],
  },
]

export function preparePrompt(prompt: Prompt, markdown: string): Prompt {
  const steps = prompt.steps.filter(step => {
    // Only demonstrate ambiguity when the tool will reject the short anchor.
    // After a previous accept, the refund period could be the sole remaining match.
    if (step === historyProbe) {
      const anchor = step.anchor_text
      return markdown.indexOf(anchor) !== markdown.lastIndexOf(anchor)
    }
    return !markdown.includes(step.new_text)
  })
  return { ...prompt, steps }
}

export function runStep(tool: Pick<ProposeTool, 'execute'>, step: ScriptStep): Promise<string> {
  return tool.execute({ document: DEMO_DOC, ...step })
}

/** The offline composer accepts a preset or one explicit, unambiguous text substitution. */
export function parseRequest(input: string, markdown: string): Prompt | null {
  const request = input.trim()
  const normalized = request.toLowerCase()
  const preset = [...prompts, markPrompt].find(p => [p.label, p.request].some(text => text.toLowerCase() === normalized))
  if (preset) return preset
  const match = /^(?:replace\s+|把)[“"]([^”"\n]+)[”"](?:\s+with\s+|改成|替换为)[“"]([^”"\n]+)[”"][.。]?$/i.exec(request)
  if (!match) return null
  const [, from, to] = match
  const index = markdown.indexOf(from)
  if (index < 0 || index !== markdown.lastIndexOf(from) || from === to || !from.trim() || !to.trim()) return null
  const line = markdown.split('\n').find(text => text.includes(from))
  if (!line || /[<>`*_~#|[\]]/.test(line + to)) return null
  return {
    label: 'Replace text', request, icon: 'edit',
    steps: [{ anchor_text: line, new_text: line.replace(from, () => to), reason: `${from} → ${to}` }],
  }
}

export const markPrompt: Prompt = {
  label: 'Mark issues', icon: 'mark', steps: [],
  request: 'Mark unclear wording and outdated facts.',
}

/** Only flag passages still present in the user's draft. Never re-flag a corrected fact via fuzzy matching. */
export function scanRequest(markdown: string) {
  const [sync, , history] = prompts[0].steps
  const marks = [
    {
      anchor_text: 'gives you the ability to', severity: 'info', category: 'Wordy phrasing',
      description: 'Start with a direct verb like “syncs”.',
    },
    {
      anchor_text: sync.anchor_text, severity: 'error', category: 'Outdated sync interval',
      description: 'Sync now runs every minute.', suggestion: sync.new_text,
    },
    {
      anchor_text: history.anchor_text, severity: 'warn', category: 'History limit',
      description: 'Keep 90 days of history. Refunds stay at 30.', suggestion: history.new_text,
    },
  ].filter(m => markdown.includes(m.anchor_text))
  return { document: DEMO_DOC, scan_topic: 'Guide review', marks }
}
