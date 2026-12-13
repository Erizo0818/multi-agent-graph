// Cuts a worker transcript (`orca orchestration worker-read`) into steps and labels them.
// One step = one `reasoning` message plus the tool calls and text after it, up to the next
// `reasoning` message. A `user` message is a step of its own.

export type TranscriptBlock = {
  type: string
  text?: string
  name?: string
  input?: unknown
  state?: string
  exitCode?: number
}

export type TranscriptMessage = {
  id?: string
  timestamp: number
  role: string
  blocks?: TranscriptBlock[]
  from?: { orchestration?: { message?: string; dispatchId?: string } } | null
}

export type ToolLine = { name: string; arg: string; failed: boolean }

export type Step = {
  ts: number
  end: number
  kind: 'task' | 'step'
  label: string
  /** The label is a shell command: draw it in the monospace font. */
  mono: boolean
  /** First sentence of the reasoning text. */
  think: string
  /** Start of the reply text, when the step wrote one. */
  text: string
  /** The first tool calls, at most MAX_TOOL_LINES. */
  tools: ToolLine[]
  toolCount: number
}

export const MAX_TOOL_LINES = 6
const ARG_LIMIT = 92
const COMMAND_KEYS = ['command', 'cmd', 'CommandLine']
const PATH_KEYS = ['file_path', 'path', 'filePath', 'AbsolutePath']
const OTHER_KEYS = ['pattern', 'query', 'url', 'prompt', 'description']
const SAVED_OUTPUT_TEXT = '（上一条命令的完整输出）'
const SAVED_OUTPUT = /(?:\/\.system_generated\/steps\/\d+\/output\.txt|\/agy-sessions\/.*\/output\.txt)$/

type ToolKind = 'exec' | 'read' | 'other'
type RawTool = { name: string; kind: ToolKind; full: string; failed: boolean }
type RawStep = { ts: number; end: number; kind: 'task' | 'step'; first: boolean; think: string; text: string; tools: RawTool[] }

function stringField(record: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string') return value
    if (Array.isArray(value)) return value.map(String).join(' ')
  }
  return null
}

function clip(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}…` : text
}

function clean(text: string, root: string | null): string {
  let result = text
  if (root) result = result.split(`${root}/`).join('').split(root).join('.')
  return result.replace(/\s+/g, ' ').trim()
}

function baseName(path: string): string {
  const parts = path.replace(/\/+$/, '').split('/')
  return parts[parts.length - 1] || path
}

function rawTool(block: TranscriptBlock, root: string | null): RawTool {
  const name = block.name ?? 'tool'
  const failed = block.state === 'failed'
  const input = block.input
  if (typeof input === 'string') return { name, kind: 'other', full: clean(input, root), failed }
  if (!input || typeof input !== 'object') return { name, kind: 'other', full: '', failed }
  const record = input as Record<string, unknown>
  const command = stringField(record, COMMAND_KEYS)
  if (command !== null) return { name, kind: 'exec', full: clean(command, root), failed }
  const path = stringField(record, PATH_KEYS)
  if (path !== null) {
    if (SAVED_OUTPUT.test(path)) return { name, kind: 'read', full: SAVED_OUTPUT_TEXT, failed }
    const relative = clean(path, root)
    // Why: a path outside the workspace is long and says little; its file name is enough.
    const shown = relative.startsWith('/') || relative.startsWith('~') ? baseName(relative) : relative
    return { name, kind: /read|view|open|cat/i.test(name) ? 'read' : 'other', full: shown, failed }
  }
  const other = stringField(record, OTHER_KEYS) ?? Object.values(record).find((value) => typeof value === 'string')
  return { name, kind: 'other', full: clean(typeof other === 'string' ? other : JSON.stringify(record), root), failed }
}

function firstSentence(text: string): string {
  const trimmed = text.trim()
  if (!trimmed) return ''
  return clip(trimmed.split(/(?<=[.!?。！？])\s/)[0].replace(/\s+/g, ' '), 150)
}

/** A command that first puts quoted text or a command's output into a variable, the way workers write a report. */
const BODY_FIRST = /(?:^|[;&|])\s*[A-Za-z_]\w*=(?:["']|\$\()/
/** How Orca ends a command it has cut short. */
const CUT_SHORT = /…\s*\(truncated\)$/

function isReport(tools: RawTool[]): boolean {
  const commands = tools.filter((tool) => tool.kind === 'exec')
  if (commands.some((tool) => /orchestration\s+send\b/.test(tool.full) && /worker_done/.test(tool.full))) return true
  // Why: Orca cuts a long command short, and the `send` comes after the report body. A command
  // that is shown whole and has no `send` is not a report.
  const last = tools[tools.length - 1]
  return Boolean(last && last.kind === 'exec' && CUT_SHORT.test(last.full) && BODY_FIRST.test(last.full))
}

function labelOf(step: RawStep): { label: string; mono: boolean } {
  if (step.kind === 'task') return { label: step.first ? '收到任务说明' : '收到消息', mono: false }
  const tools = step.tools
  if (isReport(tools)) return { label: '发送 worker_done 报告', mono: false }
  if (tools.some((tool) => tool.kind === 'exec' && /orchestration\s+ask\b/.test(tool.full))) {
    return { label: '向协调者提问', mono: false }
  }
  if (tools.length === 0) return { label: step.text ? '写回复' : '思考', mono: false }
  if (tools.length === 1) {
    const only = tools[0]
    if (only.full === SAVED_OUTPUT_TEXT) return { label: '读上一条命令的完整输出', mono: false }
    if (only.kind === 'read') return { label: `读 ${baseName(only.full)}`, mono: false }
    return { label: clip(only.full || only.name, 54), mono: only.kind === 'exec' }
  }
  if (tools.every((tool) => tool.kind === 'read')) return { label: `读 ${tools.length} 个文件`, mono: false }
  if (tools.every((tool) => tool.kind === 'exec')) {
    return { label: `${tools[0].full.slice(0, 40)}… 等 ${tools.length} 条命令`, mono: false }
  }
  const counts = new Map<string, number>()
  for (const tool of tools) counts.set(tool.name, (counts.get(tool.name) ?? 0) + 1)
  return { label: [...counts].map(([name, count]) => `${name} ×${count}`).join(' · '), mono: false }
}

/** True when the transcript window starts after the worker's first message. */
export function isTruncated(messages: TranscriptMessage[]): boolean {
  return messages.length > 0 && messages[0].role !== 'user'
}

/**
 * Keeps the messages of one dispatch. A worker session can serve several dispatches (a follow-up
 * continues the same chat); each one starts at a `user` message that names its dispatch.
 */
export function messagesOfDispatch(messages: TranscriptMessage[], dispatchId: string | null): TranscriptMessage[] {
  if (!dispatchId) return messages
  const ownerOf = (message: TranscriptMessage): string | undefined =>
    message.role === 'user' ? message.from?.orchestration?.dispatchId : undefined
  const firstMine = messages.findIndex((message) => ownerOf(message) === dispatchId)
  const mine = firstMine >= 0 ? messages.slice(firstMine) : messages
  const nextOther = mine.findIndex((message) => {
    const owner = ownerOf(message)
    return owner !== undefined && owner !== dispatchId
  })
  return nextOther >= 0 ? mine.slice(0, nextOther) : mine
}

export function splitSteps(
  messages: TranscriptMessage[],
  options: { root?: string | null; dispatchId?: string | null } = {}
): Step[] {
  const root = options.root ?? null
  const raw: RawStep[] = []
  let current: RawStep | null = null
  let seenUser = false
  for (const message of messagesOfDispatch(messages, options.dispatchId ?? null)) {
    if (message.role === 'user') {
      const isTask = message.from?.orchestration?.message === 'task' || !seenUser
      raw.push({ ts: message.timestamp, end: message.timestamp, kind: 'task', first: isTask, think: '', text: '', tools: [] })
      seenUser = true
      current = null
      continue
    }
    if (message.role === 'reasoning' || !current) {
      current = { ts: message.timestamp, end: message.timestamp, kind: 'step', first: false, think: '', text: '', tools: [] }
      raw.push(current)
    }
    for (const block of message.blocks ?? []) {
      if (block.type === 'tool-call') current.tools.push(rawTool(block, root))
      else if (block.type === 'text' && message.role === 'reasoning') current.think += block.text ?? ''
      else if (block.type === 'text') current.text += block.text ?? ''
    }
    current.end = message.timestamp
  }
  return raw.map((step) => ({
    ts: step.ts,
    end: step.end,
    kind: step.kind,
    ...labelOf(step),
    think: firstSentence(step.think),
    text: clip(step.text.trim().replace(/\s+/g, ' '), 150),
    tools: step.tools.slice(0, MAX_TOOL_LINES).map((tool) => ({ name: tool.name, arg: clip(tool.full, ARG_LIMIT), failed: tool.failed })),
    toolCount: step.tools.length
  }))
}
