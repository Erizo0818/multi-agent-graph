import { assert, test } from 'orca/testing'
import {
  isTransitional,
  matchDispatch,
  normalizeAgentEvent,
  REFRESH_DEBOUNCE_MS,
  REFRESH_GAP_IDLE_MS,
  REFRESH_GAP_LIVE_MS,
  dispatchDigest,
  refreshDelay,
  refreshGap,
  RUN_CHECK_MS,
  runCheckDue,
  trustedDigest,
  snapshotSignature,
  withAgentHints
} from './live'
import { dispatchStatus, POLL_GRACE_MS, stepsAreCurrent, type DispatchInfo, type RunSnapshot } from './model'

const SESSION_A = 'aaaaaaaa-1111-2222-3333-444444444444'
const SESSION_B = 'bbbbbbbb-1111-2222-3333-444444444444'

function dispatch(id: string, extra: Partial<DispatchInfo> = {}): DispatchInfo {
  return {
    id,
    taskId: `task_${id}`,
    status: 'dispatched',
    workerState: 'ready',
    activity: 'working',
    outcome: null,
    needsAction: false,
    dispatchedAt: 1_000,
    completedAt: null,
    retryOf: null,
    followUpOf: null,
    agent: 'antigravity',
    model: null,
    effort: null,
    paneKey: null,
    sessionId: null,
    root: '/work',
    progressNote: null,
    failure: null,
    reportSubject: null,
    workspace: null,
    ...extra
  }
}

function snapshotOf(dispatches: DispatchInfo[], fetchedAt = 5_000): RunSnapshot {
  return {
    run: { id: 'run_1', objective: 'Count', createdAt: 0, updatedAt: 0, legacy: false },
    tasks: dispatches.map((item) => ({ id: item.taskId, name: item.id, status: 'dispatched', deps: [], createdAt: 0, completedAt: null })),
    dispatches,
    fetchedAt,
    changedAt: 0
  }
}

test('an agent event keeps the fields the panel uses and drops the rest', () => {
  const event = normalizeAgentEvent({
    workspaceId: 'ws-1',
    paneKey: 'p1',
    terminalId: 't1',
    title: 'a private chat title',
    state: 'waiting',
    receivedAt: 42,
    sessionId: SESSION_A
  })
  assert.deepEqual(event, { paneKey: 'p1', sessionId: SESSION_A, terminalId: 't1', workspaceId: 'ws-1', state: 'waiting', receivedAt: 42 })
  assert.equal(normalizeAgentEvent({ paneKey: 'p1', state: 'sleeping' }), null)
  assert.equal(normalizeAgentEvent({ state: 'done' }), null)
  assert.equal(normalizeAgentEvent(null), null)
  assert.equal(normalizeAgentEvent({ workspaceId: null, paneKey: 'p1', state: 'done', receivedAt: 1 })?.sessionId, null)
})

test('an event is matched by pane key, by session id, or by a pane key that holds the session id', () => {
  const a = dispatch('a', { paneKey: `structured-agent-session-${SESSION_A}:x`, sessionId: SESSION_A })
  const b = dispatch('b', { sessionId: SESSION_B })
  const all = [a, b]
  assert.equal(matchDispatch(all, { paneKey: `structured-agent-session-${SESSION_A}:x`, sessionId: null })?.id, 'a')
  assert.equal(matchDispatch(all, { paneKey: 'other', sessionId: SESSION_B })?.id, 'b')
  assert.equal(matchDispatch(all, { paneKey: `structured-agent-session-${SESSION_B}:y`, sessionId: null })?.id, 'b')
  assert.equal(matchDispatch(all, { paneKey: 'other', sessionId: 'cccccccc-1111-2222-3333-444444444444' }), null)
  assert.equal(matchDispatch([dispatch('plain')], { paneKey: 'other', sessionId: null }), null)
})

test('a real chat worker matches by the session in its pane key, nothing else is equal', () => {
  // Seen on a live Run: the event's pane key ends differently from the dispatch's, and its
  // sessionId is the agent's own id, missing on the first event.
  const worker = dispatch('w', { paneKey: `structured-agent-session-${SESSION_A}:11111111-aaaa`, sessionId: SESSION_A })
  const pane = `structured-agent-session-${SESSION_A}:22222222-bbbb`
  assert.equal(matchDispatch([worker], { paneKey: pane, sessionId: null })?.id, 'w')
  assert.equal(matchDispatch([worker], { paneKey: pane, sessionId: 'dddddddd-1111-2222-3333-444444444444' })?.id, 'w')
  assert.equal(matchDispatch([worker], { paneKey: `structured-agent-session-${SESSION_B}:22222222-bbbb`, sessionId: null }), null)
})

test('a session that served two dispatches matches the running one, else the newest', () => {
  const first = dispatch('first', { sessionId: SESSION_A, status: 'completed', workerState: 'succeeded', dispatchedAt: 1_000 })
  const second = dispatch('second', { sessionId: SESSION_A, dispatchedAt: 2_000 })
  assert.equal(matchDispatch([first, second], { paneKey: 'p', sessionId: SESSION_A })?.id, 'second')
  const settled = { ...second, status: 'completed', workerState: 'succeeded' }
  assert.equal(matchDispatch([first, settled], { paneKey: 'p', sessionId: SESSION_A })?.id, 'second')
})

test('a newer agent state shows until the next read; done and settled dispatches are left alone', () => {
  const running = dispatch('a')
  const snapshot = snapshotOf([running], 5_000)
  const shown = (state: 'working' | 'blocked' | 'waiting' | 'done', receivedAt: number, from = snapshot) =>
    dispatchStatus(withAgentHints(from, { a: { state, receivedAt } }).dispatches[0])
  assert.equal(shown('waiting', 6_000), 'waiting')
  assert.equal(shown('blocked', 6_000), 'blocked')
  // Older than the read: the read already knows better.
  assert.equal(shown('waiting', 4_000), 'running')
  // The turn ended, but only a read says how the dispatch ended.
  assert.equal(shown('done', 6_000), 'running')
  // A read that carries no activity is filled in, whatever its age.
  assert.equal(shown('waiting', 4_000, snapshotOf([dispatch('a', { activity: 'unknown' })], 5_000)), 'waiting')
  const settled = snapshotOf([dispatch('a', { status: 'completed', workerState: 'succeeded' })], 5_000)
  assert.equal(shown('waiting', 6_000, settled), 'done')
  assert.equal(withAgentHints(snapshot, {}), snapshot)
  assert.equal(withAgentHints(snapshot, { other: { state: 'blocked', receivedAt: 9_000 } }), snapshot)
})

test('a dispatch that was just created is read again; a running or settled one is not', () => {
  assert.equal(isTransitional({ status: 'pending', workerState: 'starting' }), true)
  assert.equal(isTransitional({ status: 'dispatched', workerState: 'starting' }), true)
  assert.equal(isTransitional({ status: 'pending', workerState: 'ready' }), true)
  assert.equal(isTransitional({ status: 'dispatched', workerState: 'ready' }), false)
  assert.equal(isTransitional({ status: 'completed', workerState: 'succeeded' }), false)
  assert.equal(isTransitional({ status: 'pending', workerState: 'failed' }), false)
})

test('reads are debounced and keep a gap, and the last event of a burst is still read', () => {
  // Nothing was read for a long time: only the debounce applies.
  assert.equal(refreshDelay(100_000, 0, 1_000), REFRESH_DEBOUNCE_MS)
  // A read started 300 ms ago: wait out the rest of the gap.
  assert.equal(refreshDelay(100_300, 100_000, 1_000), 700)
  assert.equal(refreshDelay(100_300, 100_000, 5_000), 4_700)
  // The gap has almost passed: the debounce is the floor.
  assert.equal(refreshDelay(100_900, 100_000, 1_000), REFRESH_DEBOUNCE_MS)
})

test('event reads keep the short gap while a worker runs or the Run just changed', () => {
  const now = 10 * POLL_GRACE_MS
  const quiet = { liveDispatches: 0, liveTasks: 0, lastEventAt: now - POLL_GRACE_MS - 1 }
  assert.equal(refreshGap(null, now), REFRESH_GAP_IDLE_MS)
  assert.equal(refreshGap(quiet, now), REFRESH_GAP_IDLE_MS)
  assert.equal(refreshGap({ ...quiet, liveDispatches: 1 }, now), REFRESH_GAP_LIVE_MS)
  // Open tasks alone do not: an abandoned Run keeps them for ever.
  assert.equal(refreshGap({ ...quiet, liveTasks: 1 }, now), REFRESH_GAP_IDLE_MS)
  // The coordinator may add a round right after one ends.
  assert.equal(refreshGap({ ...quiet, lastEventAt: now - 1_000 }, now), REFRESH_GAP_LIVE_MS)
})

test('a finished Run is kept only while its dispatches are the same; a resumed one is read in full', () => {
  const done = { status: 'completed', workerState: 'succeeded' }
  const a = dispatch('a', done)
  const b = dispatch('b', done)
  const kept = trustedDigest(snapshotOf([a, b], 5_000))
  assert.equal(kept, dispatchDigest([b, a]))
  // The coordinator dispatched once more, or a dispatch changed state: the digest differs.
  assert.notEqual(kept, dispatchDigest([a, b, dispatch('d', { status: 'dispatched', workerState: 'ready' })]))
  assert.notEqual(kept, dispatchDigest([a, { ...b, workerState: 'failed' }]))
  assert.notEqual(kept, dispatchDigest([a]))
  // A copy with a running dispatch, or with none, is never kept on a digest.
  assert.equal(trustedDigest(snapshotOf([a, dispatch('c')], 5_000)), null)
  assert.equal(trustedDigest(snapshotOf([], 5_000)), null)
  assert.equal(trustedDigest(null), null)
  // A copy kept before dispatches had a workspace is read once in full.
  const { workspace: _, ...old } = a
  assert.equal(trustedDigest(snapshotOf([old, b], 5_000)), null)
})

test('a Run with nothing running is checked again once a minute', () => {
  assert.equal(runCheckDue(1_000_000, 1_000_000 - RUN_CHECK_MS), true)
  assert.equal(runCheckDue(1_000_000, 1_000_000 - RUN_CHECK_MS + 1), false)
  assert.equal(runCheckDue(1_000_000, 0), true)
})

test('the signature changes with what the graph shows, not with when it was read', () => {
  const before = snapshotOf([dispatch('a')], 5_000)
  assert.equal(snapshotSignature(before), snapshotSignature({ ...before, fetchedAt: 9_000, changedAt: 7 }))
  assert.ok(snapshotSignature(before) !== snapshotSignature(snapshotOf([dispatch('a', { activity: 'waiting' })])))
  assert.ok(snapshotSignature(before) !== snapshotSignature(snapshotOf([dispatch('a'), dispatch('b')])))
  assert.equal(snapshotSignature(null), '')
})

test('steps kept before steps named their subagents are read again once', () => {
  const step = { ts: 1, end: 1, kind: 'step' as const, label: { key: 'think' as const }, mono: false, think: '', text: '', tools: [], toolCount: 0 }
  const result = { dispatchId: 'a', source: 'transcript' as const, steps: [{ ...step, agents: [] }], truncated: false, messageCount: 1, final: true, fetchedAt: 0 }
  assert.equal(stepsAreCurrent(result), true)
  assert.equal(stepsAreCurrent({ ...result, steps: [step] }), false)
  assert.equal(stepsAreCurrent({ ...result, source: 'terminal', steps: [] }), true)
})
