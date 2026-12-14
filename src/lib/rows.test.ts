import { assert, test } from 'orca/testing'
import { drawnAs, drawOrder } from './direction'
import { layoutRows, slotOffset } from './layout'
import { pollDelay, runLiveness, type DispatchInfo, type RunSnapshot, type StepsResult, type TaskInfo } from './model'
import { buildGraph, COORDINATOR, laneTags, launchText, placeThreads, rowTitle, shortName, type ViewOptions } from './rows'
import type { Step, StepLabel, Subagent } from './steps'

const T0 = Date.UTC(2026, 11, 13, 20, 43, 39)
const at = (seconds: number, millis = 0): number => T0 + seconds * 1000 + millis
const VIEW: ViewOptions = { hidden: [], expanded: [], open: [], detail: false }

function task(id: string, name: string, deps: string[] = [], status = 'completed'): TaskInfo {
  return { id, name, status, deps, createdAt: T0, completedAt: null }
}

function dispatch(id: string, taskId: string, start: number, end: number | null, extra: Partial<DispatchInfo> = {}): DispatchInfo {
  return {
    id,
    taskId,
    status: end === null ? 'dispatched' : 'completed',
    workerState: end === null ? 'ready' : 'succeeded',
    activity: end === null ? 'working' : 'unknown',
    outcome: null,
    needsAction: false,
    dispatchedAt: start,
    completedAt: end,
    retryOf: null,
    followUpOf: null,
    agent: null,
    model: null,
    effort: null,
    paneKey: null,
    sessionId: null,
    root: '/work',
    progressNote: null,
    failure: null,
    reportSubject: end === null ? null : `${id} done`,
    ...extra
  }
}

function snapshotOf(tasks: TaskInfo[], dispatches: DispatchInfo[]): RunSnapshot {
  return { run: { id: 'run_1', objective: 'Review', createdAt: T0, updatedAt: T0, legacy: false }, tasks, dispatches, fetchedAt: at(700), changedAt: 0 }
}

/** Three reviews dispatched together, then a check that depends on them. */
function reviewRun(): RunSnapshot {
  return snapshotOf(
    [
      task('tA', '审查 A：src/api/'),
      task('tB', '审查 B：src/ui/'),
      task('tC', '审查 C：tests/'),
      task('tD', '复核 D：复核改动', ['tA', 'tB', 'tC'])
    ],
    [
      // Newest first, as `worker-list` returns them.
      dispatch('cD', 'tD', at(456), at(626, 594)),
      dispatch('cC', 'tC', at(35), at(349, 732)),
      dispatch('cB', 'tB', at(35), at(426, 596)),
      dispatch('cA', 'tA', at(35), at(286, 401))
    ]
  )
}

function step(ts: number, label: string | StepLabel, toolCount = 1): Step {
  return { ts, end: ts, kind: 'step', label: typeof label === 'string' ? { key: 'raw', text: label } : label, mono: false, think: '', text: '', tools: [], toolCount }
}

function stepsOf(dispatchId: string, steps: Step[], truncated = false): StepsResult {
  return { dispatchId, source: 'transcript', steps, truncated, messageCount: steps.length, final: true, fetchedAt: 0 }
}

const summary = (snapshot: RunSnapshot, view: ViewOptions = VIEW, steps = {}): string[] =>
  buildGraph(snapshot, steps, view).rows.map((row) => `${row.lane === COORDINATOR ? 'O' : row.lane} ${row.kind} ${row.label}`)

test('short names and lane tags', () => {
  assert.equal(shortName('审查 A：src/api/'), '审查 A')
  assert.equal(shortName('A组: docs'), 'A组')
  assert.equal(shortName('一个没有冒号而且非常非常长的任务名字'), '一个没有冒号而且非常非…')
  assert.deepEqual(laneTags(['审查 A', '审查 B', '复核 D']), ['A', 'B', 'D'])
  assert.deepEqual(laneTags(['A组', 'C组', 'B组']), ['A', 'C', 'B'])
  // Two lanes would share a letter, or one has none: fall back to the lane order.
  assert.deepEqual(laneTags(['审查 A', '复核 A']), ['A', 'B'])
  assert.deepEqual(laneTags(['审查 A', '写测试']), ['A', 'B'])
})

test('round level: eleven rows in time order', () => {
  assert.deepEqual(summary(reviewRun()), [
    'O start 创建 Run',
    'O dispatch 派发 A、B、C',
    'tA round 审查 A：src/api/',
    'tB round 审查 B：src/ui/',
    'tC round 审查 C：tests/',
    'O merge 收到 A 的报告',
    'O merge 收到 C 的报告',
    'O merge 收到 B 的报告',
    'O dispatch 派发 D',
    'tD round 复核 D：复核改动',
    'O merge 收到 D 的报告'
  ])
  const graph = buildGraph(reviewRun(), {}, VIEW)
  assert.deepEqual(graph.lanes.map((lane) => lane.tag), ['', 'A', 'B', 'C', 'D'])
  assert.deepEqual(graph.rows[1].workers, ['tA', 'tB', 'tC'])
  assert.equal(graph.rows[2].meta, '4分11秒')
  assert.equal(graph.rows[5].ts, at(286, 401))
  assert.deepEqual(graph.runningLanes, [])
  assert.equal(graph.summary.endedAt, at(626, 594))
})

test('hiding a worker drops its rows and only the coordinator rows that were about it alone', () => {
  assert.deepEqual(summary(reviewRun(), { ...VIEW, hidden: ['tB', 'tC'] }), [
    'O start 创建 Run',
    'O dispatch 派发 A',
    'tA round 审查 A：src/api/',
    'O merge 收到 A 的报告',
    'O dispatch 派发 D',
    'tD round 复核 D：复核改动',
    'O merge 收到 D 的报告'
  ])
  const graph = buildGraph(reviewRun(), {}, { ...VIEW, hidden: ['tB', 'tC'] })
  assert.deepEqual(graph.lanes.map((lane) => lane.hidden), [false, false, true, true, false])
  // Hidden lanes keep their tag and color, so the others do not change.
  assert.deepEqual(graph.lanes.map((lane) => lane.tag), ['', 'A', 'B', 'C', 'D'])
  assert.deepEqual(summary(reviewRun(), { ...VIEW, hidden: ['tA', 'tB', 'tC', 'tD'] }), ['O start 创建 Run'])
})

test('expanding a round inserts its steps by time and drops steps after the report', () => {
  const steps = {
    cA: stepsOf('cA', [step(at(39), 'a1'), step(at(100), 'a2'), step(at(290), 'after the report')]),
    cB: stepsOf('cB', [step(at(60), 'b1'), step(at(300), 'b2')], true)
  }
  assert.deepEqual(summary(reviewRun(), { ...VIEW, expanded: ['cA', 'cB'] }, steps), [
    'O start 创建 Run',
    'O dispatch 派发 A、B、C',
    'tA round 审查 A：src/api/',
    'tB round 审查 B：src/ui/',
    'tC round 审查 C：tests/',
    'tB gap 更早的步骤没有取到（只能读到最近 50 条记录）',
    'tA step a1',
    'tB step b1',
    'tA step a2',
    'O merge 收到 A 的报告',
    'tB step b2',
    'O merge 收到 C 的报告',
    'O merge 收到 B 的报告',
    'O dispatch 派发 D',
    'tD round 复核 D：复核改动',
    'O merge 收到 D 的报告'
  ])
})

test('an expanded round without steps yet says so; detail expands every round', () => {
  const graph = buildGraph(reviewRun(), { cA: { error: 'boom' } }, { ...VIEW, detail: true })
  assert.deepEqual(graph.wantedSteps.sort(), ['cA', 'cB', 'cC', 'cD'])
  const gaps = graph.rows.filter((row) => row.kind === 'gap').map((row) => row.label)
  assert.deepEqual(gaps, ['读取步骤失败：boom', '正在读取步骤…', '正在读取步骤…', '正在读取步骤…'])
  assert.ok(graph.rows.every((row) => row.kind === 'gap' || row.kind === 'wait' || row.open))
})

test('a running Run ends with a waiting row and marks the last step as running', () => {
  const snapshot = snapshotOf(
    [task('tA', '审查 A', [], 'dispatched'), task('tB', '审查 B', [], 'dispatched')],
    [dispatch('cB', 'tB', at(35), null, { activity: 'blocked' }), dispatch('cA', 'tA', at(35), null)]
  )
  const graph = buildGraph(snapshot, { cA: stepsOf('cA', [step(at(40), 'a1'), step(at(50), 'a2', 3)]) }, { ...VIEW, expanded: ['cA'] }, at(95))
  const rows = graph.rows.map((row) => `${row.kind} ${row.status} ${row.label} ${row.meta ?? ''}`.trim())
  assert.deepEqual(rows, [
    'start done 创建 Run',
    'dispatch done 派发 A、B',
    'round running 审查 A 运行中 1分00秒',
    'round blocked 审查 B 阻塞 1分00秒',
    'step done a1',
    'step running a2 3 次调用',
    'wait waiting 等待 A、B 的报告'
  ])
  assert.deepEqual(graph.runningLanes, ['tA', 'tB'])
  assert.equal(graph.summary.endedAt, null)
  // Hiding one running worker removes it from the waiting row; hiding both removes the row.
  assert.equal(buildGraph(snapshot, {}, { ...VIEW, hidden: ['tA'] }).rows.at(-1)?.label, '等待 B 的报告')
  assert.equal(buildGraph(snapshot, {}, { ...VIEW, hidden: ['tA', 'tB'] }).rows.at(-1)?.kind, 'start')
})

test('a retry stays in its lane; a follow-up task joins the lane of the worker it follows', () => {
  const snapshot = snapshotOf(
    [task('tA', '审查 A'), task('tF', '再检查一下第 3 条')],
    [
      dispatch('c3', 'tF', at(300), at(360), { followUpOf: 'c2' }),
      dispatch('c2', 'tA', at(100), at(200), { retryOf: 'c1' }),
      dispatch('c1', 'tA', at(35), at(100, 500), { status: 'failed', workerState: 'failed', failure: 'crashed', reportSubject: null })
    ]
  )
  const graph = buildGraph(snapshot, {}, VIEW)
  assert.deepEqual(graph.lanes.map((lane) => lane.id), [COORDINATOR, 'tA'])
  assert.deepEqual(
    graph.rows.map((row) => `${row.kind} ${row.status} ${row.label}`),
    [
      'start done 创建 Run',
      'dispatch done 派发 A',
      'round failed 审查 A',
      'merge failed A 失败',
      // The retry was dispatched in the second the first attempt failed: it still comes after.
      'dispatch done 重试 A',
      'round done 重试：审查 A',
      'merge done 收到 A 的报告',
      'dispatch done 跟进 A',
      'round done 跟进：再检查一下第 3 条',
      'merge done 收到 A 的报告'
    ]
  )
  const segments = layoutRows(graph.rows, graph.lanes).map((layout) => layout.segments.find((segment) => segment.lane === 'tA')?.type ?? '-')
  assert.deepEqual(segments, ['-', 'fork', 'through', 'merge', 'fork', 'through', 'merge', 'fork', 'through', 'merge'])
})

test('row keys hold ids, times and kinds, never a word that is shown', () => {
  const snapshot = snapshotOf(
    [task('tA', '审查 A'), task('tB', '审查 B'), task('tF', '再检查一下第 3 条')],
    [
      dispatch('c4', 'tB', at(35), at(90), { status: 'failed', workerState: 'stopped', failure: 'stopped' }),
      dispatch('c3', 'tF', at(300), at(360), { followUpOf: 'c2' }),
      dispatch('c2', 'tA', at(100), at(200), { retryOf: 'c1' }),
      dispatch('c1', 'tA', at(35), at(100, 500), { status: 'failed', workerState: 'failed', failure: 'crashed', reportSubject: null })
    ]
  )
  const steps = { c2: stepsOf('c2', [step(at(120), '读 README.md')], true) }
  const keys = buildGraph(snapshot, steps, { ...VIEW, expanded: ['c2'] }).rows.map((row) => row.key)
  const second = (seconds: number): number => Math.floor(at(seconds) / 1000)
  assert.deepEqual(keys, [
    'start',
    `d:${second(35)}:dispatch`,
    'r:c1',
    'r:c4',
    `m:${second(90)}:cancelled`,
    `m:${second(100)}:failed`,
    // The retry starts in the second the first attempt failed; the kind keeps the two rows apart.
    `d:${second(100)}:retry`,
    'r:c2',
    'g:c2',
    `s:c2@${at(120)}`,
    `m:${second(200)}:done`,
    `d:${second(300)}:follow`,
    'r:c3',
    `m:${second(360)}:done`
  ])
  assert.ok(keys.every((key) => /^[\x21-\x7e]+$/.test(key)))
})

test('step labels and the saved output mark become text where the row is built', () => {
  const saved: Step = { ...step(at(60), { key: 'readSaved' }), tools: [{ name: 'read_file', arg: '', failed: false, saved: true }] }
  const snapshot = snapshotOf([task('tA', '审查 A')], [dispatch('cA', 'tA', at(35), at(90))])
  const row = buildGraph(snapshot, { cA: stepsOf('cA', [saved]) }, { ...VIEW, expanded: ['cA'] }).rows.find((item) => item.kind === 'step')
  assert.equal(row?.label, '读上一条命令的完整输出')
  assert.deepEqual(row?.detail?.lines, [{ name: 'read_file', arg: '（上一条命令的完整输出）', failed: false }])
  const english = buildGraph(snapshot, { cA: stepsOf('cA', [saved]) }, { ...VIEW, expanded: ['cA'] }, at(700), 'en').rows.find((item) => item.kind === 'step')
  assert.equal(english?.label, "Read the last command's full output")
  assert.deepEqual(english?.detail?.lines, [{ name: 'read_file', arg: '(full output of the last command)', failed: false }])
})

test('the same Run in English: same rows, keys, lanes and colors, other words', () => {
  const snapshot = snapshotOf(
    [task('tA', '审查 A：src/api/'), task('tB', '审查 B：src/ui/', [], 'dispatched'), task('tD', '复核 D', ['tA', 'tB']), task('tF', '再检查一下第 3 条')],
    [
      dispatch('c5', 'tB', at(400), null),
      dispatch('c4', 'tB', at(35), at(90), { status: 'failed', workerState: 'stopped', failure: 'stopped' }),
      dispatch('c3', 'tF', at(300), at(360), { followUpOf: 'c2' }),
      dispatch('c2', 'tA', at(101), at(200), { retryOf: 'c1' }),
      dispatch('c1', 'tA', at(35), at(100), { status: 'failed', workerState: 'failed', failure: 'crashed', reportSubject: null })
    ]
  )
  const steps = { c2: stepsOf('c2', [step(at(120), { key: 'readFiles', count: 2 }, 2), step(at(130), 'ls -la')], true) }
  const view = { ...VIEW, expanded: ['c2', 'c5'] }
  const zh = buildGraph(snapshot, steps, view, at(465), 'zh')
  const en = buildGraph(snapshot, steps, view, at(465), 'en')
  assert.deepEqual(en.rows.map((row) => row.key), zh.rows.map((row) => row.key))
  assert.deepEqual(en.lanes.map((lane) => [lane.id, lane.tag, lane.color]), zh.lanes.map((lane) => [lane.id, lane.tag, lane.color]))
  assert.deepEqual(
    en.rows.map((row) => [row.label, row.meta ?? '']),
    [
      ['Run created', ''],
      ['Dispatch A, B', ''],
      ['审查 A：src/api/', 'Failed 1m 05s'],
      ['审查 B：src/ui/', 'Cancelled 55s'],
      ['B stopped', ''],
      ['A failed', ''],
      ['Retry A', ''],
      ['Retry: 审查 A：src/api/', '1m 39s'],
      ['Earlier steps are not available (only the last 50 records can be read)', ''],
      ['Read 2 files', '2 calls'],
      ['ls -la', ''],
      ['Report from A', ''],
      ['Follow up A', ''],
      ['Follow-up: 再检查一下第 3 条', '1m 00s'],
      ['Report from A', ''],
      ['Dispatch B', ''],
      ['审查 B：src/ui/', 'Running 1m 05s'],
      ['Loading steps…', ''],
      ['Waiting for B', '']
    ]
  )
  assert.equal(en.lanes[0].name, 'Coordinator')
  assert.equal(en.rows[0].detail?.note, 'Review (run_1)')
  assert.equal(en.rows[7].detail?.note, 'Status: Done')
  assert.equal(zh.rows[7].detail?.note, '状态：完成')
  assert.equal(zh.rows[16].meta, '运行中 1分05秒')
  // A narrow row shows a round's duration without the status word; a step's count stays as it is.
  assert.deepEqual(
    en.rows.filter((row) => row.meta).map((row) => [row.kind, row.metaShort ?? null]),
    [
      ['round', '1m 05s'],
      ['round', '55s'],
      ['round', '1m 39s'],
      ['step', null],
      ['round', '1m 00s'],
      ['round', '1m 05s']
    ]
  )
  assert.equal(zh.rows[16].metaShort, '1分05秒')
})

test('the tooltip of a title holds what a narrow row leaves out', () => {
  const snapshot = snapshotOf(
    [task('tA', '审查 A', [], 'dispatched')],
    [dispatch('cA', 'tA', at(35), null, { activity: 'blocked', agent: 'antigravity' })]
  )
  const graph = buildGraph(snapshot, { cA: stepsOf('cA', [step(at(40), 'a1', 3)]) }, { ...VIEW, expanded: ['cA'] }, at(95))
  const byKind = (kind: string) => graph.rows.find((row) => row.kind === kind)!
  assert.equal(rowTitle(byKind('round'), '04:44:14'), '审查 A\n阻塞 1分00秒 · 04:44:14\nagent：antigravity · 状态：阻塞')
  assert.equal(rowTitle(byKind('step'), '04:44:19'), 'a1\n3 次调用 · 04:44:19')
  assert.equal(rowTitle(byKind('dispatch'), '04:44:14'), '派发 A（antigravity）\n04:44:14')
  // A row without a clock or a duration keeps its title alone.
  assert.equal(rowTitle(byKind('wait'), ''), '等待 A 的报告')
})

test('a dispatch row names the agent, model and effort of each worker it starts', () => {
  const codex = { agent: 'codex', model: 'gpt-5', effort: 'high' }
  const snapshot = snapshotOf(
    [task('tA', '审查 A'), task('tB', '审查 B'), task('tC', '审查 C'), task('tD', '审查 D'), task('tE', '审查 E')],
    [
      dispatch('cA', 'tA', at(10), at(60), codex),
      dispatch('cB', 'tB', at(10), at(70), codex),
      dispatch('cC', 'tC', at(10), at(80), { agent: 'claude' }),
      dispatch('cD', 'tD', at(90), at(95)),
      dispatch('cE', 'tE', at(90), at(96), codex),
      dispatch('cA2', 'tA', at(200), at(260), { retryOf: 'cA', agent: 'claude', model: 'opus', effort: 'max' })
    ]
  )
  const zh = buildGraph(snapshot, {}, VIEW, at(300), 'zh')
  const en = buildGraph(snapshot, {}, VIEW, at(300), 'en')
  const started = (graph: typeof zh) => graph.rows.filter((row) => row.kind === 'dispatch').map((row) => row.label)
  // Workers that run the same share one bracket; a worker without a known agent gets none.
  // A semicolon ends each group, so "D；E（codex …）" never reads as D running codex.
  assert.deepEqual(started(zh), ['派发 A、B（codex · gpt-5 · high）；C（claude）', '派发 D；E（codex · gpt-5 · high）', '重试 A（claude · opus · max）'])
  assert.deepEqual(started(en), ['Dispatch A, B (codex · gpt-5 · high); C (claude)', 'Dispatch D; E (codex · gpt-5 · high)', 'Retry A (claude · opus · max)'])
  const round = (graph: typeof zh, id: string) => graph.rows.find((row) => row.key === `r:${id}`)!.detail?.note
  assert.equal(round(zh, 'cA'), 'agent：codex · 模型：gpt-5 · effort：high · 状态：完成')
  assert.equal(round(en, 'cC'), 'agent: claude · Status: Done')
  // A round carries its own agent for the icon, so a lane that changed agents shows each one.
  const agentOf = (id: string) => zh.rows.find((row) => row.key === `r:${id}`)!.agent
  assert.deepEqual(['cA', 'cA2', 'cD'].map(agentOf), ['codex', 'claude', undefined])
  assert.equal(launchText({ agent: null, model: 'gpt-5', effort: null }), 'gpt-5')
})

test('a task that waits for others names them in the language of the panel', () => {
  const lines = (lang: 'zh' | 'en'): string[] =>
    buildGraph(reviewRun(), {}, VIEW, at(700), lang)
      .rows.filter((row) => row.kind === 'dispatch')
      .flatMap((row) => row.detail?.lines?.map((line) => line.arg) ?? [])
  assert.equal(lines('zh').at(-1), '复核 D：复核改动（依赖 A、B、C）')
  assert.equal(lines('en').at(-1), '复核 D：复核改动 (needs A, B, C)')
})

test('a stopped worker is cancelled, not failed', () => {
  const snapshot = snapshotOf([task('tA', '审查 A', [], 'blocked')], [dispatch('c1', 'tA', at(35), at(90), { status: 'failed', workerState: 'stopped', failure: 'stopped' })])
  const rows = buildGraph(snapshot, {}, VIEW).rows.map((row) => `${row.kind} ${row.status} ${row.label}`)
  assert.deepEqual(rows.slice(2), ['round cancelled 审查 A', 'merge cancelled A 已停止'])
})

test('line pieces: the coordinator runs from the first row to the last, workers fork and merge', () => {
  const graph = buildGraph(reviewRun(), {}, VIEW)
  const layouts = layoutRows(graph.rows, graph.lanes.filter((lane) => !lane.hidden))
  const column = (lane: string): string => layouts.map((layout) => (layout.segments.find((segment) => segment.lane === lane)?.type ?? '-')[0]).join('')
  assert.equal(column(COORDINATOR), 'sttttttttte')
  assert.equal(column('tA'), '-ftttm-----')
  assert.equal(column('tB'), '-ftttttm---')
  assert.equal(column('tC'), '-fttttm----')
  assert.equal(column('tD'), '--------ftm')
  assert.deepEqual(layouts.map((layout) => layout.nodeColumn), [0, 0, 1, 2, 3, 0, 0, 0, 0, 4, 0])
  assert.ok(layouts.every((layout) => layout.segments.every((segment) => !segment.active)))
})

test('turned up: the newest row first, steps above their round, the missing-steps note under them', () => {
  const snapshot = snapshotOf(
    [task('tA', '审查 A'), task('tB', '审查 B', [], 'dispatched')],
    [dispatch('cB', 'tB', at(35), null), dispatch('cA', 'tA', at(35), at(80))]
  )
  const steps = { cB: stepsOf('cB', [step(at(50), 'b1'), step(at(60), 'b2'), step(at(90), 'b3')], true) }
  const graph = buildGraph(snapshot, steps, { ...VIEW, expanded: ['cB'] }, at(100))
  const inTimeOrder = graph.rows.map((row) => `${row.kind} ${row.label}`)
  assert.deepEqual(inTimeOrder, [
    'start 创建 Run',
    'dispatch 派发 A、B',
    'round 审查 A',
    'round 审查 B',
    'gap 更早的步骤没有取到（只能读到最近 50 条记录）',
    'step b1',
    'step b2',
    'merge 收到 A 的报告',
    'step b3',
    'wait 等待 B 的报告'
  ])
  assert.deepEqual(drawOrder(inTimeOrder, 'down'), inTimeOrder)
  assert.deepEqual(drawOrder(inTimeOrder, 'up'), [
    'wait 等待 B 的报告',
    'step b3',
    'merge 收到 A 的报告',
    'step b2',
    'step b1',
    'gap 更早的步骤没有取到（只能读到最近 50 条记录）',
    'round 审查 B',
    'round 审查 A',
    'dispatch 派发 A、B',
    'start 创建 Run'
  ])
  // The line pieces keep their meaning: a fork leaves toward later rows, which are drawn above it.
  const layouts = layoutRows(graph.rows, graph.lanes, graph.runningLanes)
  const piece = (lane: string) => (layout: (typeof layouts)[number]): string => layout.segments.find((segment) => segment.lane === lane)?.type ?? '-'
  assert.deepEqual(drawOrder(layouts, 'up').map(piece(COORDINATOR)), ['end', 'through', 'through', 'through', 'through', 'through', 'through', 'through', 'through', 'start'])
  assert.deepEqual(drawOrder(layouts, 'up').map(piece('tA')), ['-', '-', 'merge', 'through', 'through', 'through', 'through', 'through', 'fork', '-'])
  // Their shapes turn over with the rows: from the top of the panel, each lane reads the same either way.
  const shapes = (dir: 'down' | 'up', lane: string): string[] =>
    drawOrder(layouts, dir).map((layout) => {
      const type = layout.segments.find((segment) => segment.lane === lane)?.type
      return type ? drawnAs(type, dir) : '-'
    })
  assert.deepEqual(shapes('down', COORDINATOR), ['start', 'through', 'through', 'through', 'through', 'through', 'through', 'through', 'through', 'end'])
  assert.deepEqual(shapes('up', COORDINATOR), shapes('down', COORDINATOR))
  assert.deepEqual(shapes('down', 'tA'), ['-', 'fork', 'through', 'through', 'through', 'through', 'through', 'merge', '-', '-'])
  assert.deepEqual(shapes('up', 'tA'), ['-', '-', 'fork', 'through', 'through', 'through', 'through', 'through', 'merge', '-'])
  assert.deepEqual(inTimeOrder, graph.rows.map((row) => `${row.kind} ${row.label}`))
})

test('line pieces: hidden lanes take no column and a running round is active to the end', () => {
  const snapshot = snapshotOf(
    [task('tA', '审查 A'), task('tB', '审查 B', [], 'dispatched')],
    [dispatch('cB', 'tB', at(35), null), dispatch('cA', 'tA', at(35), at(80))]
  )
  const graph = buildGraph(snapshot, {}, { ...VIEW, hidden: ['tA'] })
  const layouts = layoutRows(graph.rows, graph.lanes.filter((lane) => !lane.hidden), graph.runningLanes)
  assert.deepEqual(graph.rows.map((row) => row.kind), ['start', 'dispatch', 'round', 'wait'])
  const worker = layouts.map((layout) => layout.segments.find((segment) => segment.lane === 'tB'))
  assert.deepEqual(worker.map((segment) => (segment ? `${segment.column}${segment.type}${segment.active ? '*' : ''}` : '-')), ['-', '1fork*', '1through*', '1through*'])
  assert.equal(layouts[2].nodeColumn, 1)
})

test('polling: fast while a dispatch is live, a grace period after, then slow, then stop', () => {
  const live = snapshotOf([task('tA', 'A', [], 'dispatched')], [dispatch('cA', 'tA', at(35), null)])
  assert.equal(pollDelay(runLiveness(live), at(10_000)), 3_000)
  const done = reviewRun()
  const end = at(626, 594)
  assert.equal(runLiveness(done).lastEventAt, end)
  assert.equal(pollDelay(runLiveness(done), end + 30_000), 3_000)
  assert.equal(pollDelay(runLiveness(done), end + 5 * 60_000), 30_000)
  assert.equal(pollDelay(runLiveness(done), end + 16 * 60_000), null)
  // A task that waits for its dependencies keeps a slow watch, however long it takes.
  const pending = snapshotOf([...done.tasks, task('tE', 'E', ['tD'], 'pending')], done.dispatches)
  assert.equal(pollDelay(runLiveness(pending), end + 3 * 3_600_000), 30_000)
})

test('a lane has the workspace of its newest dispatch that records one', () => {
  const ws = (path: string) => ({ workspace: { id: `proj-a::${path}`, host: 'local' } })
  const snapshot = snapshotOf(
    [task('tA', '审查 A'), task('tF', '再检查一下第 3 条'), task('tB', '审查 B')],
    [
      dispatch('c1', 'tA', at(35), at(100, 500), { status: 'failed', workerState: 'failed', ...ws('/work/one') }),
      dispatch('c2', 'tA', at(100), at(200), { retryOf: 'c1', ...ws('/work/two') }),
      // A follow-up that records no workspace keeps the one before it.
      dispatch('c3', 'tF', at(300), at(360), { followUpOf: 'c2', workspace: null }),
      dispatch('b1', 'tB', at(40), null)
    ]
  )
  const lanes = buildGraph(snapshot, {}, VIEW).lanes
  assert.deepEqual(
    lanes.map((lane) => [lane.id, lane.workspace?.id ?? null]),
    [
      [COORDINATOR, null],
      ['tA', 'proj-a::/work/two'],
      ['tB', null]
    ]
  )
})

test('in one project: lanes all in another project go, their coordinator rows too, and tags stay', () => {
  // B and C ran in another project; A and D in this one.
  const view = { ...VIEW, apart: ['cB', 'cC'] }
  assert.deepEqual(summary(reviewRun(), view), [
    'O start 创建 Run',
    'O dispatch 派发 A',
    'tA round 审查 A：src/api/',
    'O merge 收到 A 的报告',
    'O dispatch 派发 D',
    'tD round 复核 D：复核改动',
    'O merge 收到 D 的报告'
  ])
  const graph = buildGraph(reviewRun(), {}, view)
  assert.deepEqual(
    graph.lanes.map((lane) => [lane.id, lane.tag, lane.color]),
    buildGraph(reviewRun(), {}, VIEW)
      .lanes.filter((lane) => lane.id !== 'tB' && lane.id !== 'tC')
      .map((lane) => [lane.id, lane.tag, lane.color])
  )
  // The footer still counts the whole Run, and says how much is not drawn.
  assert.deepEqual([graph.summary.rounds, graph.summary.tasks, graph.summary.apartRounds, graph.summary.apartWorkers], [4, 4, 2, 2])
  assert.equal(graph.summary.endedAt, at(626, 594))
})

test('in one project: a lane that moved keeps only its rounds in this project, and their status', () => {
  const snapshot = snapshotOf(
    [task('tA', '审查 A')],
    [
      dispatch('c1', 'tA', at(35), at(100, 500), { status: 'failed', workerState: 'failed', failure: 'crashed', reportSubject: null }),
      dispatch('c2', 'tA', at(100), null, { retryOf: 'c1' })
    ]
  )
  // The retry runs in another project: only the failed first round is drawn, and nothing runs here.
  const here = buildGraph(snapshot, {}, { ...VIEW, apart: ['c2'] })
  assert.deepEqual(
    here.rows.map((row) => `${row.kind} ${row.status} ${row.label}`),
    ['start done 创建 Run', 'dispatch done 派发 A', 'round failed 审查 A', 'merge failed A 失败']
  )
  assert.deepEqual([here.lanes[1].status, here.runningLanes, here.summary.liveDispatches], ['failed', [], 1])
  // In the retry's project: only the retry, still running, and the coordinator waits for it.
  const there = buildGraph(snapshot, {}, { ...VIEW, apart: ['c1'] })
  assert.deepEqual(
    there.rows.map((row) => `${row.kind} ${row.status} ${row.label}`),
    ['start done 创建 Run', 'dispatch done 重试 A', 'round running 重试：审查 A', 'wait waiting 等待 A 的报告']
  )
  assert.deepEqual([there.lanes[1].status, there.runningLanes], ['running', ['tA']])
})

function agent(id: string, ts: number, end: number | null, extra: Partial<Subagent> = {}): Subagent {
  return { id, ts, end, description: `look at ${id}`, type: 'Explore', background: false, state: end === null ? 'running' : 'done', report: `${id} found it`, ...extra }
}

/** One worker that starts three subagents in its second step; their results come back during the fourth. */
function agentRun(agents: Subagent[], running = false): { snapshot: RunSnapshot; steps: Record<string, StepsResult> } {
  const snapshot = snapshotOf([task('tA', '审查 A')], [dispatch('cA', 'tA', at(10), running ? null : at(400))])
  const steps = [step(at(20), '读任务'), { ...step(at(30), 'Agent ×3', 3), agents }, step(at(100), 'think'), step(at(200), 'merge the reports')]
  return { snapshot, steps: { cA: { ...stepsOf('cA', steps), final: !running } } }
}

const agentRows = (graph: ReturnType<typeof buildGraph>): string[] =>
  graph.rows.filter((row) => row.lane !== COORDINATOR).map((row) => `${row.key} ${row.kind} ${row.status} ${row.label}${row.meta ? ` · ${row.meta}` : ''}`)

test('subagents: one row under the step that started them, with one thin line to where the results came back', () => {
  const { snapshot, steps } = agentRun([agent('call_1', at(31), at(150)), agent('call_2', at(31), at(194)), agent('call_3', at(32), at(120), { state: 'failed' })])
  const graph = buildGraph(snapshot, steps, { ...VIEW, expanded: ['cA'] }, at(700))
  assert.deepEqual(agentRows(graph).slice(1, 6), [
    `s:cA@${at(20)} step done 读任务`,
    `s:cA@${at(30)} step done Agent ×3 · 3 次调用`,
    'sg:call_1 agents failed 3 个子代理 · 失败 2分43秒',
    `s:cA@${at(100)} step done think`,
    `s:cA@${at(200)} step done merge the reports`
  ])
  // All three came back during the step at 100 s, so the line comes back there.
  assert.deepEqual(graph.threads, [{ lane: 'tA', from: `s:cA@${at(30)}`, node: 'sg:call_1', to: `s:cA@${at(100)}`, back: true, active: false, slot: 0, slots: 1 }])
})

test('subagents expanded: one row each with its type and duration, one line each, the report in the detail block', () => {
  const agents = [agent('call_1', at(31), at(150)), agent('call_2', at(31), at(250), { background: true }), agent('call_3', at(32), at(120), { state: 'failed', report: '' })]
  const { snapshot, steps } = agentRun(agents)
  const graph = buildGraph(snapshot, steps, { ...VIEW, expanded: ['cA', 'sg:call_1'], open: ['sa:call_1'] }, at(700))
  assert.deepEqual(agentRows(graph).slice(3, 7), [
    'sg:call_1 agents failed 3 个子代理 · 失败 3分39秒',
    'sa:call_1 agent done look at call_1（Explore） · 1分59秒',
    'sa:call_2 agent done look at call_2（Explore · 后台） · 3分39秒',
    'sa:call_3 agent failed look at call_3（Explore） · 失败 1分28秒'
  ])
  const one = graph.rows.find((row) => row.key === 'sa:call_1')!
  assert.deepEqual([one.open, one.detail?.note], [true, 'call_1 found it'])
  // call_1 and call_3 came back during the step at 100 s; call_2 during the one at 200 s.
  assert.deepEqual(
    graph.threads.map((thread) => `${thread.node} ${thread.slot}/${thread.slots} → ${thread.to === `s:cA@${at(100)}` ? '100' : thread.to === `s:cA@${at(200)}` ? '200' : thread.to}`),
    ['sa:call_1 0/3 → 100', 'sa:call_2 1/3 → 200', 'sa:call_3 2/3 → 100']
  )
  // `detail` expands every row of subagents too.
  assert.equal(buildGraph(snapshot, steps, { ...VIEW, detail: true }, at(700)).rows.filter((row) => row.kind === 'agent').length, 3)
})

test('subagents: a background one runs until its result comes back; a result not in the records is not a failure', () => {
  const running = agentRun([agent('call_1', at(31), null, { background: true })], true)
  const graph = buildGraph(running.snapshot, running.steps, { ...VIEW, expanded: ['cA', 'sg:call_1'] }, at(331))
  const row = graph.rows.find((item) => item.key === 'sa:call_1')!
  assert.deepEqual([row.status, row.meta], ['running', '运行中 5分00秒'])
  // The line goes on to the round's last row and carries the moving dots.
  assert.deepEqual(graph.threads.map((thread) => [thread.to, thread.back, thread.active]), [[`s:cA@${at(200)}`, false, true]])

  const lost = agentRun([agent('call_1', at(31), null, { state: 'lost', report: '' })])
  const ended = buildGraph(lost.snapshot, lost.steps, { ...VIEW, expanded: ['cA', 'sg:call_1'] }, at(700))
  const gone = ended.rows.find((item) => item.key === 'sa:call_1')!
  assert.deepEqual([gone.status, gone.meta, gone.detail?.note], ['idle', '结果不在最近的记录里', '结果不在最近的记录里'])
  assert.deepEqual(ended.threads.map((thread) => [thread.to, thread.back, thread.active]), [['sa:call_1', false, false]])
  assert.equal(ended.rows.find((item) => item.key === 'sg:call_1')!.status, 'idle')
})

test('subagent lines: a result back before the next step comes back at that step; lines that overlap take their own places', () => {
  const lines = [
    { lane: 'tA', from: 's1', node: 'a1', active: false, spawn: 0, end: 5, known: true },
    { lane: 'tA', from: 's2', node: 'a2', active: false, spawn: 1, end: 25, known: true },
    { lane: 'tA', from: 's3', node: 'a3', active: false, spawn: 2, end: 35, known: true }
  ]
  const steps = [{ ts: 0 }, { ts: 10 }, { ts: 20 }, { ts: 30 }]
  assert.deepEqual(
    placeThreads(lines, steps, ['s1', 's2', 's3', 's4'], 's4').map((thread) => `${thread.node}→${thread.to} ${thread.slot}/${thread.slots}`),
    // a1 came back during its own step: it comes back at the next one, where a2 leaves, so a2
    // takes another place. a2 comes back at s3, where a3 leaves: a3 takes the first place again.
    ['a1→s2 0/2', 'a2→s3 1/2', 'a3→s4 0/2']
  )
})

test('subagent lines: the layout forks at the step, carries the node, and comes back at the return step', () => {
  const { snapshot, steps } = agentRun([agent('call_1', at(31), at(150))])
  const graph = buildGraph(snapshot, steps, { ...VIEW, expanded: ['cA'] }, at(700))
  const lanes = graph.lanes
  const layouts = layoutRows(graph.rows, lanes, graph.runningLanes, graph.threads)
  const pieces = graph.rows.map((row, index) => `${row.key.split('@')[0]}${layouts[index].nodeSlot ? '*' : ''} ${layouts[index].threads.map((piece) => piece.type).join(',')}`)
  assert.deepEqual(pieces.slice(4, 8), ['s:cA fork', 'sg:call_1* through', 's:cA merge', 's:cA '])
})

test('subagent lines keep inside the gap to the next worker line, however many there are', () => {
  for (const gap of [8, 11, 14]) {
    for (const slots of [1, 2, 3, 6]) {
      const last = slotOffset(slots - 1, slots, gap)
      assert.ok(slotOffset(0, slots, gap) >= 3.5 && last <= gap - 1.5, `${gap}px, ${slots} lines: ${last}`)
    }
  }
  assert.equal(slotOffset(0, 1, 14), 6)
})
