// Cuts a worker transcript (`orca orchestration worker-read`) into steps and labels them.
// One step = one `reasoning` message plus the tool calls and text after it, up to the next
// `reasoning` message. A `user` message is a step of its own.

/** A subagent as Orca keeps it in a `subagent` block, or in the `agents` of a `subagent-group` block. */
export type SubagentEntry = {
  id: string
  label?: string
  /** `working`, `idle`, `completed`, `failed`, `stopped` or `unverifiable`. */
  state?: string
  startedAt?: number
  settledAt?: number
  agentType?: string
  /** Once it has settled, its result. */
  lastMessage?: string
  /** The run that `state` describes: for Claude, the id of the `Agent` call that started it. */
  run?: string
  background?: boolean
  /** The subagent that started it, when not the worker itself. */
  parentId?: string
}

export type TranscriptBlock = {
  type: string
  text?: string
  name?: string
  input?: unknown
  state?: string
  exitCode?: number
  callId?: string
  durationMs?: number
  /** A `tool-result` block: the output of the call with the same `callId`. */
  output?: string
  isError?: boolean
  /** A `subagent` block. */
  agent?: SubagentEntry
  /** A `subagent-group` block. */
  agents?: SubagentEntry[]
}

export type TranscriptMessage = {
  id?: string
  timestamp: number
  role: string
  blocks?: TranscriptBlock[]
  from?: { orchestration?: { message?: string; dispatchId?: string } } | null
  /** Set on the messages of a subagent, which Orca puts in its worker's transcript. */
  agentId?: string
}

/** `saved`: the call read the saved full output of the last command; `arg` is then empty. */
export type ToolLine = { name: string; arg: string; failed: boolean; saved?: true }

/**
 * What a step did, as a key and its parameters. The text is made where the step is drawn, so a
 * cached step follows the language of the panel.
 */
export type StepLabel =
  | { key: 'task' | 'message' | 'report' | 'ask' | 'reply' | 'think' | 'readSaved' }
  | { key: 'read'; file: string }
  | { key: 'readFiles'; count: number }
  | { key: 'commands'; first: string; count: number }
  /** A command, a tool argument, or tool names with their counts: shown as it is. */
  | { key: 'raw'; text: string }

/** How a subagent stands. `lost`: the worker has ended, and the subagent's result is not in the records that can be read. */
export type SubagentState = 'running' | 'done' | 'failed' | 'stopped' | 'lost'

/** A subagent that a step started: a Claude `Agent` (once `Task`) call, or a Codex `spawn_agent` call. */
export type Subagent = {
  /** The id of the tool call that started it. */
  id: string
  ts: number
  /** When its result came back to the worker; null while it runs, and when the result is not known. */
  end: number | null
  description: string
  type: string | null
  background: boolean
  state: SubagentState
  /** The start of the report that it returned. */
  report: string
}

export type Step = {
  ts: number
  end: number
  kind: 'task' | 'step'
  label: StepLabel
  /** The label is a shell command: draw it in the monospace font. */
  mono: boolean
  /** First sentence of the reasoning text. */
  think: string
  /** Start of the reply text, when the step wrote one. */
  text: string
  /** The first tool calls, at most MAX_TOOL_LINES. */
  tools: ToolLine[]
  toolCount: number
  /** The subagents that the step started. A step cached before subagents were read has none. */
  agents?: Subagent[]
}

export const MAX_TOOL_LINES = 6
const ARG_LIMIT = 92
const COMMAND_KEYS = ['command', 'cmd', 'CommandLine']
const PATH_KEYS = ['file_path', 'path', 'filePath', 'AbsolutePath']
const OTHER_KEYS = ['pattern', 'query', 'url', 'prompt', 'description']
const SAVED_OUTPUT = /(?:\/\.system_generated\/steps\/\d+\/output\.txt|\/agy-sessions\/.*\/output\.txt)$/

/** A command that first puts quoted text or a command's output into a variable, the way workers write a report. */
const BODY_FIRST = /(?:^|[;&|])\s*[A-Za-z_]\w*=(?:["']|\$\()/
/** How Orca ends a command it has cut short. */
const CUT_SHORT = /…\s*\(truncated\)$/

type ToolKind = 'exec' | 'read' | 'other'
type RawTool = { name: string; kind: ToolKind; full: string; failed: boolean; saved?: true }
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

/** `/bin/zsh -lc '<command>'`: the shell that Codex puts around each command. */
const SHELL_WRAPPER = /^(?:\S*\/)?(?:zsh|bash|sh)\s+-[a-z]*c\s+(['"])/

/** The command inside a shell wrapper. Orca may have cut the end off, closing quote included. */
function unwrapShell(command: string): string {
  const match = SHELL_WRAPPER.exec(command)
  if (!match) return command
  const quote = match[1]
  const rest = command.slice(match[0].length)
  const whole = rest.endsWith(quote)
  if (!whole && !CUT_SHORT.test(rest)) return command
  const inner = whole ? rest.slice(0, -1) : rest
  return quote === "'" ? inner.split(`'\\''`).join("'").split(`'"'"'`).join("'") : inner.replace(/\\(["$`\\])/g, '$1')
}

/**
 * `tools.exec_command({cmd:"<command>"})`: a Codex agent in a terminal hands its `exec` tool a
 * script, and the command is a string in it. The closing quote is missing when Orca cut the script.
 */
const SCRIPT_COMMAND = /\bexec_command\(\s*\{\s*["']?cmd["']?\s*:\s*("(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?|`(?:[^`\\]|\\.)*`?)/g
const ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r' }

function scriptCommands(script: string): string[] {
  return [...script.matchAll(SCRIPT_COMMAND)].map(([, literal]) => {
    const closed = literal.length > 1 && literal.endsWith(literal[0])
    return literal.slice(1, closed ? -1 : undefined).replace(/\\(.)/gs, (_, char: string) => ESCAPES[char] ?? char)
  })
}

function rawTool(block: TranscriptBlock, root: string | null): RawTool {
  const name = block.name ?? 'tool'
  const failed = block.state === 'failed'
  const input = block.input
  if (typeof input === 'string') {
    const commands = scriptCommands(input)
    if (commands.length) return { name, kind: 'exec', full: unwrapShell(clean(commands.join(' ; '), root)), failed }
    return { name, kind: 'other', full: clean(input, root), failed }
  }
  if (!input || typeof input !== 'object') return { name, kind: 'other', full: '', failed }
  const record = input as Record<string, unknown>
  const command = stringField(record, COMMAND_KEYS)
  if (command !== null) return { name, kind: 'exec', full: unwrapShell(clean(command, root)), failed }
  const path = stringField(record, PATH_KEYS)
  if (path !== null) {
    if (SAVED_OUTPUT.test(path)) return { name, kind: 'read', full: '', failed, saved: true }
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

function isReport(tools: RawTool[]): boolean {
  const commands = tools.filter((tool) => tool.kind === 'exec')
  if (commands.some((tool) => /orchestration\s+send\b/.test(tool.full) && /worker_done/.test(tool.full))) return true
  // Why: Orca cuts a long command short, and the `send` comes after the report body. A command
  // that is shown whole and has no `send` is not a report.
  const last = tools[tools.length - 1]
  return Boolean(last && last.kind === 'exec' && CUT_SHORT.test(last.full) && BODY_FIRST.test(last.full))
}

function labelOf(step: RawStep): { label: StepLabel; mono: boolean } {
  const plain = (label: StepLabel): { label: StepLabel; mono: boolean } => ({ label, mono: false })
  if (step.kind === 'task') return plain({ key: step.first ? 'task' : 'message' })
  const tools = step.tools
  if (isReport(tools)) return plain({ key: 'report' })
  if (tools.some((tool) => tool.kind === 'exec' && /orchestration\s+ask\b/.test(tool.full))) return plain({ key: 'ask' })
  if (tools.length === 0) return plain({ key: step.text ? 'reply' : 'think' })
  if (tools.length === 1) {
    const only = tools[0]
    if (only.saved) return plain({ key: 'readSaved' })
    if (only.kind === 'read') return plain({ key: 'read', file: baseName(only.full) })
    return { label: { key: 'raw', text: clip(only.full || only.name, 54) }, mono: only.kind === 'exec' }
  }
  if (tools.every((tool) => tool.kind === 'read')) return plain({ key: 'readFiles', count: tools.length })
  if (tools.every((tool) => tool.kind === 'exec')) return plain({ key: 'commands', first: tools[0].full.slice(0, 40), count: tools.length })
  const counts = new Map<string, number>()
  for (const tool of tools) counts.set(tool.name, (counts.get(tool.name) ?? 0) + 1)
  return plain({ key: 'raw', text: [...counts].map(([name, count]) => `${name} ×${count}`).join(' · ') })
}

/** Tool calls that start a subagent: Claude's `Agent` (once `Task`), Codex's `spawn_agent`. */
const SPAWN_CALLS = new Set(['Agent', 'Task', 'spawn_agent'])
/** Codex waits for its subagents with this call; its output is their answers. */
const WAIT_CALL = 'wait_agent'
const REPORT_LIMIT = 1200
/** What Claude answers at once when a subagent runs in the background. */
const ASYNC_LAUNCH = /^Async agent launched/i

/** Whether the output of this call is kept: it is what a subagent returned. */
export function isSubagentCall(name: string | undefined): boolean {
  return name !== undefined && (SPAWN_CALLS.has(name) || name === WAIT_CALL)
}

/** Claude frames the report a subagent hands back: a `[Subagent hand-back]` line, then the report indented by two spaces. */
function handBack(output: string): string {
  const lines = output.split('\n')
  let frame = -1
  lines.forEach((line, index) => {
    if (line.startsWith('[Subagent hand-back]')) frame = index
  })
  if (frame === -1) return output.trim()
  return lines
    .slice(frame + 1)
    .map((line) => line.replace(/^ {2}/, ''))
    .join('\n')
    .trim()
}

function field(input: unknown, key: string): unknown {
  return input && typeof input === 'object' ? (input as Record<string, unknown>)[key] : undefined
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

type Call = { block: TranscriptBlock; ts: number; next: number | null; result: TranscriptBlock | null }

const ENTRY_STATE: Record<string, SubagentState> = { working: 'running', idle: 'running', completed: 'done', failed: 'failed', stopped: 'stopped', unverifiable: 'lost' }

/** Orca keeps an `idle` child that still exists but does no work: a Codex child that answered stays so. */
function entryState(entry: SubagentEntry): SubagentState | undefined {
  if (entry.state === 'idle' && (entry.settledAt !== undefined || entry.lastMessage !== undefined)) return 'done'
  return entry.state ? ENTRY_STATE[entry.state] : undefined
}

/**
 * The subagents that the worker started, by the id of the call that started each. Orca keeps a
 * `subagent` block for each one and revises it in place: its state, when it settled, and its result.
 * Claude's block names the `Agent` call in `run`; Codex's block is the child that `spawn_agent` lists
 * in its `agents`. Without a block, the call itself tells what it can: a foreground call ends with
 * the report, and a Codex child that a `wait_agent` waited for alone ends with that wait. A worker
 * that has ended leaves a subagent with no known result as `lost`, not failed.
 */
export function readSubagents(messages: TranscriptMessage[], ended: boolean): Map<string, Subagent> {
  const own = messages.filter((message) => !message.agentId)
  const spawns: Call[] = []
  const waits: Call[] = []
  const results = new Map<string, TranscriptBlock>()
  const entries: SubagentEntry[] = []
  own.forEach((message, index) => {
    const next = own.slice(index + 1).find((later) => later.timestamp > message.timestamp)?.timestamp ?? null
    for (const block of message.blocks ?? []) {
      if (block.type === 'tool-result' && block.callId) results.set(block.callId, block)
      else if (block.type === 'subagent' && block.agent && !block.agent.parentId) entries.push(block.agent)
      else if (block.type === 'subagent-group') entries.push(...(block.agents ?? []))
      else if (block.type === 'tool-call' && block.callId && block.name && SPAWN_CALLS.has(block.name)) spawns.push({ block, ts: message.timestamp, next, result: null })
      else if (block.type === 'tool-call' && block.callId && block.name === WAIT_CALL) waits.push({ block, ts: message.timestamp, next, result: null })
    }
  })
  const withResult = (call: Call): Call => ({ ...call, result: results.get(call.block.callId!) ?? null })
  const endOf = (call: Call): number | null => (typeof call.block.durationMs === 'number' ? call.ts + call.block.durationMs : call.next)

  const found = new Map<string, Subagent>()
  for (const spawn of spawns.map(withResult)) {
    const { block, result } = spawn
    const input = block.input
    const children = Array.isArray(field(input, 'agents')) ? (field(input, 'agents') as unknown[]).map(String) : []
    const entry =
      entries.find((item) => item.run === block.callId) ?? (children.length ? entries.find((item) => children.includes(item.id)) : undefined)
    const output = result?.output ?? ''
    const launched = ASYNC_LAUNCH.test(output)
    const background = field(input, 'run_in_background') === true || entry?.background === true || launched
    const agent: Subagent = {
      id: block.callId!,
      ts: entry?.startedAt ?? spawn.ts,
      end: null,
      description: text(field(input, 'description')) || entry?.label || '',
      type: text(field(input, 'subagent_type')) || entry?.agentType || null,
      background,
      state: 'running',
      report: ''
    }
    const known = entry && entryState(entry)
    if (known) {
      agent.state = known
      agent.end = agent.state === 'running' || agent.state === 'lost' ? null : (entry.settledAt ?? endOf(spawn))
      agent.report = agent.state === 'running' ? '' : (entry.lastMessage ?? '')
      // Why: the call's own output holds the whole report of a foreground subagent; the block keeps only its start.
      if (agent.state === 'done' && result && !background && !launched && output) agent.report = handBack(output)
    } else if (block.state === 'failed' || result?.isError || /^Agent spawn failed/i.test(output)) {
      agent.state = 'failed'
      agent.end = endOf(spawn)
      agent.report = handBack(output)
    } else if (block.name !== 'spawn_agent' && !background && block.state !== 'running' && result) {
      agent.state = 'done'
      agent.end = endOf(spawn)
      agent.report = handBack(output)
    } else if (children.length === 1) {
      const wait = waits.map(withResult).find((call) => {
        const waited = field(call.block.input, 'agents')
        return Array.isArray(waited) && waited.length === 1 && String(waited[0]) === children[0] && call.block.state === 'completed' && call.result
      })
      if (wait) {
        agent.state = 'done'
        agent.end = endOf(wait)
        agent.report = (wait.result?.output ?? '').trim()
      }
    }
    if (ended && agent.state === 'running') agent.state = 'lost'
    agent.report = clip(agent.report, REPORT_LIMIT)
    found.set(agent.id, agent)
  }
  return found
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
  options: { root?: string | null; dispatchId?: string | null; ended?: boolean } = {}
): Step[] {
  const root = options.root ?? null
  const raw: RawStep[] = []
  /** The step of each call that started a subagent. */
  const spawnedIn = new Map<string, number>()
  let current: RawStep | null = null
  let seenUser = false
  const mine = messagesOfDispatch(messages, options.dispatchId ?? null)
  // Why: a subagent's own messages are its work, not the worker's; its row stands for them. Orca's
  // note that a subagent started is no step either.
  const own = mine.filter((message) => !message.agentId && !message.blocks?.some((block) => block.type === 'subagent' || block.type === 'subagent-group'))
  for (const message of own) {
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
      if (block.type === 'tool-call' && block.callId && block.name && SPAWN_CALLS.has(block.name)) spawnedIn.set(block.callId, raw.length - 1)
      if (block.type === 'tool-call') current.tools.push(rawTool(block, root))
      else if (block.type === 'text' && message.role === 'reasoning') current.think += block.text ?? ''
      else if (block.type === 'text') current.text += `${current.text ? '\n' : ''}${block.text ?? ''}`
    }
    current.end = message.timestamp
  }
  const agents = readSubagents(mine, options.ended === true)
  return raw.map((step, index) => ({
    ts: step.ts,
    end: step.end,
    kind: step.kind,
    ...labelOf(step),
    think: firstSentence(step.think),
    text: clip(step.text.trim().replace(/\s+/g, ' '), 150),
    tools: step.tools.slice(0, MAX_TOOL_LINES).map((tool) => ({
      name: tool.name,
      arg: clip(tool.full, ARG_LIMIT),
      failed: tool.failed,
      ...(tool.saved ? { saved: true as const } : {})
    })),
    toolCount: step.tools.length,
    agents: [...agents.values()].filter((agent) => spawnedIn.get(agent.id) === index)
  }))
}
