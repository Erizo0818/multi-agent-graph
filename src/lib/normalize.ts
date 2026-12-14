// Maps the raw records of `orca orchestration … --full --json` to the plugin's own model.
import type { DispatchInfo, RunInfo, TaskInfo } from './model'
import { workspaceRefOf } from './projects'
import type { TranscriptMessage } from './steps'
import { parseTime } from './time'

type Raw = Record<string, unknown>

/** An id that can go to the CLI as one argument. It cannot start with `-`, so it is never read as an option. */
export function isCliId(value: unknown): value is string {
  return typeof value === 'string' && /^\w[\w.:-]{0,127}$/.test(value)
}

function record(value: unknown): Raw {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Raw) : {}
}

function text(value: unknown): string | null {
  if (typeof value === 'string') return value || null
  if (value === null || value === undefined) return null
  const fields = record(value)
  const inner = fields.message ?? fields.reason ?? fields.code
  return typeof inner === 'string' ? inner : JSON.stringify(value)
}

/** Orca stores `deps`, `result` and `payload` as JSON text; a plain object passes through. */
export function parseJson(value: unknown): unknown {
  if (typeof value !== 'string') return value ?? null
  try {
    return JSON.parse(value)
  } catch {
    return null
  }
}

export function normalizeRun(raw: unknown): RunInfo {
  const run = record(raw)
  return {
    id: String(run.id ?? ''),
    objective: typeof run.objective === 'string' && run.objective ? run.objective : String(run.id ?? ''),
    createdAt: parseTime(run.created_at),
    updatedAt: parseTime(run.updated_at),
    legacy: Boolean(run.legacy)
  }
}

export function normalizeTask(raw: unknown): TaskInfo {
  const task = record(raw)
  const deps = parseJson(task.deps)
  return {
    id: String(task.id ?? ''),
    name: String(task.display_name ?? task.task_title ?? task.id ?? ''),
    status: String(task.status ?? 'pending'),
    deps: Array.isArray(deps) ? deps.map(String) : [],
    createdAt: parseTime(task.created_at),
    completedAt: parseTime(task.completed_at)
  }
}

/** The subject of the report that settled a task, or null. */
export function reportSubject(rawTask: unknown): string | null {
  const result = record(parseJson(record(rawTask).result))
  return typeof result.subject === 'string' && result.subject ? result.subject : null
}

/** What makes a `worker-list` row worth a `worker-show` call when it changes. */
export function listSignature(rawRow: unknown): string {
  const row = record(rawRow)
  return `${row.workerState ?? ''}|${row.dispatchStatus ?? ''}`
}

function dispatchRef(value: unknown): string | null {
  if (typeof value === 'string') return value || null
  const fields = record(value)
  const id = fields.dispatchId ?? fields.id
  return typeof id === 'string' ? id : null
}

const SESSION_IN_KEY = /^structured(?:-agent-session-|:)([0-9a-f-]{36})(?::|$)/

/** The Orca session id inside a chat worker's pane key or endpoint incarnation. */
function sessionOf(value: unknown): string | null {
  return typeof value === 'string' ? (SESSION_IN_KEY.exec(value)?.[1] ?? null) : null
}

/**
 * `rawRow` is a `worker-list` row; `rawShow` is the `worker-show` result for the same dispatch,
 * which adds the times. The row is newer, so its states win.
 */
export function normalizeDispatch(rawRow: unknown, rawShow: unknown, subject: string | null = null): DispatchInfo {
  const row = record(rawRow)
  const show = record(rawShow)
  const dispatch = record(show.dispatch)
  const worker = record(show.worker)
  const projection = record(row.projection ?? show.projection)
  const stage = record(projection.stage)
  const attention = record(projection.attention)
  const startOptions = record(worker.startOptions)
  const launch = record(startOptions.launch)
  // Why: `effective` is what the worker ran with; an older dispatch has only `requested`.
  const ran = record(launch.effective)
  const asked = record(launch.requested)
  const status = String(row.dispatchStatus ?? dispatch.status ?? stage.dispatch ?? 'pending')
  const workerState = String(row.workerState ?? worker.state ?? stage.worker ?? 'unsupervised')
  const settled = ['completed', 'failed', 'circuit_broken'].includes(status)
  const worktree = String(worker.worktreeId ?? startOptions.resolvedWorktreeId ?? '')
  const resource = record(row.resource ?? show.terminalResource)
  const paneKey = text(dispatch.assigneePaneKey)
  return {
    id: String(row.dispatchId ?? dispatch.id ?? ''),
    taskId: String(row.taskId ?? dispatch.taskId ?? ''),
    status,
    workerState,
    activity: String(stage.activity ?? 'unknown'),
    outcome: typeof projection.outcome === 'string' ? projection.outcome : null,
    needsAction: attention.requiresAction === true,
    dispatchedAt: parseTime(dispatch.dispatchedAt) ?? parseTime(dispatch.createdAt) ?? parseTime(worker.createdAt),
    completedAt: parseTime(dispatch.completedAt) ?? (settled ? parseTime(worker.updatedAt) : null),
    retryOf: dispatchRef(dispatch.retryOfDispatchId),
    followUpOf: dispatchRef(dispatch.followUpOf),
    agent: text(ran.agent) ?? text(startOptions.agent) ?? text(asked.agent),
    model: text(ran.model) ?? text(asked.model),
    effort: text(ran.effort) ?? text(asked.effort),
    paneKey,
    sessionId: sessionOf(paneKey) ?? sessionOf(resource.endpointIncarnation),
    root: worktree.includes('::') ? worktree.slice(worktree.indexOf('::') + 2) : null,
    workspace: workspaceRefOf(row) ?? (worktree ? { id: worktree, host: null } : null),
    progressNote: text(dispatch.progressNote),
    failure: text(dispatch.lastFailure) ?? text(dispatch.terminationReason) ?? text(worker.lastError),
    reportSubject: subject
  }
}

const TEXT_LIMIT = 4000

function clipText(value: unknown): unknown {
  return typeof value === 'string' && value.length > TEXT_LIMIT ? value.slice(0, TEXT_LIMIT) : value
}

/** Drops tool output and clips long text, so cached transcripts stay small. */
export function compactMessage(raw: unknown): TranscriptMessage {
  const message = record(raw)
  const blocks = Array.isArray(message.blocks) ? message.blocks.map(record) : []
  const from = record(record(message.from).orchestration)
  return {
    id: typeof message.id === 'string' ? message.id : undefined,
    timestamp: typeof message.timestamp === 'number' ? message.timestamp : (parseTime(message.timestamp) ?? 0),
    role: String(message.role ?? 'assistant'),
    blocks: blocks
      .filter((block) => block.type === 'text' || block.type === 'tool-call')
      .map((block) =>
        block.type === 'text'
          ? { type: 'text', text: String(clipText(block.text) ?? '') }
          : {
              type: 'tool-call',
              name: String(block.name ?? 'tool'),
              state: typeof block.state === 'string' ? block.state : undefined,
              input:
                block.input && typeof block.input === 'object'
                  ? Object.fromEntries(Object.entries(block.input as Raw).map(([key, value]) => [key, clipText(value)]))
                  : clipText(block.input)
            }
      ),
    from:
      typeof from.dispatchId === 'string' || typeof from.message === 'string'
        ? { orchestration: { message: from.message as string | undefined, dispatchId: from.dispatchId as string | undefined } }
        : null
  }
}

/** Adds newly read messages to the ones already known; a live read only returns the last 50. */
export function mergeMessages(known: TranscriptMessage[], fresh: TranscriptMessage[]): TranscriptMessage[] {
  const byId = new Map<string, TranscriptMessage>()
  const keyOf = (message: TranscriptMessage, index: number): string => message.id ?? `${message.timestamp}:${message.role}:${index}`
  known.forEach((message, index) => byId.set(keyOf(message, index), message))
  fresh.forEach((message, index) => byId.set(keyOf(message, index), message))
  return [...byId.values()].sort((a, b) => a.timestamp - b.timestamp)
}
