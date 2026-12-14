// Turns a Run snapshot into the lanes and rows of the graph.
// Lane 0 is the coordinator; every task that was dispatched gets one lane. Rows are ordered by
// time, never scaled by duration.
import { describeError } from './errors'
import {
  dispatchStatus,
  isDispatchSettled,
  isTaskLive,
  STATUS_TEXT,
  type DispatchInfo,
  type NodeStatus,
  type RunSnapshot,
  type StepsResult,
  type TaskInfo
} from './model'
import type { StepLabel } from './steps'
import { formatDuration } from './time'

export const COORDINATOR = 'coordinator'
export const COORDINATOR_COLOR = '#8a8a85'
export const LANE_COLORS = [
  '#7f77dd',
  '#1d9e75',
  '#d85a30',
  '#d4537e',
  '#b8a12e',
  '#4fa3d1',
  '#a0714f',
  '#b05cc8',
  '#7fae3a',
  '#6c8ebf'
]

export type Lane = {
  /** COORDINATOR, or the id of the lane's first task. */
  id: string
  name: string
  short: string
  /** One or two characters shown beside the lane's rows, for example "A". */
  tag: string
  color: string
  hidden: boolean
  status: NodeStatus
}

export type RowKind = 'start' | 'dispatch' | 'merge' | 'wait' | 'round' | 'step' | 'gap'

export type DetailLine = { name: string; arg: string; failed?: boolean }

export type GraphRow = {
  key: string
  ts: number
  lane: string
  kind: RowKind
  status: NodeStatus
  label: string
  mono?: boolean
  /** Short text at the right edge: a duration or a call count. */
  meta?: string
  /** Lanes that leave the coordinator (dispatch) or return to it (merge) on this row. */
  workers?: string[]
  dispatchId?: string
  /** A round row that is expanded to its steps. */
  expanded?: boolean
  /** The detail block under the row is shown. */
  open?: boolean
  detail?: { note?: string; lines?: DetailLine[]; more?: number }
}

export type ViewOptions = {
  /** Lane ids that are hidden. */
  hidden: string[]
  /** Dispatch ids expanded to steps. */
  expanded: string[]
  /** Row keys whose detail block is open. */
  open: string[]
  /** Expand every round to steps and open every detail block. */
  detail: boolean
}

export type Graph = {
  /** Every lane, hidden ones included, coordinator first. */
  lanes: Lane[]
  rows: GraphRow[]
  /** Lanes whose latest round is still unsettled. */
  runningLanes: string[]
  /** Dispatches that are expanded, so their steps are needed. */
  wantedSteps: string[]
  summary: { tasks: number; rounds: number; liveDispatches: number; liveTasks: number; startedAt: number | null; endedAt: number | null }
}

/** `error` is the message as the worker sent it; it is put into words when the row is built. */
export type StepsState = StepsResult | { error: string } | undefined

const MERGE_ORDER: Record<RowKind, number> = { start: -1, dispatch: 0, round: 1, gap: 1, step: 1, merge: 2, wait: 3 }

export function shortName(name: string): string {
  const head = name.split(/[：:]/)[0].trim() || name.trim()
  return head.length > 12 ? `${head.slice(0, 11)}…` : head
}

function indexTag(index: number): string {
  const letter = String.fromCharCode(65 + (index % 26))
  return index < 26 ? letter : `${letter}${Math.floor(index / 26)}`
}

/** "A" from "审查 A" or "A组" when every lane has such a letter and they differ; else A, B, C… by order. */
export function laneTags(shorts: string[]): string[] {
  const derived = shorts.map((short) => /(?<![A-Za-z0-9])([A-Z])(?![A-Za-z0-9])/.exec(short)?.[1] ?? null)
  const usable = derived.every((tag) => tag !== null) && new Set(derived).size === derived.length
  return usable ? (derived as string[]) : shorts.map((_, index) => indexTag(index))
}

function byTimeThenName(a: { at: number; name: string }, b: { at: number; name: string }): number {
  return a.at - b.at || a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true })
}

function laneOfDispatch(dispatch: DispatchInfo, byId: Map<string, DispatchInfo>): string {
  // Why: a follow-up to a finished worker is a new Task in Orca, but it is the same worker.
  let current = dispatch
  const seen = new Set<string>()
  while (current.followUpOf && byId.has(current.followUpOf) && !seen.has(current.id)) {
    seen.add(current.id)
    current = byId.get(current.followUpOf)!
  }
  return current.taskId
}

/** How a round starts. It is part of a row key, so it is never a translated word. */
type Verb = 'dispatch' | 'follow' | 'retry'
const VERB_TEXT: Record<Verb, string> = { dispatch: '派发', follow: '跟进', retry: '重试' }

const STEP_TEXT: Record<Exclude<StepLabel['key'], 'read' | 'readFiles' | 'commands' | 'raw'>, string> = {
  task: '收到任务说明',
  message: '收到消息',
  report: '发送 worker_done 报告',
  ask: '向协调者提问',
  reply: '写回复',
  think: '思考',
  readSaved: '读上一条命令的完整输出'
}

export function stepText(label: StepLabel): string {
  if (label.key === 'raw') return label.text
  if (label.key === 'read') return `读 ${label.file}`
  if (label.key === 'readFiles') return `读 ${label.count} 个文件`
  if (label.key === 'commands') return `${label.first}… 等 ${label.count} 条命令`
  return STEP_TEXT[label.key]
}

function joinTags(tags: string[]): string {
  return tags.join('、')
}

function endLabel(status: NodeStatus, tags: string): string {
  if (status === 'done') return `收到 ${tags} 的报告`
  if (status === 'cancelled') return `${tags} 已停止`
  return `${tags} 失败`
}

function roundMeta(dispatch: DispatchInfo, status: NodeStatus, now: number): string {
  const start = dispatch.dispatchedAt
  if (isDispatchSettled(dispatch)) {
    const took = start !== null && dispatch.completedAt !== null ? formatDuration(dispatch.completedAt - start) : ''
    return status === 'done' ? took : [STATUS_TEXT[status], took].filter(Boolean).join(' ')
  }
  const elapsed = start !== null ? formatDuration(now - start) : ''
  return [STATUS_TEXT[status], elapsed].filter(Boolean).join(' ')
}

export function buildGraph(
  snapshot: RunSnapshot,
  steps: Record<string, StepsState>,
  view: ViewOptions,
  now: number = snapshot.fetchedAt
): Graph {
  const tasks = new Map<string, TaskInfo>(snapshot.tasks.map((task) => [task.id, task]))
  const dispatchById = new Map<string, DispatchInfo>(snapshot.dispatches.map((dispatch) => [dispatch.id, dispatch]))
  const startOf = (dispatch: DispatchInfo): number => dispatch.dispatchedAt ?? snapshot.run.createdAt ?? 0
  const dispatches = [...snapshot.dispatches].sort((a, b) => startOf(a) - startOf(b) || a.id.localeCompare(b.id))

  // Lanes: one per root task, ordered by first dispatch, then by name.
  const laneRounds = new Map<string, DispatchInfo[]>()
  for (const dispatch of dispatches) {
    const lane = laneOfDispatch(dispatch, dispatchById)
    laneRounds.set(lane, [...(laneRounds.get(lane) ?? []), dispatch])
  }
  const ordered = [...laneRounds.keys()]
    .map((id) => ({ id, at: startOf(laneRounds.get(id)![0]), name: tasks.get(id)?.name ?? id }))
    .sort(byTimeThenName)
  const shorts = ordered.map((lane) => shortName(lane.name))
  const tags = laneTags(shorts)
  const hidden = new Set(view.hidden)
  const workerLanes: Lane[] = ordered.map((lane, index) => {
    const rounds = laneRounds.get(lane.id)!
    return {
      id: lane.id,
      name: lane.name,
      short: shorts[index],
      tag: tags[index],
      color: LANE_COLORS[index % LANE_COLORS.length],
      hidden: hidden.has(lane.id),
      status: dispatchStatus(rounds[rounds.length - 1])
    }
  })
  const laneById = new Map<string, Lane>(workerLanes.map((lane) => [lane.id, lane]))
  const laneIndex = new Map<string, number>(workerLanes.map((lane, index) => [lane.id, index + 1]))
  laneIndex.set(COORDINATOR, 0)
  const tagOf = (laneId: string): string => laneById.get(laneId)?.tag ?? '?'
  const tagOfTask = (taskId: string): string => {
    for (const [laneId, rounds] of laneRounds) if (rounds.some((round) => round.taskId === taskId)) return tagOf(laneId)
    return shortName(tasks.get(taskId)?.name ?? taskId)
  }

  const open = new Set(view.open)
  const expanded = new Set(view.expanded)
  const isOpen = (key: string): boolean => view.detail || open.has(key)
  const rows: (GraphRow & { seq: number })[] = []
  let seq = 0
  const push = (row: GraphRow): void => {
    rows.push({ ...row, seq: seq++ })
  }

  const liveDispatches = dispatches.filter((dispatch) => !isDispatchSettled(dispatch))
  const startedAt = snapshot.run.createdAt ?? (dispatches.length ? startOf(dispatches[0]) : null)
  push({
    key: 'start',
    ts: startedAt ?? 0,
    lane: COORDINATOR,
    kind: 'start',
    status: 'done',
    label: '创建 Run',
    open: isOpen('start'),
    detail: { note: `${snapshot.run.objective}（${snapshot.run.id}）` }
  })

  // Coordinator events: dispatches and returns in the same second share one row.
  type Group = { ts: number; kind: 'dispatch' | 'merge'; verb: Verb; status: NodeStatus; items: { lane: string; dispatch: DispatchInfo }[] }
  const groups = new Map<string, Group>()
  const wantedSteps: string[] = []
  const runningLanes: string[] = []
  const laneClock = new Map<string, number>()
  let endedAt: number | null = null

  for (const dispatch of dispatches) {
    const lane = laneOfDispatch(dispatch, dispatchById)
    const status = dispatchStatus(dispatch)
    const settled = isDispatchSettled(dispatch)
    // Why: rounds of one lane never overlap, so a retry in the same second still forks after the merge.
    const start = Math.max(startOf(dispatch), (laneClock.get(lane) ?? -1) + 1)
    const end = settled ? Math.max(dispatch.completedAt ?? start, start) : null
    laneClock.set(lane, end ?? start)
    if (end !== null) endedAt = Math.max(endedAt ?? 0, end)
    if (!settled && !runningLanes.includes(lane)) runningLanes.push(lane)
    if (hidden.has(lane)) continue

    const verb: Verb = dispatch.followUpOf ? 'follow' : dispatch.retryOf ? 'retry' : 'dispatch'
    const forkKey = `d:${Math.floor(start / 1000)}:${verb}`
    const fork = groups.get(forkKey) ?? { ts: start, kind: 'dispatch', verb, status: 'done', items: [] }
    fork.items.push({ lane, dispatch })
    groups.set(forkKey, fork)
    if (end !== null) {
      // Why: a settled round is done, cancelled or failed, and each of them has its own row.
      const mergeKey = `m:${Math.floor(end / 1000)}:${status}`
      const merge = groups.get(mergeKey) ?? { ts: end, kind: 'merge', verb, status, items: [] }
      // Why: the row must come after the last step of every worker it merges.
      merge.ts = Math.max(merge.ts, end)
      merge.items.push({ lane, dispatch })
      groups.set(mergeKey, merge)
    }

    const task = tasks.get(dispatch.taskId)
    const showSteps = view.detail || expanded.has(dispatch.id)
    const roundKey = `r:${dispatch.id}`
    const notes = [
      dispatch.agent ? `agent：${dispatch.agent}` : '',
      `状态：${STATUS_TEXT[status]}`,
      dispatch.progressNote ? `进度：${dispatch.progressNote}` : '',
      dispatch.failure && status !== 'done' ? `原因：${dispatch.failure}` : ''
    ].filter(Boolean)
    push({
      key: roundKey,
      ts: start,
      lane,
      kind: 'round',
      status,
      label: `${verb === 'dispatch' ? '' : `${VERB_TEXT[verb]}：`}${task?.name ?? dispatch.taskId}`,
      meta: roundMeta(dispatch, status, now),
      dispatchId: dispatch.id,
      expanded: showSteps,
      open: isOpen(roundKey),
      detail: { note: notes.join(' · ') }
    })
    if (!showSteps) continue

    wantedSteps.push(dispatch.id)
    const state = steps[dispatch.id]
    const gap = (label: string): void =>
      push({ key: `g:${dispatch.id}`, ts: start + 1, lane, kind: 'gap', status: 'idle', label, dispatchId: dispatch.id })
    if (!state) {
      gap('正在读取步骤…')
      continue
    }
    if ('error' in state) {
      gap(`读取步骤失败：${describeError(state.error)}`)
      continue
    }
    if (state.source === 'terminal') {
      gap('这个 worker 没有结构化记录，只能显示到轮')
      continue
    }
    if (state.truncated) gap('更早的步骤没有取到（只能读到最近 50 条记录）')
    // Why: a step after the report would cross the merge curve, so it is left out.
    const shown = state.steps.filter((step) => end === null || step.ts < end)
    shown.forEach((step, index) => {
      const key = `s:${dispatch.id}@${step.ts}`
      const last = index === shown.length - 1
      push({
        key,
        ts: Math.max(step.ts, start + 2),
        lane,
        kind: 'step',
        status: !settled && last ? status : 'done',
        label: stepText(step.label),
        mono: step.mono,
        // Why: a single call is the label itself; the count only helps when there are several.
        meta: step.toolCount > 1 ? `${step.toolCount} 次调用` : undefined,
        dispatchId: dispatch.id,
        open: isOpen(key),
        detail: {
          note: step.think || step.text || undefined,
          lines: step.tools.map((tool) => ({ name: tool.name, arg: tool.saved ? '（上一条命令的完整输出）' : tool.arg, failed: tool.failed })),
          more: Math.max(0, step.toolCount - step.tools.length)
        }
      })
    })
  }

  for (const [key, group] of groups) {
    const lanes = [...new Set(group.items.map((item) => item.lane))].sort((a, b) => laneIndex.get(a)! - laneIndex.get(b)!)
    const names = joinTags(lanes.map(tagOf))
    const items = [...group.items].sort((a, b) => laneIndex.get(a.lane)! - laneIndex.get(b.lane)!)
    const lines: DetailLine[] = items.map(({ lane, dispatch }) => {
      const task = tasks.get(dispatch.taskId)
      if (group.kind === 'merge') return { name: tagOf(lane), arg: dispatch.reportSubject ?? dispatch.failure ?? STATUS_TEXT[group.status] }
      const deps = task?.deps.length ? `（依赖 ${joinTags(task.deps.map(tagOfTask))}）` : ''
      return { name: tagOf(lane), arg: `${task?.name ?? dispatch.taskId}${deps}` }
    })
    push({
      key,
      ts: group.ts,
      lane: COORDINATOR,
      kind: group.kind,
      status: group.status,
      label: group.kind === 'dispatch' ? `${VERB_TEXT[group.verb]} ${names}` : endLabel(group.status, names),
      workers: lanes,
      open: isOpen(key),
      detail: { lines }
    })
  }

  const waiting = [...new Set(liveDispatches.map((dispatch) => laneOfDispatch(dispatch, dispatchById)))].filter(
    (lane) => !hidden.has(lane)
  )
  if (waiting.length) {
    waiting.sort((a, b) => laneIndex.get(a)! - laneIndex.get(b)!)
    push({
      key: 'wait',
      ts: Number.MAX_SAFE_INTEGER,
      lane: COORDINATOR,
      kind: 'wait',
      status: 'waiting',
      label: `等待 ${joinTags(waiting.map(tagOf))} 的报告`
    })
  }

  rows.sort(
    (a, b) =>
      a.ts - b.ts ||
      MERGE_ORDER[a.kind] - MERGE_ORDER[b.kind] ||
      laneIndex.get(a.lane)! - laneIndex.get(b.lane)! ||
      a.seq - b.seq
  )

  const coordinator: Lane = {
    id: COORDINATOR,
    name: '协调者',
    short: '协调者',
    tag: '',
    color: COORDINATOR_COLOR,
    hidden: false,
    status: liveDispatches.length ? 'waiting' : 'done'
  }
  return {
    lanes: [coordinator, ...workerLanes],
    rows: rows.map(({ seq: _seq, ...row }) => row),
    runningLanes,
    wantedSteps,
    summary: {
      tasks: snapshot.tasks.length,
      rounds: dispatches.length,
      liveDispatches: liveDispatches.length,
      liveTasks: snapshot.tasks.filter(isTaskLive).length,
      startedAt,
      endedAt: liveDispatches.length ? null : endedAt
    }
  }
}
