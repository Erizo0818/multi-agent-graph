// Reads a Run through the `orca` CLI and keeps what cannot change any more.
// Cost rule: a steady poll runs ONE command. Everything else runs only when that command shows
// a change, and settled dispatches are read once.
import { dispatchDigest } from './lib/live'
import { isDispatchSettled, type RunInfo, type RunSnapshot, type StepsResult } from './lib/model'
import {
  compactMessage,
  listSignature,
  mergeMessages,
  normalizeDispatch,
  normalizeRun,
  normalizeTask,
  reportSubject,
  subagentCallIds
} from './lib/normalize'
import { isTruncated, messagesOfDispatch, splitSteps, type TranscriptMessage } from './lib/steps'
import { orchestration } from './orca-cli'

type Raw = Record<string, unknown>
type ListRow = Raw & { dispatchId: string; taskId: string }
type ListResult = { workers?: ListRow[]; page?: { hasMore?: boolean; nextCursor?: string | null } }
type RunState = {
  run: RunInfo
  rawTasks: Raw[]
  rows: ListRow[]
  /** `worker-show` results by dispatch id, with the row signature they were read at. */
  shows: Map<string, { signature: string; raw: Raw }>
  changedAt: number
  polls: number
  snapshot: RunSnapshot | null
}
type StepsEntry = { messages: TranscriptMessage[]; result: StepsResult }

export type SnapshotMode = 'load' | 'poll' | 'refresh'

/** Every this many polls the one command is `task-list`, which sees tasks that have no dispatch yet. */
const TASK_POLL_EVERY = 10
const SETTLED_WORKER = new Set(['succeeded', 'failed', 'stopped', 'abandoned'])

const runs = new Map<string, RunInfo>()
const states = new Map<string, RunState>()
const steps = new Map<string, StepsEntry>()
const loading = new Map<string, Promise<RunSnapshot>>()

export async function listRuns(): Promise<RunInfo[]> {
  const result = await orchestration<{ runs?: unknown[] }>('run-list', ['--full', '--limit', '50'])
  const list = (result.runs ?? []).map(normalizeRun).filter((run) => run.id)
  for (const run of list) runs.set(run.id, run)
  return list
}

async function runInfo(runId: string): Promise<RunInfo> {
  const known = runs.get(runId)
  if (known) return known
  const result = await orchestration<{ run?: unknown }>('run-show', ['--id', runId, '--full'])
  const run = normalizeRun(result.run)
  runs.set(runId, run)
  return run
}

async function readRows(runId: string): Promise<ListRow[]> {
  const rows: ListRow[] = []
  let cursor: string | null = null
  for (let page = 0; page < 5; page += 1) {
    const args = ['--run', runId, '--full', '--limit', '100']
    if (cursor) args.push('--cursor', cursor)
    const result: ListResult = await orchestration<ListResult>('worker-list', args)
    rows.push(...(result.workers ?? []))
    cursor = result.page?.hasMore ? (result.page.nextCursor ?? null) : null
    if (!cursor) break
  }
  return rows
}

async function readTasks(runId: string): Promise<Raw[]> {
  const result = await orchestration<{ tasks?: Raw[] }>('task-list', ['--run', runId, '--full'])
  return result.tasks ?? []
}

function taskSignature(rawTasks: Raw[]): string {
  return rawTasks.map((task) => `${task.id}:${task.status}`).join(',')
}

/** Reads `worker-show` for the dispatches that are new or whose state changed. Returns how many. */
async function refreshShows(state: RunState): Promise<number> {
  const stale = state.rows.filter((row) => state.shows.get(row.dispatchId)?.signature !== listSignature(row))
  await Promise.all(
    stale.map(async (row) => {
      const raw = await orchestration<Raw>('worker-show', ['--dispatch', row.dispatchId, '--full'])
      state.shows.set(row.dispatchId, { signature: listSignature(row), raw })
    })
  )
  return stale.length
}

function buildSnapshot(state: RunState): RunSnapshot {
  // Why: a task's `result` is its latest report, so it belongs to the task's newest settled dispatch.
  const subjects = new Map<string, string | null>(state.rawTasks.map((task) => [String(task.id), reportSubject(task)]))
  const claimed = new Set<string>()
  const dispatches = state.rows.map((row) => {
    const show = state.shows.get(row.dispatchId)?.raw
    const completed = row.dispatchStatus === 'completed' && !claimed.has(row.taskId)
    if (completed) claimed.add(row.taskId)
    return normalizeDispatch(row, show, completed ? (subjects.get(row.taskId) ?? null) : null)
  })
  return {
    run: state.run,
    tasks: state.rawTasks.map(normalizeTask),
    dispatches,
    fetchedAt: Date.now(),
    changedAt: state.changedAt
  }
}

async function readAll(runId: string, previous: RunState | undefined, knownRows?: ListRow[]): Promise<RunSnapshot> {
  const run = await runInfo(runId)
  const [rows, rawTasks] = await Promise.all([knownRows ?? readRows(runId), readTasks(runId)])
  const state: RunState = {
    run,
    rawTasks,
    rows,
    shows: previous?.shows ?? new Map(),
    changedAt: previous?.changedAt ?? 0,
    polls: previous?.polls ?? 0,
    snapshot: null
  }
  // Why: a manual refresh also re-reads the dispatches that are still running (progress notes).
  for (const row of rows) {
    const settled = isDispatchSettled({ status: String(row.dispatchStatus), workerState: String(row.workerState) })
    if (previous && !settled) state.shows.delete(row.dispatchId)
  }
  const changed = await refreshShows(state)
  if (previous && (changed > 0 || taskSignature(previous.rawTasks) !== taskSignature(rawTasks))) state.changedAt = Date.now()
  state.snapshot = buildSnapshot(state)
  states.set(runId, state)
  return state.snapshot
}

async function poll(state: RunState): Promise<RunSnapshot> {
  const runId = state.run.id
  state.polls += 1
  let changed = false
  if (state.polls % TASK_POLL_EVERY === 0) {
    const rawTasks = await readTasks(runId)
    changed = taskSignature(rawTasks) !== taskSignature(state.rawTasks)
    state.rawTasks = rawTasks
    if (changed) state.rows = await readRows(runId)
  } else {
    const rows = await readRows(runId)
    const before = new Map(state.rows.map((row) => [row.dispatchId, listSignature(row)]))
    changed = rows.length !== state.rows.length || rows.some((row) => before.get(row.dispatchId) !== listSignature(row))
    state.rows = rows
    if (changed) state.rawTasks = await readTasks(runId)
  }
  if (changed) {
    await refreshShows(state)
    state.changedAt = Date.now()
  }
  state.snapshot = buildSnapshot(state)
  return state.snapshot
}

/** The `worker-list` rows of a Run: the ones held for a Run this worker reads anyway, else one read. */
export async function runRows(runId: string): Promise<Raw[]> {
  return states.get(runId)?.rows ?? readRows(runId)
}

/** The snapshot the last read produced. Runs no command. */
export function peekSnapshot(runId: string): RunSnapshot | null {
  return states.get(runId)?.snapshot ?? null
}

/**
 * Reads a Run. A Run this worker already holds costs one command, more only when that command
 * shows a change. A finished Run is read too: its coordinator may have added work since.
 */
export function loadSnapshot(runId: string, mode: SnapshotMode): Promise<RunSnapshot> {
  const state = states.get(runId)
  const key = `${runId}:${state && mode !== 'refresh' ? 'poll' : 'all'}`
  const pending = loading.get(key)
  if (pending) return pending
  const work = (state && mode !== 'refresh' ? poll(state) : readAll(runId, state)).finally(() => loading.delete(key))
  loading.set(key, work)
  return work
}

/**
 * The same for a caller that keeps its own copy of a finished Run and sends its digest. When this
 * worker does not hold the Run, one command tells whether that copy is current: null says it is.
 */
export async function loadSnapshotIfChanged(runId: string, mode: SnapshotMode, known: string): Promise<RunSnapshot | null> {
  if (mode === 'refresh' || states.has(runId)) return loadSnapshot(runId, mode)
  const rows = await readRows(runId)
  if (dispatchDigest(rows.map((row) => normalizeDispatch(row, undefined))) === known) return null
  // Why: another call may have read the Run meanwhile; the rows just read are the newer ones.
  return readAll(runId, states.get(runId), rows)
}

type ReadResult = {
  source?: string
  status?: { worker?: string }
  transcript?: { messages?: unknown[] }
}

export async function loadSteps(dispatchId: string, root: string | null, refresh: boolean): Promise<StepsResult> {
  const cached = steps.get(dispatchId)
  if (cached?.result.final && !refresh) return cached.result
  const read = await orchestration<ReadResult>('worker-read', ['--dispatch', dispatchId, '--limit', '50', '--full'])
  const final = SETTLED_WORKER.has(read.status?.worker ?? '')
  if (read.source !== 'transcript') {
    const result: StepsResult = { dispatchId, source: 'terminal', steps: [], truncated: false, messageCount: 0, final, fetchedAt: Date.now() }
    steps.set(dispatchId, { messages: [], result })
    return result
  }
  const rawMessages = read.transcript?.messages ?? []
  // Why: a subagent's result may come back in a later read than the call that started it.
  const keep = subagentCallIds([...rawMessages, ...(refresh ? [] : (cached?.messages ?? []))])
  const fresh = rawMessages.map((message) => compactMessage(message, keep))
  // Why: a read returns only the newest 50 messages; keep the older ones seen while it ran.
  const messages = messagesOfDispatch(mergeMessages(refresh ? [] : (cached?.messages ?? []), fresh), dispatchId)
  const result: StepsResult = {
    dispatchId,
    source: 'transcript',
    steps: splitSteps(messages, { root, ended: final }),
    truncated: isTruncated(messages),
    messageCount: messages.length,
    final,
    fetchedAt: Date.now()
  }
  steps.set(dispatchId, { messages, result })
  return result
}
