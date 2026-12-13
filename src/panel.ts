// The panel: draws the graph and drives every read. Orca closes this page when the panel is
// hidden, so its timers stop with it; the worker has no timer of its own.
import { layoutRows, type RowLayout } from './lib/layout'
import { isDispatchSettled, pollDelay, runLiveness, STATUS_TEXT, type RunInfo, type RunSnapshot, type StepsResult } from './lib/model'
import { buildGraph, COORDINATOR, type Graph, type GraphRow, type Lane, type StepsState } from './lib/rows'
import { formatClock, formatDayTime, formatDuration } from './lib/time'
import { normalizeView, toggled, VIEW_KEY, type ViewState } from './lib/view'

const SVG_NS = 'http://www.w3.org/2000/svg'
const MID = 13
const CURVE = 8
const RUNS_EVERY_MS = 30_000
const RETRY_BASE_MS = 3_000
const RETRY_MAX_MS = 30_000
const CACHE_PREFIX = 'mag:'
const CACHE_LIMIT = 80

const byId = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T
const runPick = byId<HTMLButtonElement>('run-pick')
const workersPick = byId<HTMLButtonElement>('workers-pick')
const detailBox = byId<HTMLInputElement>('detail')
const refreshButton = byId<HTMLButtonElement>('refresh')
const menu = byId('menu')
const scroller = byId('scroll')
const graphRoot = byId('graph')
const footDot = byId('foot-dot')
const footText = byId('foot-text')
const footRight = byId('foot-right')

// ---- local cache: the page reloads every time the panel is shown again -------------------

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

// ---- state -----------------------------------------------------------------------------

let view: ViewState = normalizeView(cacheRead('view'))
let runs: RunInfo[] = cacheRead<RunInfo[]>('runs') ?? []
let runsLoaded = false
let snapshot: RunSnapshot | null = null
let steps: Record<string, StepsState> = {}
let graph: Graph | null = null
let errorText: string | null = null
let fails = 0
let busy = 0
let nextDelay: number | null = null
let pollTimer: ReturnType<typeof setTimeout> | undefined
let saveTimer: ReturnType<typeof setTimeout> | undefined
let drawnKey = ''
const pendingSteps = new Set<string>()
let queue: Promise<void> = Promise.resolve()

/** Runs data work one piece at a time, so a new read never starts before the last one answered. */
function enqueue(work: () => Promise<void>): Promise<void> {
  queue = queue.then(() => guarded(work))
  return queue
}

/** Records a failure for the back-off, and plans the next poll either way. */
async function guarded(work: () => Promise<void>): Promise<void> {
  try {
    await work()
    fails = 0
    errorText = null
  } catch (error) {
    fails += 1
    errorText = error instanceof Error ? error.message : String(error)
  }
  schedule()
  renderGraph()
}

function tracked<T>(work: Promise<T>): Promise<T> {
  busy += 1
  refreshButton.classList.add('busy')
  return work.finally(() => {
    busy -= 1
    if (busy === 0) refreshButton.classList.remove('busy')
  })
}

function currentRunId(): string | null {
  if (view.runId && (!runsLoaded || runs.some((run) => run.id === view.runId))) return view.runId
  return (runs.find((run) => !run.legacy) ?? runs[0])?.id ?? null
}

function setView(patch: Partial<ViewState>): void {
  view = normalizeView({ ...view, ...patch, rev: Date.now() })
  cacheWrite('view', { ...view, menu: null })
  clearTimeout(saveTimer)
  // Why: the menu is not worth a storage write, and a reloaded panel should not reopen it.
  if (!('menu' in patch) || Object.keys(patch).length > 1) {
    saveTimer = setTimeout(() => void orca.storage.set(VIEW_KEY, { ...view, menu: null }).catch(() => undefined), 400)
  }
  render()
}

// ---- data ------------------------------------------------------------------------------

/** Reads the Run list. Returns true when that changed which Run is selected. */
async function loadRuns(): Promise<boolean> {
  const before = currentRunId()
  const answer = await tracked(orca.plugin.request('runs.list'))
  runs = [...answer.runs].sort((a, b) => Number(a.legacy) - Number(b.legacy) || (b.createdAt ?? 0) - (a.createdAt ?? 0))
  runsLoaded = true
  cacheWrite('runs', runs)
  renderToolbar()
  renderMenu()
  return currentRunId() !== before
}

/** A settled Run nothing has touched for a while: its cached copy is used as is. */
function isCold(cached: RunSnapshot): boolean {
  const listed = runs.find((run) => run.id === cached.run.id)
  return (
    cached.dispatches.every(isDispatchSettled) &&
    pollDelay(runLiveness(cached), Date.now()) === null &&
    (!listed || listed.updatedAt === cached.run.updatedAt)
  )
}

async function loadRun(mode: 'load' | 'poll' | 'refresh'): Promise<void> {
  const runId = currentRunId()
  if (snapshot?.run.id !== runId) {
    snapshot = runId ? cacheRead<RunSnapshot>(`snap:${runId}`) : null
    steps = {}
    pendingSteps.clear()
    render()
  }
  if (!runId) return
  if (mode === 'load' && snapshot && isCold(snapshot)) return
  const fresh = await tracked(orca.plugin.request('run.snapshot', { runId, mode }))
  if (currentRunId() !== runId) return
  snapshot = fresh
  cacheWrite(`snap:${runId}`, fresh, true)
  render()
}

async function fetchSteps(ids: string[], refresh = false): Promise<void> {
  if (!ids.length) return
  const runId = snapshot?.run.id
  await Promise.all(
    ids.map(async (dispatchId) => {
      const root = snapshot?.dispatches.find((dispatch) => dispatch.id === dispatchId)?.root ?? null
      let result: StepsState
      try {
        const answer = await tracked(orca.plugin.request('dispatch.steps', { dispatchId, root, refresh }))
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

function schedule(): void {
  clearTimeout(pollTimer)
  const base = snapshot ? pollDelay(runLiveness(snapshot), Date.now()) : null
  // Why: after a failure wait longer each time, also when there is nothing to poll yet.
  if (fails > 0) nextDelay = Math.min(RETRY_MAX_MS, (base ?? RETRY_BASE_MS) * 2 ** Math.min(fails, 5))
  else nextDelay = base
  if (nextDelay !== null) pollTimer = setTimeout(() => void enqueue(tick), nextDelay)
  renderFoot()
}

async function tick(): Promise<void> {
  if (!runsLoaded) await loadRuns()
  await loadRun('poll')
  await fetchSteps(unsettledStepIds())
}

async function refreshAll(): Promise<void> {
  await loadRuns()
  await loadRun('refresh')
  for (const dispatchId of Object.keys(steps)) if ('error' in (steps[dispatchId] ?? {})) delete steps[dispatchId]
  await fetchSteps(graph?.wantedSteps ?? [], true)
}

async function start(): Promise<void> {
  await loadRuns()
  await loadRun('load')
}

async function refreshRuns(): Promise<void> {
  if (await loadRuns()) await loadRun('load')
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

/** Starts an animation as if it had always been running, so a redraw does not restart it. */
function inPhase(node: SVGElement): SVGElement {
  node.style.animationDelay = `-${Math.round(performance.now())}ms`
  return node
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
    if (active) canvas.appendChild(inPhase(svg('line', { x1: at, y1: from, x2: at, y2: to, class: 'flow' })))
  }
  // Why: far lanes first, so each curve keeps its own color where it turns.
  for (const segment of [...layout.segments].sort((a, b) => b.column - a.column)) {
    const at = x(segment.column)
    const color = lanes[segment.column]?.color ?? 'currentColor'
    if (segment.type === 'through') vertical(at, 0, '100%', color, segment.active)
    else if (segment.type === 'start') vertical(at, MID, '100%', color, segment.active)
    else if (segment.type === 'end') vertical(at, 0, MID, color, segment.active)
    else if (segment.type === 'fork') {
      canvas.appendChild(svg('path', { d: `M${origin} ${MID}H${at - CURVE}Q${at} ${MID} ${at} ${MID + CURVE}`, stroke: color }))
      vertical(at, MID + CURVE, '100%', color, segment.active)
    } else {
      vertical(at, 0, MID - CURVE, color, segment.active)
      canvas.appendChild(svg('path', { d: `M${at} ${MID - CURVE}Q${at} ${MID} ${at - CURVE} ${MID}H${origin}`, stroke: color }))
    }
  }
  const cx = x(layout.nodeColumn)
  if (row.status === 'running' || row.status === 'blocked') {
    canvas.appendChild(inPhase(svg('circle', { cx, cy: MID, r: 4, class: `pulse s-${row.status}` })))
  }
  const small = row.kind === 'step' || row.kind === 'gap'
  const node = svg('circle', { cx, cy: MID, r: small ? 3.5 : 5, class: `node s-${row.status}` })
  const title = svg('title', {})
  title.textContent = STATUS_TEXT[row.status]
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
  if (detail.more) box.appendChild(el('div', 'more', `… 另有 ${detail.more} 次调用`))
  return box
}

function drawRow(row: GraphRow, layout: RowLayout, lanes: Lane[], gap: number, width: number): HTMLElement {
  const lane = lanes.find((item) => item.id === row.lane)
  const node = el('div', `row k-${row.kind}${row.lane === COORDINATOR ? ' o' : ''}`)
  node.appendChild(drawCell(row, layout, lanes, gap, width))
  const body = el('div', 'body')
  const main = el('div', 'main')
  if (lane && lane.tag) {
    const tag = el('span', 'tag', lane.tag)
    tag.style.color = lane.color
    main.appendChild(tag)
  }
  if (row.kind === 'round') main.appendChild(el('span', row.expanded ? 'fold down' : 'fold'))
  const label = el('span', `tx${row.mono ? ' mono' : ''}`, row.label)
  label.title = row.detail?.note && row.kind === 'round' ? `${row.label}\n${row.detail.note}` : row.label
  main.appendChild(label)
  if (row.meta) main.appendChild(el('span', 'meta', row.meta))
  if (row.kind !== 'wait' && row.kind !== 'gap') main.appendChild(el('span', 'tm', formatClock(row.ts)))
  body.appendChild(main)
  const detail = drawDetail(row)
  if (detail) body.appendChild(detail)
  node.appendChild(body)

  const hasDetail = Boolean(row.detail && (row.detail.note || row.detail.lines?.length))
  if (row.kind === 'round' && row.dispatchId) {
    node.dataset.expand = row.dispatchId
  } else if (hasDetail && row.kind !== 'gap') {
    node.dataset.open = row.key
  }
  if (node.dataset.expand || node.dataset.open) {
    node.classList.add('click')
    node.tabIndex = 0
    node.setAttribute('role', 'button')
    node.setAttribute('aria-expanded', String(Boolean(row.kind === 'round' ? row.expanded : row.open)))
  }
  return node
}

function renderGraph(): void {
  const runId = currentRunId()
  if (!graph) {
    drawnKey = ''
    const text = !runId
      ? runsLoaded
        ? '还没有编排 Run。开始一次编排后，这里会画出它的过程。'
        : '正在读取 Run 列表…'
      : errorText
        ? `读取失败：${errorText}`
        : '正在读取这个 Run…'
    graphRoot.replaceChildren(el('div', 'empty', text))
    return
  }
  const lanes = graph.lanes.filter((lane) => !lane.hidden)
  const key = JSON.stringify([graph.rows, lanes, graph.runningLanes])
  if (key === drawnKey) return
  drawnKey = key
  const layouts = layoutRows(graph.rows, lanes, graph.runningLanes)
  const gap = laneGap(lanes.length)
  const width = 18 + (lanes.length - 1) * gap
  const rows = graph.rows.map((row, index) => drawRow(row, layouts[index], lanes, gap, width))
  if (graph.lanes.length === 1) rows.push(el('div', 'empty', '这个 Run 还没有派发任务。'))
  graphRoot.replaceChildren(...rows)
}

function renderToolbar(): void {
  const runId = currentRunId()
  const run = runs.find((item) => item.id === runId) ?? snapshot?.run
  runPick.firstElementChild!.textContent = run ? run.objective : runsLoaded ? '没有 Run' : '…'
  runPick.title = run ? `${run.objective}（${run.id}）` : ''
  runPick.setAttribute('aria-expanded', String(view.menu === 'run'))
  const workers = graph?.lanes.filter((lane) => lane.id !== COORDINATOR) ?? []
  const shown = workers.filter((lane) => !lane.hidden)
  workersPick.firstElementChild!.textContent =
    shown.length === workers.length ? '显示全部' : shown.length ? `${shown.map((lane) => lane.tag).join('、')}（${shown.length}/${workers.length}）` : `全部隐藏（0/${workers.length}）`
  workersPick.setAttribute('aria-expanded', String(view.menu === 'workers'))
  detailBox.checked = view.detail
}

function menuItem(options: { checked: boolean; title: string; sub?: string; color?: string; status?: string; off?: boolean }): HTMLButtonElement {
  const item = el('button', `item${options.off ? ' off' : ''}`)
  item.type = 'button'
  item.appendChild(el('span', 'ck', options.checked ? '✓' : ''))
  if (options.color) {
    const swatch = el('i', 'sw-line')
    swatch.style.background = options.color
    item.appendChild(swatch)
  }
  const name = el('span', 'nm')
  name.appendChild(el('b', '', options.title))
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

function renderMenu(): void {
  menu.hidden = view.menu === null
  if (view.menu === null) return
  menu.style.top = view.menu === 'run' ? '34px' : '64px'
  const items: HTMLElement[] = []
  if (view.menu === 'run') {
    const selected = currentRunId()
    const newest = runs.find((run) => !run.legacy)?.id
    for (const run of runs) {
      const when = run.createdAt !== null ? formatDayTime(run.createdAt) : ''
      const item = menuItem({
        checked: run.id === selected,
        title: run.objective,
        sub: [when, run.id, run.legacy ? '旧版，只读' : ''].filter(Boolean).join(' · '),
        off: run.legacy
      })
      // Why: picking the newest Run keeps following newer ones; picking an older one pins it.
      item.onclick = () => {
        setView({ runId: run.id === newest ? null : run.id, menu: null, scrollTop: 0 })
        scroller.scrollTop = 0
        void enqueue(() => loadRun('load'))
      }
      items.push(item)
    }
    if (!runs.length) items.push(el('div', 'empty', runsLoaded ? '没有 Run' : '正在读取…'))
  } else {
    const workers = graph?.lanes.filter((lane) => lane.id !== COORDINATOR) ?? []
    const others = view.hidden.filter((id) => !workers.some((lane) => lane.id === id))
    const all = menuItem({ checked: workers.every((lane) => !lane.hidden), title: '显示全部' })
    all.onclick = () => setView({ hidden: others })
    items.push(all, el('div', 'sep'))
    for (const lane of workers) {
      const item = menuItem({
        checked: !lane.hidden,
        title: `${lane.tag}  ${lane.name}`,
        color: lane.color,
        status: STATUS_VAR[lane.status],
        off: lane.hidden
      })
      item.title = `${lane.name}（${STATUS_TEXT[lane.status]}）`
      item.onclick = () => setView({ hidden: toggled(view.hidden, lane.id) })
      items.push(item)
    }
    if (!workers.length) items.push(el('div', 'empty', '这个 Run 还没有 worker'))
  }
  menu.replaceChildren(...items)
}

function footRightText(live: boolean): string {
  if (nextDelay === null) return ''
  const seconds = Math.round(nextDelay / 1000)
  if (errorText !== null) return `${seconds} 秒后重试`
  return live ? `每 ${seconds} 秒刷新` : `继续观察 · 每 ${seconds} 秒`
}

function renderFoot(): void {
  const summary = graph?.summary
  let text = ''
  let color = 'var(--idle)'
  if (summary) {
    const live = summary.liveDispatches
    if (live > 0) {
      color = 'var(--run)'
      text = `运行中 · ${live} 个 worker 在跑`
      if (summary.startedAt !== null) text += ` · 已用时 ${formatDuration(Date.now() - summary.startedAt)}`
    } else if (summary.rounds === 0) {
      text = `${summary.tasks} 个任务 · 还没有派发`
    } else {
      color = 'var(--done)'
      text = `已结束 · ${summary.tasks} 个任务 · ${summary.rounds} 轮`
      if (summary.startedAt !== null && summary.endedAt !== null) text += ` · 用时 ${formatDuration(summary.endedAt - summary.startedAt)}`
      if (summary.liveTasks > 0) text += ` · ${summary.liveTasks} 个任务未完成`
    }
  }
  footDot.style.background = color
  footText.classList.toggle('err', errorText !== null)
  footText.textContent = errorText !== null ? `读取失败：${errorText}` : text
  footText.title = footText.textContent
  footRight.textContent = footRightText((summary?.liveDispatches ?? 0) > 0)
}

function render(): void {
  const build = (): Graph | null => (snapshot ? buildGraph(snapshot, steps, view, Date.now()) : null)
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
}

// ---- input -----------------------------------------------------------------------------

function activate(target: EventTarget | null): void {
  const row = (target as HTMLElement | null)?.closest<HTMLElement>('.row.click')
  if (!row) return
  if (row.dataset.expand) {
    const dispatchId = row.dataset.expand
    if ('error' in (steps[dispatchId] ?? {})) delete steps[dispatchId]
    setView({ expanded: toggled(view.expanded, dispatchId) })
  } else if (row.dataset.open) {
    setView({ open: toggled(view.open, row.dataset.open) })
  }
}

graphRoot.addEventListener('click', (event) => activate(event.target))
graphRoot.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' && event.key !== ' ') return
  event.preventDefault()
  activate(event.target)
})
runPick.onclick = () => setView({ menu: view.menu === 'run' ? null : 'run' })
workersPick.onclick = () => setView({ menu: view.menu === 'workers' ? null : 'workers' })
detailBox.onchange = () => setView({ detail: detailBox.checked })
refreshButton.onclick = () => void enqueue(refreshAll)
document.addEventListener('pointerdown', (event) => {
  const target = event.target as HTMLElement
  if (view.menu !== null && !target.closest('#menu, .pick')) setView({ menu: null })
})
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && view.menu !== null) setView({ menu: null })
})

let scrollTimer: ReturnType<typeof setTimeout> | undefined
scroller.addEventListener('scroll', () => {
  clearTimeout(scrollTimer)
  scrollTimer = setTimeout(() => {
    view = { ...view, scrollTop: Math.round(scroller.scrollTop) }
    cacheWrite('view', { ...view, menu: null })
  }, 300)
})

/** Takes over a view that was written elsewhere (the worker's `view.set`), when it is newer. */
async function adoptStoredView(): Promise<void> {
  const stored = normalizeView(await orca.storage.get(VIEW_KEY).catch(() => null))
  if (stored.rev <= view.rev) return
  const runChanged = stored.runId !== view.runId
  view = stored
  cacheWrite('view', { ...view, menu: null })
  render()
  scroller.scrollTop = view.scrollTop
  if (runChanged) {
    void enqueue(async () => {
      await loadRun('load')
      scroller.scrollTop = view.scrollTop
    })
  }
}

orca.storage.onDidChange(({ key }) => {
  if (key === VIEW_KEY) void adoptStoredView()
})

// First paint from the cache, then the stored view and fresh data.
const firstRun = currentRunId()
snapshot = firstRun ? cacheRead<RunSnapshot>(`snap:${firstRun}`) : null
render()
scroller.scrollTop = view.scrollTop
void adoptStoredView()
void enqueue(start)
setInterval(() => void enqueue(refreshRuns), RUNS_EVERY_MS)
