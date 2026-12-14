import { assert, test } from 'orca/testing'
import { dispatchStatus, isDispatchSettled } from './model'
import { compactMessage, isCliId, listSignature, mergeMessages, normalizeDispatch, normalizeRun, normalizeTask, reportSubject, subagentCallIds } from './normalize'
import { normalizeView, toggled } from './view'

test('tasks: deps and result are JSON text, times are UTC', () => {
  const raw = {
    id: 'task_2',
    display_name: '复核 D：复核改动',
    status: 'completed',
    deps: '["task_a","task_b"]',
    result: '{"outcome":"succeeded","subject":"没有问题"}',
    created_at: '2026-12-13 20:51:11',
    completed_at: '2026-12-13T20:54:05.594Z'
  }
  assert.deepEqual(normalizeTask(raw), {
    id: 'task_2',
    name: '复核 D：复核改动',
    status: 'completed',
    deps: ['task_a', 'task_b'],
    createdAt: Date.UTC(2026, 11, 13, 20, 51, 11),
    completedAt: Date.UTC(2026, 11, 13, 20, 54, 5, 594)
  })
  assert.equal(reportSubject(raw), '没有问题')
  assert.equal(reportSubject({ result: null }), null)
  assert.deepEqual(normalizeTask({ id: 't', deps: 'not json' }).deps, [])
})

test('runs: the legacy Run and a missing objective do not break', () => {
  assert.deepEqual(normalizeRun({ id: 'run_legacy_local', objective: 'Legacy', legacy: 1, created_at: '2026-12-08T06:39:27Z' }), {
    id: 'run_legacy_local',
    objective: 'Legacy',
    createdAt: Date.UTC(2026, 11, 8, 6, 39, 27),
    updatedAt: null,
    legacy: true
  })
  assert.equal(normalizeRun({ id: 'run_x' }).objective, 'run_x')
})

const ROW = {
  dispatchId: 'ctx_1',
  taskId: 'task_1',
  workerState: 'succeeded',
  dispatchStatus: 'completed',
  projection: { stage: { activity: 'unknown' }, outcome: 'succeeded', attention: { requiresAction: false } }
}
const SHOW = {
  dispatch: {
    id: 'ctx_1',
    status: 'completed',
    dispatchedAt: '2026-12-13 20:44:14',
    completedAt: '2026-12-13T20:48:25.401Z',
    retryOfDispatchId: null,
    followUpOf: null,
    lastFailure: null
  },
  worker: { worktreeId: 'wt1::/work/app', startOptions: { agent: 'antigravity' } }
}

test('dispatches: the list row gives the states, worker-show gives the times', () => {
  const dispatch = normalizeDispatch(ROW, SHOW, 'report')
  assert.equal(dispatch.dispatchedAt, Date.UTC(2026, 11, 13, 20, 44, 14))
  assert.equal(dispatch.completedAt, Date.UTC(2026, 11, 13, 20, 48, 25, 401))
  assert.equal(dispatch.root, '/work/app')
  assert.deepEqual(normalizeDispatch({ ...ROW, projection: { workspace: { id: 'proj-a::/work/b' }, host: { kind: 'local', id: 'local' } } }, SHOW).workspace, {
    id: 'proj-a::/work/b',
    host: 'local'
  })
  // A row with no workspace: the worker's worktree, on an unnamed host.
  assert.deepEqual(normalizeDispatch({ ...ROW, projection: {} }, SHOW).workspace, { id: 'wt1::/work/app', host: null })
  assert.equal(dispatch.agent, 'antigravity')
  assert.equal(dispatch.model, null)
  assert.equal(dispatch.effort, null)
  // What the worker ran with wins over what was asked for; an older dispatch has only the request.
  const launch = (value: Record<string, unknown>) => normalizeDispatch(ROW, { worker: { startOptions: { agent: 'codex', launch: value } } })
  const ran = launch({ requested: { agent: 'codex', model: null, effort: null }, effective: { agent: 'codex', model: 'gpt-5', effort: 'high' } })
  assert.deepEqual([ran.agent, ran.model, ran.effort], ['codex', 'gpt-5', 'high'])
  const asked = launch({ requested: { agent: 'claude', model: 'opus', effort: 'max' }, effective: { agent: null, model: null, effort: null } })
  assert.deepEqual([asked.agent, asked.model, asked.effort], ['codex', 'opus', 'max'])
  assert.equal(dispatch.reportSubject, 'report')
  assert.equal(isDispatchSettled(dispatch), true)
  assert.equal(dispatchStatus(dispatch), 'done')
})

test('dispatches: a row that is newer than its worker-show still reads as settled', () => {
  const stale = { ...SHOW, dispatch: { ...SHOW.dispatch, status: 'dispatched', completedAt: null }, worker: { ...SHOW.worker, updatedAt: '2026-12-13T20:48:26Z' } }
  const dispatch = normalizeDispatch(ROW, stale)
  assert.equal(dispatch.status, 'completed')
  assert.equal(dispatch.completedAt, Date.UTC(2026, 11, 13, 20, 48, 26))
})

test('dispatches: statuses while running and after a failure', () => {
  const running = { ...ROW, workerState: 'ready', dispatchStatus: 'dispatched' }
  const withActivity = (activity: string, requiresAction = false) =>
    dispatchStatus(normalizeDispatch({ ...running, projection: { stage: { activity }, attention: { requiresAction } } }, undefined))
  assert.equal(withActivity('working'), 'running')
  assert.equal(withActivity('unknown'), 'running')
  assert.equal(withActivity('blocked'), 'blocked')
  assert.equal(withActivity('working', true), 'blocked')
  const starting = { ...ROW, workerState: 'starting', dispatchStatus: 'pending' }
  const flagged = { stage: { activity: 'unknown' }, attention: { requiresAction: true } }
  assert.equal(dispatchStatus(normalizeDispatch({ ...starting, projection: flagged }, undefined)), 'running')
  assert.equal(dispatchStatus(normalizeDispatch({ ...starting, workerState: 'start_unknown', projection: flagged }, undefined)), 'blocked')
  assert.equal(withActivity('waiting'), 'waiting')
  assert.equal(withActivity('done'), 'idle')
  const failed = normalizeDispatch({ ...ROW, workerState: 'failed', dispatchStatus: 'failed' }, { dispatch: { lastFailure: { message: 'agent exited' } } })
  assert.equal(dispatchStatus(failed), 'failed')
  assert.equal(failed.failure, 'agent exited')
  assert.equal(dispatchStatus(normalizeDispatch({ ...ROW, workerState: 'failed', dispatchStatus: 'circuit_broken' }, undefined)), 'failed')
  assert.equal(dispatchStatus(normalizeDispatch({ ...ROW, workerState: 'stopped', dispatchStatus: 'failed' }, undefined)), 'cancelled')
  // A follow-up reference may be an id or an object that carries one.
  assert.equal(normalizeDispatch(ROW, { dispatch: { followUpOf: { dispatchId: 'ctx_0' } } }).followUpOf, 'ctx_0')
  assert.equal(normalizeDispatch(ROW, { dispatch: { followUpOf: 'ctx_0' } }).followUpOf, 'ctx_0')
})

test('dispatches: the pane key and session id of a chat worker', () => {
  const session = '11111111-2222-3333-4444-555555555555'
  const fromShow = normalizeDispatch(ROW, { dispatch: { assigneePaneKey: `structured-agent-session-${session}:aaaa` } })
  assert.equal(fromShow.paneKey, `structured-agent-session-${session}:aaaa`)
  assert.equal(fromShow.sessionId, session)
  // The list row alone names the session, before `worker-show` was read.
  const fromRow = normalizeDispatch({ ...ROW, resource: { endpointIncarnation: `structured:${session}` } }, undefined)
  assert.equal(fromRow.paneKey, null)
  assert.equal(fromRow.sessionId, session)
  const terminal = normalizeDispatch(ROW, { dispatch: { assigneePaneKey: 'tab-1:pane-2' } })
  assert.equal(terminal.paneKey, 'tab-1:pane-2')
  assert.equal(terminal.sessionId, null)
})

test('the list signature changes with the states only', () => {
  assert.equal(listSignature(ROW), 'succeeded|completed')
  assert.equal(listSignature({ ...ROW, projection: { liveness: { observedAt: 1 } } }), listSignature(ROW))
  assert.ok(listSignature({ ...ROW, workerState: 'ready', dispatchStatus: 'dispatched' }) !== listSignature(ROW))
})

test('transcript messages: tool output is dropped, long text is clipped, reads are merged by id', () => {
  const message = compactMessage({
    id: 'm1',
    timestamp: 5,
    role: 'assistant',
    blocks: [
      { type: 'tool-call', name: 'execute', input: { command: 'x'.repeat(9000) }, state: 'completed', callId: 'c' },
      { type: 'tool-result', output: 'huge', callId: 'c' },
      { type: 'text', text: 'ok' }
    ],
    from: { orchestration: { message: 'task', dispatchId: 'ctx_1', runId: 'run_1' } }
  })
  assert.deepEqual(message.blocks?.map((block) => block.type), ['tool-call', 'text'])
  assert.equal((message.blocks?.[0].input as { command: string }).command.length, 4000)
  assert.deepEqual(message.from, { orchestration: { message: 'task', dispatchId: 'ctx_1' } })
  const older = [1, 2, 3].map((n) => compactMessage({ id: `m${n}`, timestamp: n, role: 'assistant', blocks: [] }))
  const newer = [3, 4].map((n) => compactMessage({ id: `m${n}`, timestamp: n, role: 'assistant', blocks: [] }))
  assert.deepEqual(mergeMessages(older, newer).map((item) => item.id), ['m1', 'm2', 'm3', 'm4'])
})

test('the stored view is cleaned up', () => {
  assert.deepEqual(normalizeView(null), { runId: null, hidden: [], expanded: [], open: [], detail: false, project: 'current', menu: null, live: 'events', debug: false, lang: 'auto', dir: 'down', rev: 0 })
  const view = normalizeView({ runId: 'run_1', hidden: ['a', 'a', 3], detail: 'yes', scrollTop: 120.6, menu: 'workers', live: 'poll', debug: true, lang: 'en', dir: 'up', rev: 7, extra: true })
  assert.deepEqual(view, { runId: 'run_1', hidden: ['a'], expanded: [], open: [], detail: false, project: 'current', menu: 'workers', live: 'poll', debug: true, lang: 'en', dir: 'up', rev: 7 })
  // Why: a scroll position saved by the top-down layout means another place now, so it is dropped.
  assert.ok(!('scrollTop' in view))
  assert.equal(normalizeView({ live: 'other' }).live, 'events')
  assert.equal(normalizeView({ debug: 'yes' }).debug, false)
  assert.equal(normalizeView({ lang: 'zh' }).lang, 'zh')
  assert.equal(normalizeView({ lang: 'fr' }).lang, 'auto')
  // A view stored before the direction could be chosen, or with a value that is not one, runs down.
  assert.equal(normalizeView({ lang: 'zh' }).dir, 'down')
  assert.equal(normalizeView({ dir: 'sideways' }).dir, 'down')
  assert.equal(normalizeView({ dir: 'down' }).dir, 'down')
  assert.deepEqual(toggled(['a', 'b'], 'a'), ['b'])
  assert.deepEqual(toggled(['b'], 'a'), ['b', 'a'])
})

test('ids for the CLI: plain ids pass, anything that reads as an option does not', () => {
  assert.equal(isCliId('run_0123456789ab'), true)
  assert.equal(isCliId('ctx_ba9876543210'), true)
  assert.equal(isCliId('task.1:a-b'), true)
  assert.equal(isCliId('--help'), false)
  assert.equal(isCliId('-x'), false)
  assert.equal(isCliId(''), false)
  assert.equal(isCliId('a b'), false)
  assert.equal(isCliId('a'.repeat(129)), false)
  assert.equal(isCliId(42), false)
})

test('transcript messages: the output of a subagent call, Orca\'s subagent blocks and the mark of a child\'s message are kept', () => {
  const raw = [
    {
      id: 'm1',
      timestamp: 5,
      role: 'assistant',
      blocks: [
        { type: 'tool-call', name: 'Agent', input: { description: 'Review', subagent_type: 'Explore' }, state: 'completed', callId: 'toolu_1', durationMs: 900 },
        { type: 'tool-result', output: 'The report.', callId: 'toolu_1', isError: false },
        { type: 'tool-call', name: 'Bash', input: { command: 'ls' }, state: 'completed', callId: 'toolu_2' },
        { type: 'tool-result', output: 'a lot of listing', callId: 'toolu_2', isError: false }
      ]
    },
    {
      id: 'm2',
      timestamp: 6,
      role: 'system',
      blocks: [{ type: 'subagent', id: 'a1', label: 'Review', state: 'completed', run: 'toolu_1', groupId: 'g', startedAt: 5, settledAt: 905, tokens: 12, model: 'm', lastMessage: 'The report.' }]
    },
    { id: 'm3', timestamp: 7, role: 'assistant', agentId: 'a1', providerParentRef: 'toolu_1', blocks: [{ type: 'text', text: 'child work' }] }
  ]
  const keep = subagentCallIds(raw)
  assert.deepEqual([...keep], ['toolu_1'])
  const [call, row, child] = raw.map((message) => compactMessage(message, keep))
  assert.deepEqual(call.blocks, [
    { type: 'tool-call', name: 'Agent', state: 'completed', callId: 'toolu_1', durationMs: 900, input: { description: 'Review', subagent_type: 'Explore' } },
    { type: 'tool-result', callId: 'toolu_1', isError: false, output: 'The report.' },
    { type: 'tool-call', name: 'Bash', state: 'completed', callId: 'toolu_2', input: { command: 'ls' } }
  ])
  assert.deepEqual(row.blocks, [{ type: 'subagent', agent: { id: 'a1', label: 'Review', state: 'completed', run: 'toolu_1', startedAt: 5, settledAt: 905, lastMessage: 'The report.' } }])
  assert.equal(child.agentId, 'a1')
  assert.equal(compactMessage(raw[0]).blocks?.some((block) => block.type === 'tool-result'), false)
})

test('transcript messages: a later read of a subagent block replaces the one kept from an earlier read', () => {
  const block = (state: string, lastMessage?: string) => ({ id: 'sys-1', timestamp: 6, role: 'system', blocks: [{ type: 'subagent', id: 'a1', state, run: 'toolu_1', ...(lastMessage ? { lastMessage } : {}) }] })
  const kept = [compactMessage({ id: 'm1', timestamp: 5, role: 'assistant', blocks: [] }), compactMessage(block('working'))]
  const merged = mergeMessages(kept, [compactMessage(block('completed', 'The report.'))])
  assert.deepEqual(merged.map((message) => message.blocks?.[0]?.agent?.state ?? message.id), ['m1', 'completed'])
  assert.equal(merged[1].blocks?.[0]?.agent?.lastMessage, 'The report.')
})
