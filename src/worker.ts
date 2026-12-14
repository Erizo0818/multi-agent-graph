// The plugin's worker: runs read-only `orca orchestration` commands and answers the panel.
// It has no timer of its own. The panel drives every read, so nothing runs while no panel is open.
import type { OrcaWorkerApi } from 'orca/worker'
import { buildGraph, type StepsState } from './lib/rows'
import { formatClock, toIso } from './lib/time'
import { DEFAULT_VIEW, normalizeView, VIEW_KEY, type ViewState } from './lib/view'
import { cliBinary, cliStats, orcaVersion } from './orca-cli'
import { dispatchStatus } from './lib/model'
import { errorMessage } from './lib/errors'
import { TEXT, type Lang } from './lib/i18n'
import { isCliId } from './lib/normalize'
import { placeRuns, readProjects } from './project-store'
import type { PeekedRun } from './protocol'
import { listRuns, loadSnapshot, loadSnapshotIfChanged, loadSteps, peekSnapshot } from './run-store'

const SNAPSHOT_LOG_SIZE = 600
const LOG_SIZE = 800
const LOG_LINE_LIMIT = 600

function invalid(message: string): Error {
  return Object.assign(new Error(message), { code: 'invalid_params' })
}

function requireId(value: unknown, name: string): string {
  if (!isCliId(value)) throw invalid(errorMessage('bad_param', name))
  return value
}

export default function activate(orca: OrcaWorkerApi): void {
  const lastRequestAt: Record<string, number> = {}
  const snapshotRequests: number[] = []
  const seen = (name: string): void => {
    lastRequestAt[name] = Date.now()
    if (name !== 'run.snapshot') return
    snapshotRequests.push(Date.now())
    if (snapshotRequests.length > SNAPSHOT_LOG_SIZE) snapshotRequests.shift()
  }

  const logged: { at: number; text: string }[] = []
  const log = (text: string): void => {
    const line = text.length > LOG_LINE_LIMIT ? `${text.slice(0, LOG_LINE_LIMIT)}…` : text
    logged.push({ at: Date.now(), text: line })
    if (logged.length > LOG_SIZE) logged.shift()
    orca.log(line)
  }
  let version: string | null = null

  function peek(runId: unknown): PeekedRun | null {
    const snapshot = typeof runId === 'string' ? peekSnapshot(runId) : null
    if (!snapshot) return null
    const taskName = new Map(snapshot.tasks.map((task) => [task.id, task.name]))
    return {
      fetchedAt: snapshot.fetchedAt,
      changedAt: snapshot.changedAt,
      tasks: snapshot.tasks.map((task) => ({ name: task.name, status: task.status })),
      dispatches: snapshot.dispatches.map((dispatch) => ({
        id: dispatch.id,
        task: taskName.get(dispatch.taskId) ?? dispatch.taskId,
        status: dispatch.status,
        workerState: dispatch.workerState,
        activity: dispatch.activity,
        shown: dispatchStatus(dispatch)
      }))
    }
  }

  async function readView(): Promise<ViewState> {
    return normalizeView(await orca.storage.get(VIEW_KEY).catch(() => null))
  }

  orca.panels.handle('diag', async (input) => {
    // Why: read once, so that looking at the counters does not start a process each time.
    version ??= await orcaVersion().catch((error: Error) => `error: ${error.message}`)
    return {
      path: process.env.PATH ?? '',
      execPath: process.execPath,
      node: process.version,
      userDataPath: process.env.ORCA_USER_DATA_PATH ?? null,
      version,
      binary: cliBinary(),
      cli: cliStats(),
      lastRequestAt: { ...lastRequestAt },
      snapshotRequests: [...snapshotRequests],
      pid: process.pid,
      cpu: process.cpuUsage(),
      log: [...logged],
      peek: peek(input?.peek),
      now: Date.now()
    }
  })

  orca.panels.handle('log', async (input) => {
    const lines = Array.isArray(input?.lines) ? input.lines.filter((line): line is string => typeof line === 'string') : []
    for (const line of lines.slice(0, 50)) log(line)
    return { ok: true as const }
  })

  orca.panels.handle('runs.list', async () => {
    seen('runs.list')
    return { runs: await listRuns(), fetchedAt: Date.now() }
  })

  orca.panels.handle('run.snapshot', async (input) => {
    seen('run.snapshot')
    const mode = input?.mode === 'poll' || input?.mode === 'refresh' ? input.mode : 'load'
    const runId = requireId(input?.runId, 'runId')
    return typeof input?.known === 'string' ? loadSnapshotIfChanged(runId, mode, input.known) : loadSnapshot(runId, mode)
  })

  orca.panels.handle('dispatch.steps', async (input) => {
    seen('dispatch.steps')
    const root = typeof input?.root === 'string' ? input.root : null
    return loadSteps(requireId(input?.dispatchId, 'dispatchId'), root, input?.refresh === true)
  })

  orca.panels.handle('projects.read', async (input) => {
    seen('projects.read')
    return readProjects(orca, input?.refresh === true)
  })

  orca.panels.handle('runs.places', async (input) => {
    seen('runs.places')
    const runIds = Array.isArray(input?.runIds) ? [...new Set(input.runIds.filter(isCliId))].slice(0, 60) : []
    return placeRuns(orca, runIds)
  })

  orca.panels.handle('view.get', readView)

  orca.panels.handle('view.set', async (input) => {
    const view = normalizeView({ ...(await readView()), ...(input ?? {}), rev: Date.now() })
    await orca.storage.set(VIEW_KEY, view)
    return view
  })

  orca.panels.handle('run.rows', async (input) => {
    const runId = requireId(input?.runId, 'runId')
    // Why: looking at the rows must not count as a poll of a Run the panel is polling.
    const snapshot = peekSnapshot(runId) ?? (await loadSnapshot(runId, 'load'))
    const view = { ...DEFAULT_VIEW, hidden: input?.hidden ?? [], expanded: input?.expanded ?? [], detail: input?.detail === true }
    const lang: Lang = input?.lang === 'en' ? 'en' : 'zh'
    const text = TEXT[lang]
    const wanted = buildGraph(snapshot, {}, view).wantedSteps
    const steps: Record<string, StepsState> = {}
    for (const dispatchId of wanted) {
      const root = snapshot.dispatches.find((dispatch) => dispatch.id === dispatchId)?.root ?? null
      steps[dispatchId] = await loadSteps(dispatchId, root, false).catch((error: Error) => ({ error: error.message }))
    }
    const graph = buildGraph(snapshot, steps, view, snapshot.fetchedAt, lang)
    const tagOf = new Map(graph.lanes.map((lane) => [lane.id, lane.tag || text.coordinator]))
    return {
      lanes: graph.lanes.map((lane) => `${lane.tag || text.coordinator}${lane.hidden ? text.paren(text.hidden) : ''} ${lane.name} [${lane.status}]`),
      rows: graph.rows.map((row) => ({
        time: row.kind === 'wait' ? '' : formatClock(row.ts),
        utc: row.kind === 'wait' ? '' : toIso(row.ts),
        lane: tagOf.get(row.lane) ?? row.lane,
        kind: row.kind,
        status: row.status,
        label: row.label,
        meta: row.meta ?? ''
      }))
    }
  })
}
