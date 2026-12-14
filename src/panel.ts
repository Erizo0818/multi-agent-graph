// The panel: draws the graph and drives every read. Orca closes this page when the panel is
// hidden, so its event subscription and timers stop with it; the worker has no timer of its own.
//
// A running Run is followed through `agent.status.changed` events: each burst of events triggers
// one read. Only the steps of an expanded, running worker are read on a timer. When events cannot
// be had, or `view.live` says so, the panel polls instead.
import { agentIcon } from './lib/agent-icons'
import { atNewestEnd, drawnAs, drawOrder, newestScrollTop } from './lib/direction'
import { errorText, resolveLang, TEXT, type Lang } from './lib/i18n'
import { layoutRows, slotOffset, type RowLayout } from './lib/layout'
import {
  FOLLOW_UP_MAX,
  FOLLOW_UP_MS,
  isTransitional,
  matchDispatch,
  normalizeAgentEvent,
  refreshDelay,
  refreshGap,
  RUN_CHECK_MS,
  runCheckDue,
  snapshotSignature,
  STEPS_EVERY_MS,
  trustedDigest,
  withAgentHints,
  type AgentHints
} from './lib/live'
import { isDispatchSettled, POLL_GRACE_MS, pollDelay, runLiveness, type RunInfo, type RunSnapshot, type StepsResult } from './lib/model'
import { ALL_PROJECTS, CURRENT_PROJECT, dispatchesApart, hostKey, needsPlace, pickRun, runsInProject, shownProject, workspaceLabel, type RunPlace, type WorkspaceLabel } from './lib/projects'
import type { ProjectsAnswer } from './protocol'
import { buildGraph, COORDINATOR, rowTitle, type Graph, type GraphRow, type Lane, type StepsState } from './lib/rows'
import { formatClock, formatDayTime, formatDuration } from './lib/time'
import { normalizeView, showListed, toggled, VIEW_KEY, type Direction, type LiveMode, type ViewState } from './lib/view'

const SVG_NS = 'http://www.w3.org/2000/svg'
const MID = 13
const CURVE = 8
const RUNS_EVERY_MS = 30_000
/** Running times on screen are redrawn this often; it reads nothing. */
const UI_TICK_MS = 5_000
const BEAT_MS = 300
const BEATS = 5
/** While a Run has running work, an event also re-reads the Run list when it is older than this. */
const RUNS_STALE_MS = 60_000
const LOG_FLUSH_MS = 300
/** A menu is at least this wide, so that a narrow button still opens a readable one. */
const MENU_MIN_WIDTH = 260
/** The Workers menu also names each workspace, so it takes more room when the panel has it. */
const WORKERS_MENU_MIN_WIDTH = 340
/** A Run whose projects could not be read is asked for again after this long. */
const PLACE_RETRY_MS = 5 * 60_000
/** `workspace.changed` also comes when terminals open or close; a burst becomes one read. */
const WORKSPACE_SETTLE_MS = 300
const RETRY_BASE_MS = 3_000
const RETRY_MAX_MS = 30_000
/** Bump the version when a cached shape changes; older entries are dropped on load. */
const CACHE_PREFIX = 'mag:7:'
const OLD_CACHE_PREFIX = 'mag:'
const CACHE_LIMIT = 80

const byId = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T
const runPick = byId<HTMLButtonElement>('run-pick')
const projectPick = byId<HTMLButtonElement>('project-pick')
const workersPick = byId<HTMLButtonElement>('workers-pick')
const bar = runPick.parentElement as HTMLElement
const detailBox = byId<HTMLInputElement>('detail')
const turnButton = byId<HTMLButtonElement>('turn')
const refreshButton = byId<HTMLButtonElement>('refresh')
const menu = byId('menu')
const scroller = byId('scroll')
const graphRoot = byId('graph')
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
const footDot = byId('foot-dot')
const footText = byId('foot-text')
const footNote = byId('foot-note')
const footRight = byId('foot-right')

// ---- local cache: the page reloads every time the panel is shown again -------------------

function dropOldCache(): void {
  try {
    const old = Object.keys(localStorage).filter((key) => key.startsWith(OLD_CACHE_PREFIX) && !key.startsWith(CACHE_PREFIX))
    for (const key of old) localStorage.removeItem(key)
  } catch {
    // Nothing to clean up without a store.
  }
}

function cacheRead<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + key)
    return raw ? (JSON.parse(raw) as T) : null
  } catch {
    return null
  }
}

function cacheWrite(key: string, value: unknown, tracked = false): void {
  try {
    localStorage.setItem(CACHE_PREFIX + key, JSON.stringify(value))
    if (!tracked) return
    const recent = (cacheRead<string[]>('recent') ?? []).filter((other) => other !== key)
    recent.push(key)
    for (const old of recent.splice(0, Math.max(0, recent.length - CACHE_LIMIT))) localStorage.removeItem(CACHE_PREFIX + old)
    localStorage.setItem(`${CACHE_PREFIX}recent`, JSON.stringify(recent))
  } catch {
    // A full or unavailable store only costs a slower first paint.
  }
}

dropOldCache()

// ---- state -----------------------------------------------------------------------------

let view: ViewState = normalizeView(cacheRead('view'))
/** The language on screen. `syncLang` sets it before every draw: Orca's locale can come late. */
let lang: Lang = 'zh'
let text = TEXT[lang]
let langKey = ''
let runs: RunInfo[] = cacheRead<RunInfo[]>('runs') ?? []
/** What the worker last said about Orca's projects and the focused one; null until it answers. */
let projects: ProjectsAnswer | null = cacheRead<ProjectsAnswer>('projects')
/** The projects of each Run's workers, by Run id. A Run is read once, then when its dispatches change. */
let places: Record<string, RunPlace> = cacheRead<Record<string, RunPlace>>('places') ?? {}
/** When each Run's projects were last asked for and not answered. */
const placeFailedAt: Record<string, number> = {}
let workspaceTimer: ReturnType<typeof setTimeout> | undefined
let projectsReading: Promise<void> | null = null
let projectsAgain = false
let runsLoaded = false
let runsLoadedAt = 0
let snapshot: RunSnapshot | null = null
let steps: Record<string, StepsState> = {}
let graph: Graph | null = null
/** The last failure, as the worker sent it. */
let lastError: string | null = null
let fails = 0
let busy = 0
let nextDelay: number | null = null
let pollTimer: ReturnType<typeof setTimeout> | undefined
let runsTimer: ReturnType<typeof setInterval> | undefined
let saveTimer: ReturnType<typeof setTimeout> | undefined
/** Whether Orca delivers agent events to this panel (it needs the `agent:read` capability). */
let eventsOk = false
let hints: AgentHints = {}
let refreshTimer: ReturnType<typeof setTimeout> | undefined
let followTimer: ReturnType<typeof setTimeout> | undefined
let refreshing = false
/** Why a read is wanted, while one is waiting or running. */
let dirty: string | null = null
let lastRefreshStartedAt = 0
let lastRefreshAt: number | null = null
let followUps = 0
/** An event named a worker of this Run since the last read. */
let matchedSinceRefresh = false
/** When the selected Run was last read from Orca, not from a cache. */
let lastRunReadAt = 0
let checkTimer: ReturnType<typeof setTimeout> | undefined
let stepsTimer: ReturnType<typeof setTimeout> | undefined
let stepsBusy = false
let uiTimer: ReturnType<typeof setInterval> | undefined
let beatTimer: ReturnType<typeof setInterval> | undefined
let beat = 0
let footTimer: ReturnType<typeof setTimeout> | undefined
let logTimer: ReturnType<typeof setTimeout> | undefined
let logLines: string[] = []
let drawnKey = ''
let menuKey = ''
/** The rows on screen by key, from the top down. */
const rowNodes = new Map<string, HTMLElement>()
/** A row and how far its top is below the top of the scroll box. */
type Place = { key: string; top: number }
/**
 * The view stays at the newest end of the graph: the bottom when time runs down, the top when it
 * runs up. Only the user's own scrolling changes this, so new rows cannot end it.
 */
let following = true
/** The row the user clicked away from the newest end. It keeps its place until the user scrolls. */
let pinnedKey: string | null = null
/** A place, the Run it is in, and the direction the graph ran in when it was taken. */
type SavedPlace = Place & { runId: string; dir: Direction }
/** Where the view was when the panel was last hidden, until it is applied or the user scrolls. */
let savedPlace: SavedPlace | null = null
/** The position the script set last, to tell its own scrolling from the user's. */
let ownScrollTop = -1
const pendingSteps = new Set<string>()
let queue: Promise<void> = Promise.resolve()

/** Runs data work one piece at a time, so a new read never starts before the last one answered. */
function enqueue(work: () => Promise<void>): Promise<void> {
  queue = queue.then(() => guarded(work))
  return queue
}

/** Records a failure for the back-off, and plans what comes next either way. */
async function guarded(work: () => Promise<void>): Promise<void> {
  try {
    await work()
    fails = 0
    lastError = null
  } catch (error) {
    fails += 1
    lastError = error instanceof Error ? error.message : String(error)
    log(`error ${lastError}`)
  }
  schedule()
  watchSteps()
  watchClock()
  // Why: the first paint can come before Orca has told the page its language.
  if (wantedLang() !== lang) render()
  else renderGraph()
}

/** Sends a line to the worker, which writes it to `orca plugin logs`. Never waits for it. */
function log(text: string): void {
  logLines.push(text)
  if (logTimer !== undefined) return
  logTimer = setTimeout(() => {
    logTimer = undefined
    const lines = logLines
    logLines = []
    void orca.plugin.request('log', { lines }).catch(() => undefined)
  }, LOG_FLUSH_MS)
}

function wantedLang(): Lang {
  return resolveLang(view.lang, orca.locale)
}

/** Takes the language from the view and Orca's locale, and rewrites the fixed texts when it changed. */
function syncLang(): void {
  const key = `${wantedLang()} locale=${orca.locale} wanted=${view.lang}`
  if (key === langKey) return
  langKey = key
  lang = wantedLang()
  text = TEXT[lang]
  log(`lang ${key}`)
  document.documentElement.lang = text.htmlLang
  refreshButton.title = text.refresh
  refreshButton.setAttribute('aria-label', text.refresh)
  detailBox.parentElement!.title = text.detailTitle
  drawnKey = ''
  menuKey = ''
}

function liveMode(): LiveMode {
  return eventsOk && view.live === 'events' ? 'events' : 'poll'
}

/** Spins the refresh button while a read the user is waiting for runs. Background reads pass `quiet`. */
function tracked<T>(work: Promise<T>, quiet = false): Promise<T> {
  if (quiet) return work
  busy += 1
  refreshButton.classList.add('busy')
  return work.finally(() => {
    busy -= 1
    if (busy === 0) refreshButton.classList.remove('busy')
  })
}

/**
 * The project whose Runs are listed, or null for all of them. Without the workspace reads (no
 * `workspace:read`, or an older Orca) every Run is listed.
 */
function activeProject(): string | null {
  if (projects && !projects.ok) return null
  const known = projects ? new Set(projects.projects.map((entry) => entry.key)) : null
  return shownProject(view.project, projects?.focus ?? null, known)
}

function projectName(key: string): string {
  return (projects?.ok && projects.projects.find((entry) => entry.key === key)?.name) || text.projectUnknown
}

/** The name of the project whose Runs are shown, or "All projects". */
function projectShownName(): string {
  const project = activeProject()
  return project === null ? text.projectAll : projectName(project)
}

/** The Runs of the active project, newest first. */
function shownRuns(): RunInfo[] {
  return runsInProject(runs, places, activeProject())
}

/** The selected Run: the one the view names while the active project lists it, else its newest. */
function currentRunId(): string | null {
  if (view.runId && !runsLoaded) return view.runId
  return pickRun(view.runId, shownRuns())
}

/** Puts a Run's cached copy on screen at once, before it is read again. */
function showRun(runId: string | null): void {
  if ((snapshot?.run.id ?? null) === runId) return
  snapshot = runId ? cacheRead<RunSnapshot>(`snap:${runId}`) : null
  steps = {}
  hints = {}
  pendingSteps.clear()
  render()
}

/**
 * A change of project, focus or Run list can select another Run. Shows it from the cache at once
 * and reads it; otherwise redraws for the change.
 */
function followSelection(before: string | null): void {
  const now = currentRunId()
  if (now === before) {
    render()
    return
  }
  scrollToNewest()
  showRun(now)
  void enqueue(() => loadRun('load'))
}

function chooseProject(choice: string): void {
  const before = currentRunId()
  setView({ project: choice, menu: null })
  followSelection(before)
}

function setView(patch: Partial<ViewState>): void {
  view = normalizeView({ ...view, ...patch, rev: Date.now() })
  cacheWrite('view', { ...view, menu: null })
  // Why: the menu is not worth a storage write, and a reloaded panel should not reopen it. Closing
  // the menu must not drop a choice whose write is still waiting.
  if (!('menu' in patch) || Object.keys(patch).length > 1) {
    clearTimeout(saveTimer)
    saveTimer = setTimeout(() => void orca.storage.set(VIEW_KEY, { ...view, menu: null }).catch(() => undefined), 400)
  }
  render()
}

// ---- data ------------------------------------------------------------------------------

/** Reads the Run list. Returns true when that changed which Run is selected. */
async function loadRuns(quiet = false): Promise<boolean> {
  const before = currentRunId()
  const answer = await tracked(orca.plugin.request('runs.list'), quiet)
  runs = [...answer.runs].sort((a, b) => Number(a.legacy) - Number(b.legacy) || (b.createdAt ?? 0) - (a.createdAt ?? 0))
  runsLoaded = true
  runsLoadedAt = Date.now()
  cacheWrite('runs', runs)
  const listed = new Set(runs.map((run) => run.id))
  for (const runId of Object.keys(places)) if (!listed.has(runId)) delete places[runId]
  await loadPlaces(unplacedRuns(), quiet)
  renderToolbar()
  renderMenu()
  return currentRunId() !== before
}

/** Runs not placed in a project yet. A legacy Run has no workers to place. */
function unplacedRuns(): string[] {
  const now = Date.now()
  return runs.filter((run) => !run.legacy && needsPlace(places[run.id]) && now - (placeFailedAt[run.id] ?? 0) > PLACE_RETRY_MS).map((run) => run.id)
}

/** Asks which projects these Runs' workers ran in. Only once Orca allows the workspace reads. */
async function loadPlaces(runIds: string[], quiet: boolean): Promise<void> {
  if (!runIds.length || projects?.ok !== true) return
  try {
    const answer = await tracked(orca.plugin.request('runs.places', { runIds }), quiet)
    if (!answer.ok) return
    Object.assign(places, answer.places)
    for (const runId of runIds) {
      if (answer.places[runId]) delete placeFailedAt[runId]
      else placeFailedAt[runId] = Date.now()
    }
    cacheWrite('places', places)
    log(`read reason=places runs=${runIds.length} placed=${Object.keys(answer.places).length}`)
  } catch (error) {
    for (const runId of runIds) placeFailedAt[runId] = Date.now()
    log(`places failed: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/**
 * The selected Run is read anyway: when its dispatches change, the worker places it again from
 * the rows it holds, with no command. It may turn out to be in another project.
 */
async function placeRead(fresh: RunSnapshot): Promise<void> {
  const runId = fresh.run.id
  if (fresh.run.legacy || (!needsPlace(places[runId]) && places[runId]?.dispatches === fresh.dispatches.length)) return
  if (Date.now() - (placeFailedAt[runId] ?? 0) < 60_000) return
  await loadPlaces([runId], true)
  // Why: a new dispatch may be in another project, so the graph is drawn again either way.
  followSelection(runId)
}

/**
 * Reads Orca's projects and the focused one, and places the Runs not placed yet. With `follow`
 * it also shows the Run this selects; a caller that reads the Run next passes false.
 */
async function loadProjects(refresh: boolean, quiet = true, follow = true): Promise<void> {
  const before = currentRunId()
  const known = JSON.stringify(projects)
  let answer: ProjectsAnswer
  try {
    answer = await tracked(orca.plugin.request('projects.read', { refresh }), quiet)
  } catch (error) {
    log(`projects failed: ${error instanceof Error ? error.message : String(error)}`)
    return
  }
  projects = answer
  if (JSON.stringify(answer) !== known) {
    cacheWrite('projects', answer)
    log(answer.ok ? `projects focus=${answer.focus ?? '-'} focused=${answer.focused} count=${answer.projects.length}` : `projects unavailable: ${answer.reason}`)
  }
  await loadPlaces(unplacedRuns(), quiet)
  if (!follow) render()
  else if (JSON.stringify(answer) !== known || currentRunId() !== before) followSelection(before)
}

/** Reads the projects again soon; calls made while a read runs are folded into one more. */
function readProjectsSoon(): void {
  if (projectsReading) {
    projectsAgain = true
    return
  }
  projectsReading = loadProjects(false).finally(() => {
    projectsReading = null
    if (!projectsAgain) return
    projectsAgain = false
    readProjectsSoon()
  })
}

function onWorkspaceChanged(): void {
  clearTimeout(workspaceTimer)
  workspaceTimer = setTimeout(readProjectsSoon, WORKSPACE_SETTLE_MS)
}

/** Hears focus changes. Without `workspace:read` Orca refuses, and every Run is listed. */
async function subscribeWorkspace(): Promise<void> {
  try {
    await orca.host.call('events.subscribe', { event: 'workspace.changed' })
    orca.on('workspace.changed', onWorkspaceChanged)
  } catch (error) {
    log(`workspace events unavailable: ${error instanceof Error ? error.message : String(error)}`)
  }
}

async function loadRun(mode: 'load' | 'poll' | 'refresh'): Promise<void> {
  const runId = currentRunId()
  showRun(runId)
  if (!runId) return
  // Why: a finished Run is read as well, because its coordinator can add work to it and Orca
  // marks that nowhere else. With the digest an unchanged Run costs one command.
  const known = mode === 'refresh' ? null : trustedDigest(snapshot)
  const input = known === null ? { runId, mode } : { runId, mode, known }
  const fresh = await tracked(orca.plugin.request('run.snapshot', input), mode === 'poll')
  if (currentRunId() !== runId) return
  lastRunReadAt = Date.now()
  if (fresh === null) return
  snapshot = fresh
  cacheWrite(`snap:${runId}`, fresh, true)
  render()
  await placeRead(fresh)
}

async function fetchSteps(ids: string[], refresh = false, quiet = false): Promise<void> {
  if (!ids.length) return
  const runId = snapshot?.run.id
  await Promise.all(
    ids.map(async (dispatchId) => {
      const root = snapshot?.dispatches.find((dispatch) => dispatch.id === dispatchId)?.root ?? null
      let result: StepsState
      try {
        const answer = await tracked(orca.plugin.request('dispatch.steps', { dispatchId, root, refresh }), quiet)
        if (answer.final) cacheWrite(`steps:${dispatchId}`, answer, true)
        result = answer
      } catch (error) {
        result = { error: error instanceof Error ? error.message : String(error) }
      }
      pendingSteps.delete(dispatchId)
      if (snapshot?.run.id === runId) steps[dispatchId] = result
    })
  )
  render()
}

/** Expanded dispatches whose steps can still grow: the poll re-reads them, one command each. */
function unsettledStepIds(): string[] {
  return (graph?.wantedSteps ?? []).filter((dispatchId) => {
    const known = steps[dispatchId]
    return known !== undefined && !('error' in known) && !known.final
  })
}

/** Polling mode only: plans the next poll of the selected Run. */
function schedule(): void {
  clearTimeout(pollTimer)
  if (liveMode() !== 'poll') {
    nextDelay = null
    renderFoot()
    return
  }
  const base = snapshot ? pollDelay(runLiveness(snapshot), Date.now()) : null
  // Why: after a failure wait longer each time, also when there is nothing to poll yet.
  if (fails > 0) nextDelay = Math.min(RETRY_MAX_MS, (base ?? RETRY_BASE_MS) * 2 ** Math.min(fails, 5))
  else nextDelay = base
  if (nextDelay !== null) pollTimer = setTimeout(() => void enqueue(tick), nextDelay)
  renderFoot()
}

async function tick(): Promise<void> {
  if (!runsLoaded) await loadRuns()
  const before = snapshotSignature(snapshot)
  await loadRun('poll')
  lastRefreshAt = Date.now()
  log(`read reason=poll what=run run=${snapshot?.run.id ?? '-'} changed=${snapshotSignature(snapshot) !== before ? 'yes' : 'no'}`)
}

// ---- following a running Run through agent events ----------------------------------------

function hasRunningWork(): boolean {
  if (!snapshot) return false
  const liveness = runLiveness(snapshot)
  return liveness.liveDispatches > 0 || liveness.liveTasks > 0
}

/** Asks for one read soon. Calls made while one waits or runs are folded into the next. */
function requestRefresh(reason: string): void {
  dirty = reason
  armRefresh()
}

function armRefresh(): void {
  if (refreshing || refreshTimer !== undefined || dirty === null) return
  const gap = refreshGap(snapshot ? runLiveness(snapshot) : null, Date.now())
  refreshTimer = setTimeout(runRefresh, refreshDelay(Date.now(), lastRefreshStartedAt, gap))
}

function runRefresh(): void {
  refreshTimer = undefined
  const reason = dirty ?? 'event'
  dirty = null
  refreshing = true
  lastRefreshStartedAt = Date.now()
  void enqueue(() => eventRefresh(reason)).finally(() => {
    refreshing = false
    armRefresh()
  })
}

/**
 * One read after an event. A Run with running work costs one command. With nothing running the
 * event may mean a new Run, so the Run list is read. The selected Run is read too: each time
 * while it was active a short time ago, else once a minute, because its coordinator may add work.
 */
async function eventRefresh(reason: string): Promise<void> {
  const started = Date.now()
  const before = snapshotSignature(snapshot)
  const matched = matchedSinceRefresh
  matchedSinceRefresh = false
  let what = 'run'
  if (hasRunningWork()) {
    await loadRun('poll')
    if (Date.now() - runsLoadedAt > RUNS_STALE_MS) {
      what = 'run+runs'
      if (await loadRuns(true)) await loadRun('load')
    }
  } else if (await loadRuns(true)) {
    what = 'runs+new-run'
    await loadRun('load')
  } else if (snapshot && pollDelay(runLiveness(snapshot), Date.now()) !== null) {
    what = 'runs+run'
    await loadRun('poll')
  } else if (snapshot && runCheckDue(Date.now(), lastRunReadAt)) {
    what = 'runs+run-check'
    await loadRun('poll')
  } else {
    what = 'runs'
    if (snapshot) armRunCheck()
  }
  const changed = snapshotSignature(snapshot) !== before
  lastRefreshAt = Date.now()
  log(`read reason=${reason} what=${what} run=${snapshot?.run.id ?? '-'} changed=${changed ? 'yes' : 'no'} ms=${lastRefreshAt - started}`)
  planFollowUp(reason === 'event' && matched && !changed)
}

/**
 * The event that just came was too soon after the last check of the selected Run. Makes up for
 * it with one read when the check is due, so the last event of a burst is not lost.
 */
function armRunCheck(): void {
  if (checkTimer !== undefined) return
  checkTimer = setTimeout(
    () => {
      checkTimer = undefined
      if (liveMode() === 'events') requestRefresh('run-check')
    },
    Math.max(0, lastRunReadAt + RUN_CHECK_MS - Date.now()) + 50
  )
}

/**
 * An event can arrive before Orca has recorded the change it announces, and a dispatch that was
 * just created changes state again without an event. Both get a bounded number of extra reads.
 */
function planFollowUp(readTooEarly: boolean): void {
  clearTimeout(followTimer)
  const transitional = snapshot?.dispatches.some(isTransitional) ?? false
  if (!transitional && !readTooEarly) {
    followUps = 0
    return
  }
  if (liveMode() !== 'events' || followUps >= FOLLOW_UP_MAX) return
  followUps += 1
  followTimer = setTimeout(() => requestRefresh('follow-up'), FOLLOW_UP_MS)
}

function onAgentEvent(raw: unknown): void {
  const event = normalizeAgentEvent(raw)
  if (!event) return
  const dispatch = snapshot ? matchDispatch(snapshot.dispatches, event) : null
  // Why: events come from every agent in Orca. Without the debug switch only an event of this
  // Run's own workers is logged, and nothing that names a pane, session or workspace.
  if (view.debug) {
    const main = (raw as { mainAgent?: { state?: string; outcome?: string } }).mainAgent
    log(
      `event state=${event.state} pane=${event.paneKey} session=${event.sessionId ?? '-'} terminal=${event.terminalId ?? '-'}` +
        ` workspace=${event.workspaceId ?? '-'} main=${main?.state ?? '-'}/${main?.outcome ?? '-'} at=${event.receivedAt} match=${dispatch?.id ?? 'none'}`
    )
  } else if (dispatch) {
    log(`event state=${event.state} match=${dispatch.id}`)
  }
  if (dispatch && !isDispatchSettled(dispatch)) {
    hints[dispatch.id] = { state: event.state, receivedAt: event.receivedAt }
    matchedSinceRefresh = true
    render()
  }
  if (liveMode() === 'events') requestRefresh('event')
}

/** Starts hearing agent events. Without the `agent:read` capability the panel polls instead. */
async function subscribe(): Promise<void> {
  try {
    await orca.host.call('events.subscribe', { event: 'agent.status.changed' })
    orca.on('agent.status.changed', onAgentEvent)
    eventsOk = true
  } catch (error) {
    eventsOk = false
    log(`subscribe failed: ${error instanceof Error ? error.message : String(error)}`)
  }
  applyMode()
}

/** Starts the timers of the current mode and stops the other mode's. */
function applyMode(): void {
  const mode = liveMode()
  log(`mode ${mode} (events ${eventsOk ? 'available' : 'unavailable'}, wanted ${view.live})`)
  clearInterval(runsTimer)
  runsTimer = undefined
  if (mode === 'poll') {
    clearTimeout(refreshTimer)
    clearTimeout(followTimer)
    refreshTimer = undefined
    dirty = null
    runsTimer = setInterval(() => void enqueue(refreshRuns), RUNS_EVERY_MS)
  }
  schedule()
}

/** Reads the steps of expanded workers that still run, one command each, until none is left. */
function watchSteps(): void {
  if (stepsTimer !== undefined || stepsBusy || !unsettledStepIds().length) return
  stepsTimer = setTimeout(() => {
    stepsTimer = undefined
    const ids = unsettledStepIds()
    if (!ids.length) return
    stepsBusy = true
    log(`read reason=steps-timer what=steps count=${ids.length}`)
    void fetchSteps(ids, false, true).finally(() => {
      stepsBusy = false
      watchSteps()
    })
  }, STEPS_EVERY_MS)
}

/**
 * Moves the marks of running rows a few times a second. Reads nothing.
 * Why: a CSS animation redraws on every screen frame, which cost a quarter of a CPU core.
 */
function watchBeat(): void {
  const moving =
    !document.hidden &&
    !reducedMotion.matches &&
    graph !== null &&
    (graph.runningLanes.length > 0 || graph.rows.some((row) => row.status === 'running'))
  if (moving && beatTimer === undefined) {
    beatTimer = setInterval(() => {
      beat = (beat + 1) % BEATS
      graphRoot.style.setProperty('--beat', String(beat))
    }, BEAT_MS)
  }
  if (!moving && beatTimer !== undefined) {
    clearInterval(beatTimer)
    beatTimer = undefined
    graphRoot.style.removeProperty('--beat')
  }
}

/** Keeps the running times on screen moving while workers run. Reads nothing. */
function watchClock(): void {
  const running = snapshot ? runLiveness(snapshot).liveDispatches > 0 : false
  if (running && uiTimer === undefined) uiTimer = setInterval(render, UI_TICK_MS)
  if (!running && uiTimer !== undefined) {
    clearInterval(uiTimer)
    uiTimer = undefined
  }
}

async function refreshAll(): Promise<void> {
  log('read reason=manual what=projects+runs+run+steps')
  const before = currentRunId()
  // Why: a Run with work still open may have started workers in another project since. A settled
  // Run is not read again, and the selected Run is placed from its own read below. Taken before
  // the Run list is read, which places new Runs itself.
  const open = new Set(runs.filter((run) => !run.legacy && run.id !== before && places[run.id] && !places[run.id].settled).map((run) => run.id))
  await loadProjects(true, false, false)
  await loadRuns()
  await loadPlaces(runs.filter((run) => open.has(run.id)).map((run) => run.id), false)
  if (currentRunId() !== before) scrollToNewest()
  await loadRun('refresh')
  lastRefreshAt = Date.now()
  for (const dispatchId of Object.keys(steps)) if ('error' in (steps[dispatchId] ?? {})) delete steps[dispatchId]
  await fetchSteps(graph?.wantedSteps ?? [], true)
}

async function start(): Promise<void> {
  await loadProjects(false, false, false)
  await loadRuns()
  await loadRun('load')
  lastRefreshAt = Date.now()
  log(`read reason=open what=runs+run run=${snapshot?.run.id ?? '-'}`)
  planFollowUp(false)
}

/** Polling mode only: looks for a new Run, and once a minute at a Run whose polling has stopped. */
async function refreshRuns(): Promise<void> {
  if (await loadRuns()) await loadRun('load')
  else if (snapshot && pollDelay(runLiveness(snapshot), Date.now()) === null && runCheckDue(Date.now(), lastRunReadAt)) await loadRun('poll')
}

// ---- drawing ---------------------------------------------------------------------------

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

function svg(tag: string, attrs: Record<string, string | number>): SVGElement {
  const node = document.createElementNS(SVG_NS, tag)
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value))
  return node
}

/** The icon of an agent at 12px, or null for an agent without one. The agent's name is its tooltip. */
function drawAgentIcon(agent: string | null | undefined): Element | null {
  const icon = agentIcon(agent)
  if (!agent || !icon) return null
  if (icon.kind === 'image') {
    const image = el('img', 'ic')
    image.src = icon.src
    image.alt = ''
    image.title = agent
    return image
  }
  const glyph = svg('svg', { class: 'ic', viewBox: icon.viewBox, 'aria-hidden': 'true' })
  glyph.appendChild(svg('path', { d: icon.d, fill: icon.fill, 'fill-rule': icon.rule }))
  const title = svg('title', {})
  title.textContent = agent
  glyph.appendChild(title)
  return glyph
}

function laneGap(count: number): number {
  return count <= 6 ? 14 : count <= 10 ? 11 : 8
}

function drawCell(row: GraphRow, layout: RowLayout, lanes: Lane[], gap: number, width: number): HTMLElement {
  const cell = el('div', 'g')
  cell.style.width = `${width}px`
  const canvas = svg('svg', { width })
  const x = (column: number): number => 9 + column * gap
  const origin = x(0)
  const vertical = (at: number, from: number | string, to: number | string, color: string, active: boolean): void => {
    canvas.appendChild(svg('line', { x1: at, y1: from, x2: at, y2: to, stroke: color }))
    if (active) canvas.appendChild(svg('line', { x1: at, y1: from, x2: at, y2: to, class: 'flow' }))
  }
  // Why: far lanes first, so each curve keeps its own color where it turns.
  for (const segment of [...layout.segments].sort((a, b) => b.column - a.column)) {
    const at = x(segment.column)
    const color = lanes[segment.column]?.color ?? 'currentColor'
    const shape = drawnAs(segment.type, view.dir)
    if (shape === 'through') vertical(at, 0, '100%', color, segment.active)
    else if (shape === 'start') vertical(at, MID, '100%', color, segment.active)
    else if (shape === 'end') vertical(at, 0, MID, color, segment.active)
    else if (shape === 'fork') {
      canvas.appendChild(svg('path', { d: `M${origin} ${MID}H${at - CURVE}Q${at} ${MID} ${at} ${MID + CURVE}`, stroke: color }))
      vertical(at, MID + CURVE, '100%', color, segment.active)
    } else {
      vertical(at, 0, MID - CURVE, color, segment.active)
      canvas.appendChild(svg('path', { d: `M${at} ${MID - CURVE}Q${at} ${MID} ${at - CURVE} ${MID}H${origin}`, stroke: color }))
    }
  }
  for (const piece of layout.threads) {
    const from = x(piece.column)
    const at = from + slotOffset(piece.slot, piece.slots, gap)
    const color = lanes[piece.column]?.color ?? 'currentColor'
    const bend = Math.min(CURVE / 2, at - from)
    const thin = (y1: number, y2: number | string): void => {
      canvas.appendChild(svg('line', { x1: at, y1, x2: at, y2, stroke: color, class: 'th' }))
      if (piece.active) canvas.appendChild(svg('line', { x1: at, y1, x2: at, y2, class: 'flow th' }))
    }
    const shape = drawnAs(piece.type, view.dir)
    if (shape === 'through') thin(0, '100%')
    else if (shape === 'start') thin(MID, '100%')
    else if (shape === 'end') thin(0, MID)
    else if (shape === 'fork') {
      canvas.appendChild(svg('path', { d: `M${from} ${MID}H${at - bend}Q${at} ${MID} ${at} ${MID + bend}`, stroke: color, class: 'th' }))
      thin(MID + bend, '100%')
    } else {
      thin(0, MID - bend)
      canvas.appendChild(svg('path', { d: `M${at} ${MID - bend}Q${at} ${MID} ${at - bend} ${MID}H${from}`, stroke: color, class: 'th' }))
    }
  }
  // Why: an expanded row of subagents only heads their rows; a node of theirs on the worker's line would read as the worker's.
  if (row.kind === 'agents' && row.expanded) {
    cell.appendChild(canvas)
    return cell
  }
  const cx = x(layout.nodeColumn) + (layout.nodeSlot ? slotOffset(layout.nodeSlot.slot, layout.nodeSlot.slots, gap) : 0)
  if (row.status === 'running' || row.status === 'blocked') {
    canvas.appendChild(svg('circle', { cx, cy: MID, r: 4, class: `pulse s-${row.status}` }))
  }
  const small = row.kind === 'step' || row.kind === 'gap' || row.kind === 'agents' || row.kind === 'agent'
  const node = svg('circle', { cx, cy: MID, r: small ? 3.5 : 5, class: `node s-${row.status}` })
  const title = svg('title', {})
  title.textContent = text.status[row.status]
  node.appendChild(title)
  canvas.appendChild(node)
  cell.appendChild(canvas)
  return cell
}

function drawDetail(row: GraphRow): HTMLElement | null {
  const detail = row.detail
  if (!row.open || !detail) return null
  const lines = detail.lines ?? []
  if (!detail.note && !lines.length && !detail.more) return null
  const box = el('div', 'det')
  if (detail.note) box.appendChild(el('div', 'note', detail.note))
  for (const line of lines) {
    const item = el('div', `tl${line.failed ? ' failed' : ''}${row.kind === 'step' ? '' : ' plain'}`)
    item.appendChild(el('span', 'nm', line.name))
    item.appendChild(el('span', 'ar', line.arg))
    box.appendChild(item)
  }
  if (detail.more) box.appendChild(el('div', 'more', text.moreCalls(detail.more)))
  return box
}

function drawRow(row: GraphRow, layout: RowLayout, lanes: Lane[], gap: number, width: number): HTMLElement {
  const lane = lanes.find((item) => item.id === row.lane)
  const node = el('div', `row k-${row.kind}${row.lane === COORDINATOR ? ' o' : ''}`)
  node.dataset.key = row.key
  node.appendChild(drawCell(row, layout, lanes, gap, width))
  const body = el('div', 'body')
  const main = el('div', 'main')
  if (lane && lane.tag) {
    const tag = el('span', 'tag', lane.tag)
    tag.style.color = lane.color
    main.appendChild(tag)
  }
  const icon = row.kind === 'round' ? drawAgentIcon(row.agent) : null
  if (icon) main.appendChild(icon)
  if (row.kind === 'round' || row.kind === 'agents') main.appendChild(el('span', row.expanded ? 'fold open' : 'fold'))
  main.appendChild(el('span', `tx${row.mono ? ' mono' : ''}`, row.label))
  // Why: the short text is for a narrow row; the stylesheet shows one of the two.
  if (row.meta) main.appendChild(el('span', 'meta')).append(el('span', 'long'), el('span', 'brief'))
  const clock = clockOf(row)
  if (clock) main.appendChild(el('span', 'tm', clock))
  writeRunningTexts(main, row)
  body.appendChild(main)
  const detail = drawDetail(row)
  if (detail) body.appendChild(detail)
  node.appendChild(body)

  const hasDetail = Boolean(row.detail && (row.detail.note || row.detail.lines?.length))
  if (row.kind === 'round' && row.dispatchId) {
    node.dataset.expand = row.dispatchId
  } else if (row.kind === 'agents') {
    node.dataset.expand = row.key
  } else if (hasDetail && row.kind !== 'gap') {
    node.dataset.open = row.key
  }
  if (node.dataset.expand || node.dataset.open) {
    node.classList.add('click')
    node.tabIndex = 0
    node.setAttribute('role', 'button')
    node.setAttribute('aria-expanded', String(Boolean(row.kind === 'round' || row.kind === 'agents' ? row.expanded : row.open)))
  }
  return node
}

function clockOf(row: GraphRow): string {
  return row.kind === 'wait' || row.kind === 'gap' ? '' : formatClock(row.ts)
}

/** Writes the texts of a row that change while it runs: its duration and its title's tooltip. */
function writeRunningTexts(main: Element, row: GraphRow): void {
  const label = main.querySelector<HTMLElement>(':scope > .tx')
  const title = rowTitle(row, clockOf(row))
  if (label && label.title !== title) label.title = title
  const meta = main.querySelector<HTMLElement>(':scope > .meta')
  if (!meta || !row.meta) return
  const [long, brief] = [...meta.children]
  const short = row.metaShort ?? row.meta
  if (long.textContent !== row.meta) long.textContent = row.meta
  if (brief.textContent !== short) brief.textContent = short
  if (meta.title !== row.meta) meta.title = row.meta
}

function topInView(node: HTMLElement): number {
  return node.getBoundingClientRect().top - scroller.getBoundingClientRect().top
}

function setScroll(top: number): void {
  scroller.scrollTop = top
  ownScrollTop = scroller.scrollTop
}

function atNewest(): boolean {
  return atNewestEnd(view.dir, scroller.scrollTop, scroller.scrollHeight, scroller.clientHeight)
}

function toNewest(): void {
  setScroll(newestScrollTop(view.dir, scroller.scrollHeight, scroller.clientHeight))
}

/** The first row in view, or null while the view follows the newest row. */
function placeInView(): Place | null {
  if (following) return null
  for (const [key, node] of rowNodes) {
    const top = topInView(node)
    if (top + node.offsetHeight > 0) return { key, top }
  }
  return null
}

/**
 * Rows that must not move when the graph is drawn again, the most wanted first: the row the user
 * clicked, then the rows in view. Rows come and go above the ones a user is reading, as new rows
 * of a graph that runs up or as steps of an expanded round, and would make them jump. Empty while
 * the view follows the newest row.
 */
function placesToHold(): Place[] {
  if (following) return []
  const places: Place[] = []
  const pinned = pinnedKey ? rowNodes.get(pinnedKey) : undefined
  if (pinnedKey && pinned) places.push({ key: pinnedKey, top: topInView(pinned) })
  const height = scroller.clientHeight
  for (const [key, node] of rowNodes) {
    const top = topInView(node)
    if (top >= height) break
    if (top + node.offsetHeight > 0) places.push({ key, top })
  }
  return places
}

/** Scrolls so that the first of these rows that is still drawn is where it was. */
function restorePlace(places: Place[]): void {
  for (const place of places) {
    const node = rowNodes.get(place.key)
    if (!node) continue
    setScroll(scroller.scrollTop + topInView(node) - place.top)
    return
  }
}

function rememberPlace(): void {
  // Why: until the saved place is applied or dropped, the script's own scrolling must not replace it.
  if (savedPlace) return
  const runId = currentRunId()
  const place = placeInView()
  cacheWrite('scroll', runId && place ? { ...place, runId, dir: view.dir } : null)
}

/**
 * The place from before the panel was hidden is for the first draws only. Its row can come late,
 * with the steps of a running worker, and must not move the view under a user who has acted.
 */
function dropSavedPlace(): void {
  if (!savedPlace) return
  savedPlace = null
  rememberPlace()
}

/** Lets go of every held place. The next draw puts the view at the newest end. */
function scrollToNewest(): void {
  following = true
  pinnedKey = null
  savedPlace = null
  cacheWrite('scroll', null)
  toNewest()
}

function renderGraph(): void {
  const runId = currentRunId()
  graphRoot.dataset.dir = view.dir
  if (!graph) {
    rowNodes.clear()
    const project = activeProject()
    // Why: the active project has no Run while others do. One click lists them all.
    const offerAll = !runId && runsLoaded && runs.length > 0 && project !== null
    const message = offerAll
      ? text.projectEmpty(projectName(project))
      : !runId
        ? runsLoaded
          ? text.noRuns
          : text.loadingRuns
        : lastError
          ? text.readFailed(errorText(lang, lastError))
          : text.loadingRun
    // Why: drawn again only when it changes, so that a click on its button is never lost.
    const key = JSON.stringify(['empty', message, offerAll])
    if (key === drawnKey) return
    drawnKey = key
    const box = el('div', 'empty', message)
    if (offerAll) {
      const button = box.appendChild(el('button', 'link', text.showAllProjects))
      button.type = 'button'
      button.onclick = () => chooseProject(ALL_PROJECTS)
    }
    graphRoot.replaceChildren(box)
    return
  }
  const lanes = graph.lanes.filter((lane) => !lane.hidden)
  // Why: the running time in `meta` changes every few seconds. It is left out of the key and
  // written in place, so the rows keep keyboard focus and a click that is under way.
  const key = JSON.stringify([graph.rows.map((row) => (row.meta ? { ...row, meta: true, metaShort: undefined } : row)), lanes, graph.runningLanes, graph.threads, view.dir])
  if (key === drawnKey) {
    for (const row of graph.rows) {
      const main = row.meta ? rowNodes.get(row.key)?.querySelector(':scope > .body > .main') : null
      if (main) writeRunningTexts(main, row)
    }
    return
  }
  drawnKey = key
  const layouts = layoutRows(graph.rows, lanes, graph.runningLanes, graph.threads)
  const gap = laneGap(lanes.length)
  // Why: the thin lines of the last worker run right of its line, where no gap was kept for them.
  const lastLane = lanes[lanes.length - 1]?.id
  const width = 18 + (lanes.length - 1) * gap + (graph.threads.some((thread) => thread.lane === lastLane) ? gap : 0)
  // Why: the user's scrolling counts from the moment it happens, not from when its event arrives.
  if (ownScrollTop >= 0 && Math.abs(scroller.scrollTop - ownScrollTop) >= 1) following = atNewest()
  const held = placesToHold()
  rowNodes.clear()
  const drawn = drawOrder(graph.rows.map((row, index) => ({ row, layout: layouts[index] })), view.dir)
  const nodes: HTMLElement[] = drawn.map(({ row, layout }) => {
    const node = drawRow(row, layout, lanes, gap, width)
    rowNodes.set(row.key, node)
    return node
  })
  if (graph.lanes.length === 1) nodes.push(el('div', 'empty', text.noDispatch))
  graphRoot.replaceChildren(...nodes)
  // Why: a place taken while the graph ran the other way is a place in another picture.
  if (savedPlace && savedPlace.runId === runId && savedPlace.dir === view.dir && rowNodes.has(savedPlace.key)) {
    restorePlace([savedPlace])
    savedPlace = null
    following = atNewest()
  } else if (following) {
    toNewest()
  } else {
    restorePlace(held)
  }
}

/** Writes a menu button's text, and its tooltip and name, which also say which menu it is. */
function writePick(pick: HTMLButtonElement, value: string, title: string): void {
  const label = pick.querySelector<HTMLElement>('.v')!
  if (label.textContent !== value) label.textContent = value
  if (pick.title !== title) {
    pick.title = title
    pick.setAttribute('aria-label', title)
  }
}

function renderToolbar(): void {
  const runId = currentRunId()
  const run = runs.find((item) => item.id === runId) ?? snapshot?.run
  const runText = run ? run.objective : runsLoaded ? text.noRun : '…'
  writePick(runPick, runText, text.runTitle(run ? `${run.objective}${text.paren(run.id)}` : runText))
  runPick.setAttribute('aria-expanded', String(view.menu === 'run'))
  const project = activeProject()
  const projectText = project === null ? text.projectAll : projectName(project)
  writePick(projectPick, projectText, text.projectTitle(view.project === CURRENT_PROJECT ? `${text.projectCurrent}${text.paren(currentNote())}` : projectText))
  projectPick.classList.toggle('on', view.project !== CURRENT_PROJECT)
  projectPick.setAttribute('aria-expanded', String(view.menu === 'project'))
  const workers = graph?.lanes.filter((lane) => lane.id !== COORDINATOR) ?? []
  const shown = workers.filter((lane) => !lane.hidden)
  const workersText =
    shown.length === workers.length
      ? text.allShown
      : shown.length
        ? text.someShown(text.list(shown.map((lane) => lane.tag)), shown.length, workers.length)
        : text.noneShown(workers.length)
  writePick(workersPick, workersText, text.workersTitle(workersText))
  workersPick.classList.toggle('on', shown.length < workers.length)
  workersPick.setAttribute('aria-expanded', String(view.menu === 'workers'))
  detailBox.checked = view.detail
  const turnTitle = view.dir === 'down' ? text.timeDown : text.timeUp
  turnButton.dataset.dir = view.dir
  if (turnButton.title !== turnTitle) {
    turnButton.title = turnTitle
    turnButton.setAttribute('aria-label', turnTitle)
  }
}

function menuItem(options: {
  checked: boolean
  title: string
  /** A short word before the title, for example a worker's tag. */
  lead?: string
  /** Muted text after the title on the same line; it is cut before the title is. */
  aside?: string
  sub?: string
  color?: string
  status?: string
  off?: boolean
}): HTMLButtonElement {
  const item = el('button', `item${options.off ? ' off' : ''}`)
  item.type = 'button'
  item.appendChild(el('span', 'ck', options.checked ? '✓' : ''))
  if (options.color) {
    const swatch = el('i', 'sw-line')
    swatch.style.background = options.color
    item.appendChild(swatch)
  }
  const name = el('span', 'nm')
  const title = name.appendChild(el('b'))
  const words = options.lead ? `${options.lead} ${options.title}` : options.title
  if (options.aside) {
    title.className = 'ln'
    title.append(el('span', 'tx', words), el('span', 'as', options.aside))
  } else {
    title.append(words)
  }
  if (options.sub) name.appendChild(el('small', '', options.sub))
  item.appendChild(name)
  if (options.status) {
    const dot = el('i', 'dot')
    dot.style.background = `var(--${options.status})`
    item.appendChild(dot)
  }
  return item
}

const STATUS_VAR: Record<string, string> = {
  running: 'run',
  done: 'done',
  failed: 'fail',
  blocked: 'block',
  waiting: 'wait',
  cancelled: 'idle',
  idle: 'idle'
}

/** What "current project" means now: the focused workspace's project, or why every Run is listed. */
function currentNote(): string {
  if (!projects) return text.loading
  if (!projects.ok) return text.projectDenied
  if (!projects.focused) return text.projectNoFocus
  return projects.focus === null ? text.projectNoProject : projectName(projects.focus)
}

function menuPick(): HTMLButtonElement | null {
  return view.menu === 'run' ? runPick : view.menu === 'project' ? projectPick : view.menu === 'workers' ? workersPick : null
}

/**
 * The project menu: the current project, all projects, then each project with a Run. The
 * chosen project and the focused one are listed even without a Run.
 */
function projectItems(): HTMLElement[] {
  const placedIn = (key: string): number => runs.filter((run) => places[run.id]?.keys.includes(key)).length
  const current = menuItem({ checked: view.project === CURRENT_PROJECT, title: text.projectCurrent, sub: currentNote() })
  current.onclick = () => chooseProject(CURRENT_PROJECT)
  const unplaced = runs.filter((run) => places[run.id] && !places[run.id].empty && !places[run.id].keys.length).length
  const all = menuItem({
    checked: view.project === ALL_PROJECTS,
    title: text.projectAll,
    sub: [text.projectRuns(runs.length), unplaced ? text.projectUnplaced(unplaced) : ''].filter(Boolean).join(' · ')
  })
  all.onclick = () => chooseProject(ALL_PROJECTS)
  const items: HTMLElement[] = [current, all]
  const entries = projects?.ok ? projects.projects : []
  const wanted = (key: string): boolean => placedIn(key) > 0 || key === view.project || key === (projects?.ok ? projects.focus : null)
  const listed = entries.filter((entry) => wanted(entry.key))
  if (!listed.some((entry) => entry.key === view.project) && view.project !== CURRENT_PROJECT && view.project !== ALL_PROJECTS) {
    listed.push({ key: view.project, name: text.projectUnknown, host: null })
  }
  if (listed.length) items.push(el('div', 'sep'))
  for (const entry of listed) {
    const host = hostKey(entry.host) === 'local' ? '' : hostKey(entry.host)
    const item = menuItem({ checked: view.project === entry.key, title: entry.name, sub: [text.projectRuns(placedIn(entry.key)), host].filter(Boolean).join(' · ') })
    item.onclick = () => chooseProject(entry.key)
    items.push(item)
  }
  return items
}

/** Puts the menu under its button: at least `MENU_MIN_WIDTH` wide (Workers: wider), and never past the toolbar. */
function placeMenu(): void {
  const pick = menuPick()
  if (!pick) return
  const room = bar.clientWidth - 16
  const width = Math.min(room, Math.max(pick.offsetWidth, view.menu === 'workers' ? WORKERS_MENU_MIN_WIDTH : MENU_MIN_WIDTH))
  menu.style.top = `${pick.offsetTop + pick.offsetHeight + 4}px`
  menu.style.left = `${Math.max(8, Math.min(pick.offsetLeft, 8 + room - width))}px`
  menu.style.width = `${width}px`
}

/** The workspace of a worker, named from what is already read: its `worker-list` row and `workspace.list`. */
function laneWorkspace(lane: Lane): WorkspaceLabel | null {
  return workspaceLabel(lane.workspace ?? null, projects?.ok ? (projects.workspaces ?? []) : [])
}

function renderMenu(): void {
  menu.hidden = view.menu === null
  if (view.menu === null) return
  placeMenu()
  // Why: a render that changes nothing in the menu leaves its buttons alone, for the same reason.
  const key = JSON.stringify(
    view.menu === 'run'
      ? ['run', lang, currentRunId(), runsLoaded, shownRuns()]
      : view.menu === 'project'
        ? ['project', lang, view.project, projects, runs.map((run) => [run.id, places[run.id]])]
        : [
            'workers',
            lang,
            view.hidden,
            graph?.summary.apartWorkers,
            projectShownName(),
            graph?.lanes.map((lane) => [lane.id, lane.tag, lane.name, lane.color, lane.status, lane.hidden, laneWorkspace(lane)])
          ]
  )
  if (key === menuKey) return
  menuKey = key
  const items: HTMLElement[] = []
  if (view.menu === 'project') {
    items.push(...projectItems())
  } else if (view.menu === 'run') {
    const selected = currentRunId()
    const shown = shownRuns()
    const newest = shown.find((run) => !run.legacy)?.id
    for (const run of shown) {
      const when = run.createdAt !== null ? formatDayTime(run.createdAt) : ''
      const item = menuItem({
        checked: run.id === selected,
        title: run.objective,
        sub: [when, run.id, run.legacy ? text.legacy : ''].filter(Boolean).join(' · '),
        off: run.legacy
      })
      // Why: picking the newest Run keeps following newer ones; picking an older one pins it.
      item.onclick = () => {
        scrollToNewest()
        setView({ runId: run.id === newest ? null : run.id, menu: null })
        void enqueue(() => loadRun('load'))
      }
      items.push(item)
    }
    if (!shown.length) items.push(el('div', 'empty', !runsLoaded ? text.loading : runs.length ? text.noRunInProject : text.noRun))
  } else {
    const workers = graph?.lanes.filter((lane) => lane.id !== COORDINATOR) ?? []
    const others = showListed(view.hidden, workers.map((lane) => lane.id))
    const all = menuItem({ checked: workers.every((lane) => !lane.hidden), title: text.showAll })
    all.onclick = () => setView({ hidden: others })
    items.push(all, el('div', 'sep'))
    for (const lane of workers) {
      const where = laneWorkspace(lane)
      const item = menuItem({
        checked: !lane.hidden,
        lead: lane.tag,
        title: lane.name,
        aside: where?.name,
        color: lane.color,
        status: STATUS_VAR[lane.status],
        off: lane.hidden
      })
      const tip = where ? `\n${text.workspaceTip(where.path ?? where.name, where.host)}` : ''
      item.title = `${lane.name}${text.paren(text.status[lane.status])}${tip}`
      item.onclick = () => setView({ hidden: toggled(view.hidden, lane.id) })
      items.push(item)
    }
    if (!workers.length && !graph?.summary.apartWorkers) items.push(el('div', 'empty', text.noWorkers))
    const apartWorkers = graph?.summary.apartWorkers ?? 0
    if (apartWorkers) items.push(el('div', 'empty', text.workersApart(apartWorkers, projectShownName())))
  }
  menu.replaceChildren(...items)
}

function footRightText(live: boolean): string {
  if (liveMode() === 'events') return lastRefreshAt === null ? text.onEvents : `${text.onEvents} · ${formatClock(lastRefreshAt)}`
  if (nextDelay === null) return ''
  const seconds = Math.round(nextDelay / 1000)
  if (lastError !== null) return text.retryIn(seconds)
  return live ? text.refreshEvery(seconds) : text.watchEvery(seconds)
}

function renderFoot(): void {
  clearTimeout(footTimer)
  const summary = graph?.summary
  const parts: string[] = []
  let color = 'var(--idle)'
  if (summary) {
    const live = summary.liveDispatches
    if (live > 0) {
      color = 'var(--run)'
      parts.push(text.footRunning(live))
      if (summary.startedAt !== null) parts.push(text.footElapsed(formatDuration(Date.now() - summary.startedAt, lang)))
    } else if (summary.rounds === 0) {
      parts.push(text.footNotDispatched(summary.tasks))
    } else {
      // Why: Orca keeps no "ended" state for a Run. Right after a round its coordinator may add another.
      const sinceEnd = summary.endedAt === null ? null : Date.now() - summary.endedAt
      const open = summary.liveTasks > 0 || (sinceEnd !== null && sinceEnd < POLL_GRACE_MS)
      if (!open) color = 'var(--done)'
      parts.push(open ? text.footIdle(summary.tasks, summary.rounds) : text.footEnded(summary.tasks, summary.rounds))
      if (summary.startedAt !== null && summary.endedAt !== null) parts.push(text.footTook(formatDuration(summary.endedAt - summary.startedAt, lang)))
      if (summary.liveTasks > 0) parts.push(text.footTasksOpen(summary.liveTasks))
      if (summary.liveTasks === 0 && open && sinceEnd !== null) footTimer = setTimeout(renderFoot, POLL_GRACE_MS - sinceEnd + 100)
    }
  }
  // Why: the counts are the whole Run's. Rounds left out for a project get a line of their own
  // above, so that a narrow footer cannot cut it off.
  const apart = summary?.apartRounds && parts.length ? summary.apartRounds : 0
  if (apart) parts[0] = text.footWhole(parts[0])
  const noteWasHidden = footNote.hidden
  footNote.hidden = apart === 0
  footNote.textContent = apart ? text.footApart(apart) : ''
  // Why: the line changes the graph's height; the resize observer would follow only after this task.
  if (footNote.hidden !== noteWasHidden && following) toNewest()
  footDot.style.background = color
  footText.classList.toggle('err', lastError !== null)
  footText.textContent = lastError !== null ? text.readFailed(errorText(lang, lastError)) : parts.join(' · ')
  footText.title = footText.textContent
  footRight.textContent = footRightText((summary?.liveDispatches ?? 0) > 0)
}

/** The dispatches of the shown Run that are in another project than the one shown. */
function apartDispatches(shown: RunSnapshot): string[] {
  return dispatchesApart(places[shown.run.id], activeProject(), shown.dispatches.map((dispatch) => dispatch.id))
}

function render(): void {
  syncLang()
  const build = (): Graph | null =>
    snapshot ? buildGraph(withAgentHints(snapshot, hints), steps, { ...view, apart: apartDispatches(snapshot) }, Date.now(), lang) : null
  graph = build()
  if (graph) {
    let hydrated = false
    for (const dispatchId of graph.wantedSteps) {
      if (steps[dispatchId] !== undefined) continue
      const cached = cacheRead<StepsResult>(`steps:${dispatchId}`)
      if (!cached?.final) continue
      steps[dispatchId] = cached
      hydrated = true
    }
    if (hydrated) graph = build()
  }
  renderToolbar()
  renderMenu()
  renderGraph()
  renderFoot()
  const missing = (graph?.wantedSteps ?? []).filter((dispatchId) => steps[dispatchId] === undefined && !pendingSteps.has(dispatchId))
  if (missing.length) {
    for (const dispatchId of missing) pendingSteps.add(dispatchId)
    void enqueue(() => fetchSteps(missing))
  }
  watchSteps()
  watchBeat()
}

// ---- input -----------------------------------------------------------------------------

function activate(target: EventTarget | null): void {
  const row = (target as HTMLElement | null)?.closest<HTMLElement>('.row.click')
  if (!row) return
  // Why: away from the newest end the clicked row keeps its place, and its steps grow from it:
  // downward, or upward in a graph that runs up. At the newest end the view stays there.
  pinnedKey = following ? null : (row.dataset.key ?? null)
  if (row.dataset.expand) {
    const dispatchId = row.dataset.expand
    if ('error' in (steps[dispatchId] ?? {})) delete steps[dispatchId]
    setView({ expanded: toggled(view.expanded, dispatchId) })
  } else if (row.dataset.open) {
    setView({ open: toggled(view.open, row.dataset.open) })
  }
}

document.addEventListener('visibilitychange', watchBeat)
reducedMotion.addEventListener('change', watchBeat)
graphRoot.addEventListener('click', (event) => activate(event.target))
graphRoot.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' && event.key !== ' ') return
  event.preventDefault()
  activate(event.target)
})
runPick.onclick = () => setView({ menu: view.menu === 'run' ? null : 'run' })
projectPick.onclick = () => setView({ menu: view.menu === 'project' ? null : 'project' })
workersPick.onclick = () => setView({ menu: view.menu === 'workers' ? null : 'workers' })
detailBox.onchange = () => setView({ detail: detailBox.checked })
refreshButton.onclick = () => void enqueue(refreshAll)
turnButton.onclick = () => {
  scrollToNewest()
  setView({ dir: view.dir === 'down' ? 'up' : 'down' })
}
document.addEventListener('pointerdown', (event) => {
  dropSavedPlace()
  const target = event.target as HTMLElement
  if (view.menu !== null && !target.closest('#menu, .pick')) setView({ menu: null })
})
document.addEventListener('keydown', (event) => {
  dropSavedPlace()
  if (event.key === 'Escape' && view.menu !== null) setView({ menu: null })
})

let scrollTimer: ReturnType<typeof setTimeout> | undefined
scroller.addEventListener('scroll', () => {
  clearTimeout(scrollTimer)
  scrollTimer = setTimeout(rememberPlace, 300)
  // Why: only the user's own scrolling lets go of the row that was held.
  if (Math.abs(scroller.scrollTop - ownScrollTop) < 1) return
  ownScrollTop = -1
  pinnedKey = null
  savedPlace = null
  following = atNewest()
})
// Why: the bottom is not a fixed place. When the panel gets shorter, the newest rows of a graph
// that runs down would slip out of view.
new ResizeObserver(() => {
  if (following) toNewest()
}).observe(scroller)
new ResizeObserver(placeMenu).observe(bar)

/** Takes over a view that was written elsewhere (the worker's `view.set`), when it is newer. */
async function adoptStoredView(): Promise<void> {
  const stored = normalizeView(await orca.storage.get(VIEW_KEY).catch(() => null))
  if (stored.rev <= view.rev) return
  const before = currentRunId()
  const modeChanged = stored.live !== view.live
  const turned = stored.dir !== view.dir
  view = stored
  cacheWrite('view', { ...view, menu: null })
  if (modeChanged) applyMode()
  if (turned) scrollToNewest()
  // Why: a new Run or project in the view can select another Run.
  followSelection(before)
}

orca.storage.onDidChange(({ key }) => {
  if (key === VIEW_KEY) void adoptStoredView()
})

// First paint from the cache, then the stored view and fresh data.
const firstRun = currentRunId()
snapshot = firstRun ? cacheRead<RunSnapshot>(`snap:${firstRun}`) : null
savedPlace = cacheRead<SavedPlace>('scroll')
render()
void adoptStoredView()
void enqueue(start)
void subscribe()
void subscribeWorkspace()
