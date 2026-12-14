// How the panel follows a running Run. An `agent.status.changed` event is a hint that something
// changed: it triggers one read. It is not the change itself, so the read decides what is shown.
import { isDispatchSettled, POLL_GRACE_MS, type DispatchInfo, type Liveness, type RunSnapshot } from './model'

export type AgentState = 'working' | 'blocked' | 'waiting' | 'done'

/** The fields of an `agent.status.changed` payload the panel uses. The agent's title is left out. */
export type AgentEvent = {
  paneKey: string
  sessionId: string | null
  terminalId: string | null
  workspaceId: string | null
  state: AgentState
  receivedAt: number
}

/** The newest agent state seen for a dispatch, by dispatch id. */
export type AgentHints = Record<string, { state: AgentState; receivedAt: number }>

/** Events arrive in bursts: wait this long after one before reading. */
export const REFRESH_DEBOUNCE_MS = 400
/**
 * The shortest time between two event-triggered reads of a Run with running workers. It equals
 * the polling pace, so following events never costs more than polling would.
 */
export const REFRESH_GAP_LIVE_MS = 3_000
/**
 * The same while nothing runs. Any agent at work in Orca sends events, also outside a Run, and
 * each read then only looks for a new Run, so the pace is slow.
 */
export const REFRESH_GAP_IDLE_MS = 15_000
/** A read can come before Orca has recorded the change: look again after this long. */
export const FOLLOW_UP_MS = 2_000
export const FOLLOW_UP_MAX = 5
/** How often the steps of an expanded, running worker are read again. */
export const STEPS_EVERY_MS = 3_000

const STATES = new Set(['working', 'blocked', 'waiting', 'done'])

function textOrNull(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null
}

export function normalizeAgentEvent(raw: unknown): AgentEvent | null {
  if (!raw || typeof raw !== 'object') return null
  const fields = raw as Record<string, unknown>
  if (typeof fields.paneKey !== 'string' || typeof fields.state !== 'string' || !STATES.has(fields.state)) return null
  return {
    paneKey: fields.paneKey,
    sessionId: textOrNull(fields.sessionId),
    terminalId: textOrNull(fields.terminalId),
    workspaceId: textOrNull(fields.workspaceId),
    state: fields.state as AgentState,
    receivedAt: typeof fields.receivedAt === 'number' ? fields.receivedAt : Date.now()
  }
}

function sameAgent(dispatch: DispatchInfo, event: Pick<AgentEvent, 'paneKey' | 'sessionId'>): boolean {
  if (dispatch.paneKey && dispatch.paneKey === event.paneKey) return true
  if (!dispatch.sessionId) return false
  return dispatch.sessionId === event.sessionId || event.paneKey.includes(dispatch.sessionId)
}

/** The dispatch whose agent an event is about: a running one first, else the newest. */
export function matchDispatch(dispatches: DispatchInfo[], event: Pick<AgentEvent, 'paneKey' | 'sessionId'>): DispatchInfo | null {
  const same = dispatches.filter((dispatch) => sameAgent(dispatch, event))
  const newestFirst = [...same].sort((a, b) => (b.dispatchedAt ?? 0) - (a.dispatchedAt ?? 0))
  return newestFirst.find((dispatch) => !isDispatchSettled(dispatch)) ?? newestFirst[0] ?? null
}

/**
 * Shows an agent state that is newer than the snapshot, or fills in one the snapshot lacks.
 * `done` is left to the next read: it says the turn ended, not how the dispatch ended.
 */
export function withAgentHints(snapshot: RunSnapshot, hints: AgentHints): RunSnapshot {
  let changed = false
  const dispatches = snapshot.dispatches.map((dispatch) => {
    const hint = hints[dispatch.id]
    if (!hint || hint.state === 'done' || isDispatchSettled(dispatch) || dispatch.activity === hint.state) return dispatch
    if (hint.receivedAt <= snapshot.fetchedAt && dispatch.activity !== 'unknown') return dispatch
    changed = true
    return { ...dispatch, activity: hint.state }
  })
  return changed ? { ...snapshot, dispatches } : snapshot
}

/** A dispatch that was just created: its state changes again soon, with no event to say so. */
export function isTransitional(dispatch: Pick<DispatchInfo, 'status' | 'workerState'>): boolean {
  if (isDispatchSettled(dispatch)) return false
  return dispatch.status === 'pending' || dispatch.workerState === 'starting' || dispatch.workerState === 'start_unknown'
}

/** Milliseconds to wait before an event-triggered read: debounced, and never closer than `gap` to the last one. */
/**
 * A Run that looks finished is read again this often while agents are at work. Its coordinator
 * can add work to it at any time, and nothing else would show that.
 */
export const RUN_CHECK_MS = 60_000

export function runCheckDue(now: number, lastReadAt: number): boolean {
  return now - lastReadAt >= RUN_CHECK_MS
}

/** The dispatches of a Run and their states as one string: equal strings mean none was added or changed state. */
export function dispatchDigest(dispatches: Pick<DispatchInfo, 'id' | 'status' | 'workerState'>[]): string {
  return dispatches
    .map((dispatch) => `${dispatch.id}:${dispatch.status}:${dispatch.workerState}`)
    .sort()
    .join(',')
}

/**
 * The digest to send with a read, so that an unchanged Run costs one command and no more.
 * Null when a copy cannot be kept on that ground: a running dispatch has more than its state to
 * go stale, a Run without dispatches changes through its tasks, and a copy kept before dispatches
 * had a workspace lacks it, so it is read once in full.
 */
export function trustedDigest(snapshot: RunSnapshot | null): string | null {
  if (!snapshot || snapshot.dispatches.length === 0 || !snapshot.dispatches.every(isDispatchSettled)) return null
  if (!snapshot.dispatches.every((dispatch) => 'workspace' in dispatch)) return null
  return dispatchDigest(snapshot.dispatches)
}

/**
 * The gap to keep between event reads: short while a worker runs or the Run changed a moment ago.
 * A Run that only has open tasks left may be abandoned, so it gets the slow pace.
 */
export function refreshGap(liveness: Liveness | null, now: number): number {
  if (!liveness) return REFRESH_GAP_IDLE_MS
  const active = liveness.liveDispatches > 0 || now - liveness.lastEventAt < POLL_GRACE_MS
  return active ? REFRESH_GAP_LIVE_MS : REFRESH_GAP_IDLE_MS
}

export function refreshDelay(now: number, lastStartedAt: number, gap: number): number {
  return Math.max(REFRESH_DEBOUNCE_MS, lastStartedAt + gap - now)
}

/** What a read saw, as text: two equal signatures mean nothing the graph shows has changed. */
export function snapshotSignature(snapshot: RunSnapshot | null): string {
  if (!snapshot) return ''
  const tasks = snapshot.tasks.map((task) => `${task.id}:${task.status}`).join(',')
  const dispatches = snapshot.dispatches
    .map((dispatch) => `${dispatch.id}:${dispatch.status}:${dispatch.workerState}:${dispatch.activity}:${dispatch.needsAction ? 1 : 0}`)
    .join(',')
  return `${snapshot.run.id}|${tasks}|${dispatches}`
}
