// The data the worker hands to the panel, and the status rules both sides share.
import type { WorkspaceRef } from './projects'
import type { Step } from './steps'

export type RunInfo = {
  id: string
  objective: string
  createdAt: number | null
  /** Changes when a coordinator binds to the Run, not on every event. */
  updatedAt: number | null
  legacy: boolean
}

export type TaskInfo = {
  id: string
  name: string
  /** pending | ready | dispatched | completed | failed | blocked */
  status: string
  deps: string[]
  createdAt: number | null
  completedAt: number | null
}

export type DispatchInfo = {
  id: string
  taskId: string
  /** pending | dispatched | completed | failed | circuit_broken */
  status: string
  /** starting | ready | start_unknown | failed | succeeded | stopping | stop_unknown | stopped | abandoned | unsupervised */
  workerState: string
  /** working | blocked | waiting | done | unknown */
  activity: string
  /** in_progress | succeeded | failed | outcome_unknown | finished_unverified | stopped */
  outcome: string | null
  needsAction: boolean
  dispatchedAt: number | null
  completedAt: number | null
  retryOf: string | null
  followUpOf: string | null
  /** The agent, model and reasoning effort the worker ran with, or the ones asked for. */
  agent: string | null
  model: string | null
  effort: string | null
  /** Orca's pane id of the worker's agent; an `agent.status.changed` event names the same id. */
  paneKey: string | null
  /** The Orca session id of a chat worker. */
  sessionId: string | null
  /** The worker's workspace folder; tool arguments are shown relative to it. */
  root: string | null
  /** The workspace the worker ran in, as `worker-list` records it. Missing in a snapshot cached by an older panel. */
  workspace?: WorkspaceRef | null
  progressNote: string | null
  failure: string | null
  reportSubject: string | null
}

export type RunSnapshot = {
  run: RunInfo
  tasks: TaskInfo[]
  dispatches: DispatchInfo[]
  fetchedAt: number
  /** When the worker last saw this Run's tasks or dispatches change. */
  changedAt: number
}

export type StepsResult = {
  dispatchId: string
  /** `terminal`: the worker has no structured transcript, so it has no steps. */
  source: 'transcript' | 'terminal'
  steps: Step[]
  /** The transcript window starts after the worker's first message. */
  truncated: boolean
  messageCount: number
  /** The dispatch is settled, so these steps will not change. */
  final: boolean
  fetchedAt: number
}

/** Steps kept before steps named their subagents lack the field, so they are read again once. */
export function stepsAreCurrent(result: StepsResult): boolean {
  return result.source !== 'transcript' || result.steps.every((step) => 'agents' in step)
}

export type NodeStatus = 'running' | 'done' | 'failed' | 'blocked' | 'waiting' | 'cancelled' | 'idle'

const LIVE_TASK = new Set(['pending', 'ready', 'dispatched', 'blocked'])
const SETTLED_DISPATCH = new Set(['completed', 'failed', 'circuit_broken'])
const SETTLED_WORKER = new Set(['succeeded', 'failed', 'stopped', 'abandoned'])

export function isTaskLive(task: TaskInfo): boolean {
  return LIVE_TASK.has(task.status)
}

export function isDispatchSettled(dispatch: Pick<DispatchInfo, 'status' | 'workerState'>): boolean {
  return SETTLED_DISPATCH.has(dispatch.status) || SETTLED_WORKER.has(dispatch.workerState)
}

function wasCancelled(dispatch: DispatchInfo): boolean {
  return (
    dispatch.workerState === 'stopped' ||
    dispatch.workerState === 'abandoned' ||
    dispatch.outcome === 'stopped' ||
    dispatch.failure === 'stopped' ||
    dispatch.failure === 'abandoned'
  )
}

export function dispatchStatus(dispatch: DispatchInfo): NodeStatus {
  if (isDispatchSettled(dispatch)) {
    if (wasCancelled(dispatch)) return 'cancelled'
    const failed =
      dispatch.status === 'failed' ||
      dispatch.status === 'circuit_broken' ||
      dispatch.workerState === 'failed' ||
      dispatch.outcome === 'failed'
    return failed ? 'failed' : 'done'
  }
  if (dispatch.activity === 'blocked') return 'blocked'
  // Why: Orca flags a worker it cannot verify yet, which is every worker in its first seconds.
  if (dispatch.needsAction && dispatch.workerState !== 'starting') return 'blocked'
  if (dispatch.activity === 'waiting') return 'waiting'
  if (dispatch.activity === 'done') return 'idle'
  return 'running'
}

/** How the panel should keep watching a Run. */
export type Liveness = {
  /** A dispatch is still unsettled: workers are running. */
  liveDispatches: number
  /** Tasks that are not settled yet (pending, ready, dispatched or blocked). */
  liveTasks: number
  /** The newest moment anything in the Run happened. */
  lastEventAt: number
}

export function runLiveness(snapshot: RunSnapshot): Liveness {
  let lastEventAt = Math.max(snapshot.run.createdAt ?? 0, snapshot.changedAt)
  for (const task of snapshot.tasks) lastEventAt = Math.max(lastEventAt, task.createdAt ?? 0, task.completedAt ?? 0)
  for (const dispatch of snapshot.dispatches) {
    lastEventAt = Math.max(lastEventAt, dispatch.dispatchedAt ?? 0, dispatch.completedAt ?? 0)
  }
  return {
    liveDispatches: snapshot.dispatches.filter((dispatch) => !isDispatchSettled(dispatch)).length,
    liveTasks: snapshot.tasks.filter(isTaskLive).length,
    lastEventAt
  }
}

// The polling pace below is the fallback for when agent events do not arrive (see ./live).
export const POLL_FAST_MS = 3_000
export const POLL_SLOW_MS = 30_000
/** After everything settles the coordinator may still add work: keep the fast pace this long. */
export const POLL_GRACE_MS = 2 * 60_000
/** A Run with nothing live and no event for this long is finished: stop polling it. */
export const POLL_STOP_MS = 15 * 60_000

/** Milliseconds until the next poll of a Run, or null when it needs no polling. */
export function pollDelay(liveness: Liveness, now: number): number | null {
  if (liveness.liveDispatches > 0) return POLL_FAST_MS
  const quiet = now - liveness.lastEventAt
  if (quiet < POLL_GRACE_MS) return POLL_FAST_MS
  if (liveness.liveTasks > 0 || quiet < POLL_STOP_MS) return POLL_SLOW_MS
  return null
}
