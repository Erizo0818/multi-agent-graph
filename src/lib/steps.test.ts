import { assert, test } from 'orca/testing'
import { isTruncated, messagesOfDispatch, splitSteps, type SubagentEntry, type TranscriptMessage } from './steps'

const ROOT = '/work/app'
let clock = 1_000

function user(dispatchId?: string, message = 'task'): TranscriptMessage {
  clock += 1_000
  return {
    id: `u${clock}`,
    timestamp: clock,
    role: 'user',
    blocks: [{ type: 'text', text: 'You are a dispatched worker.' }],
    from: dispatchId ? { orchestration: { message, dispatchId } } : null
  }
}

function reasoning(text: string): TranscriptMessage {
  clock += 1_000
  return { id: `r${clock}`, timestamp: clock, role: 'reasoning', blocks: [{ type: 'text', text }] }
}

function call(name: string, input: unknown, state = 'completed'): TranscriptMessage {
  clock += 1_000
  return {
    id: `c${clock}`,
    timestamp: clock,
    role: 'assistant',
    blocks: [
      { type: 'tool-call', name, input, state },
      { type: 'tool-result' }
    ]
  }
}

function reply(text: string): TranscriptMessage {
  clock += 1_000
  return { id: `a${clock}`, timestamp: clock, role: 'assistant', blocks: [{ type: 'text', text }] }
}

test('a step is one reasoning message plus what follows it', () => {
  const messages = [
    user('ctx_1'),
    reasoning('Check the diff first. Then read the files.'),
    call('execute', { command: `git diff --stat -- ${ROOT}/docs/` }),
    reasoning('Read two files.'),
    call('read_file', { file_path: `${ROOT}/docs/a.md` }),
    call('read_file', { file_path: `${ROOT}/docs/b.md`, StartLine: 1, EndLine: 30 }),
    reasoning('Done.'),
    reply('All good.')
  ]
  const steps = splitSteps(messages, { root: ROOT })
  assert.deepEqual(
    steps.map((step) => [step.kind, step.label, step.toolCount]),
    [
      ['task', { key: 'task' }, 0],
      ['step', { key: 'raw', text: 'git diff --stat -- docs/' }, 1],
      ['step', { key: 'readFiles', count: 2 }, 2],
      ['step', { key: 'reply' }, 0]
    ]
  )
  assert.equal(steps[1].mono, true)
  assert.equal(steps[1].think, 'Check the diff first.')
  assert.equal(steps[1].ts, messages[1].timestamp)
  assert.equal(steps[1].end, messages[2].timestamp)
  assert.deepEqual(steps[2].tools, [
    { name: 'read_file', arg: 'docs/a.md', failed: false },
    { name: 'read_file', arg: 'docs/b.md', failed: false }
  ])
  assert.equal(steps[3].text, 'All good.')
})

test('labels: single read, mixed tools, several commands, report, saved output', () => {
  const steps = splitSteps(
    [
      reasoning('one'),
      call('read_file', { file_path: '/elsewhere/notes/AGENTS.md' }),
      reasoning('two'),
      call('read_file', { file_path: `${ROOT}/a.md` }),
      call('execute', { command: 'ls' }),
      call('execute', { command: 'pwd' }),
      reasoning('three'),
      call('execute', { command: 'rg -n foo docs/' }),
      call('execute', { command: 'rg -n bar docs/' }),
      reasoning('four'),
      call('execute', { command: 'orca orchestration send --type worker_done --subject done' }),
      reasoning('five'),
      call('read_file', { file_path: '/Users/x/agy-sessions/abc/brain/def/.system_generated/steps/6/output.txt' }),
      reasoning('six'),
      // Orca cut this command before its `orca orchestration send`.
      call('execute', { command: 'cd docs && body="$(cat <<\'EOF\'\nall files checked\n… (truncated)' }),
      reasoning('seven'),
      call('execute', { command: "BODY='checked all 11 files, one problem found\n… (truncated)" }),
      reasoning('eight'),
      // Shown whole and without a `send`: not a report.
      call('execute', { command: 'note="$(cat <<\'EOF\'\nhello\nEOF\n)"; echo "$note"' }),
      reasoning('nine'),
      // Cut short, but the assignment is a plain setting in front of a command.
      call('execute', { command: 'NODE_ENV=production node build.js --all … (truncated)' }),
      reasoning('ten'),
      call('execute', { command: 'body_count=3; echo "$(cat notes.txt)"' })
    ],
    { root: ROOT }
  )
  assert.deepEqual(
    steps.map((step) => step.label),
    [
      { key: 'read', file: 'AGENTS.md' },
      { key: 'raw', text: 'read_file ×1 · execute ×2' },
      { key: 'commands', first: 'rg -n foo docs/', count: 2 },
      { key: 'report' },
      { key: 'readSaved' },
      { key: 'report' },
      { key: 'report' },
      { key: 'raw', text: 'note="$(cat <<\'EOF\' hello EOF )"; echo "$note"' },
      { key: 'raw', text: 'NODE_ENV=production node build.js --all … (truncated)' },
      { key: 'raw', text: 'body_count=3; echo "$(cat notes.txt)"' }
    ]
  )
  assert.equal(steps[0].tools[0].arg, 'AGENTS.md')
  // The saved output is a mark, not a text: the words for it are chosen where it is drawn.
  assert.deepEqual(steps[4].tools, [{ name: 'read_file', arg: '', failed: false, saved: true }])
})

test('the texts of several messages in one step are kept apart', () => {
  const steps = splitSteps([user('ctx_1'), reply('Three commands first.'), call('shell', { command: 'ls' }), reply('All three ended.'), reply('Asking now.')])
  assert.equal(steps[1].text, 'Three commands first. All three ended. Asking now.')
})

test('a command inside a shell wrapper is shown without the wrapper', () => {
  const shell = (command: string, state?: string): TranscriptMessage => call('shell', { command, cwd: ROOT }, state)
  const steps = splitSteps(
    [
      user('ctx_1'),
      shell("/bin/zsh -lc 'sleep 20'"),
      shell("/bin/zsh -lc 'sleep 20'", 'failed'),
      user('ctx_1', 'mail-notice'),
      shell(`/bin/zsh -lc 'wc -l ${ROOT}/README.md'`),
      user('ctx_1', 'mail-notice'),
      shell('/bin/zsh -lc \'orca orchestration ask --question "digits or words"\''),
      user('ctx_1', 'mail-notice'),
      shell('/bin/zsh -lc \'orca orchestration send --type worker_done --subject "D done" --body "67 lines"\''),
      user('ctx_1', 'mail-notice'),
      // Orca cut this one before the closing quote and before its `send`.
      shell("/bin/zsh -lc 'body=\"$(cat notes.txt)\"; printf done\n… (truncated)"),
      user('ctx_1', 'mail-notice'),
      shell('bash -lc "echo \\"it\'s $HOME\\" \\$USER"'),
      user('ctx_1', 'mail-notice'),
      shell("sh -c 'echo '\\''quoted'\\'''"),
      user('ctx_1', 'mail-notice'),
      // Not one quoted command: left as it is.
      shell("zsh -lc 'echo one' two"),
      user('ctx_1', 'mail-notice'),
      shell('zsh scripts/build.zsh -c release')
    ],
    { root: ROOT }
  )
  assert.deepEqual(
    steps.filter((step) => step.kind === 'step').map((step) => step.label),
    [
      { key: 'commands', first: 'sleep 20', count: 2 },
      { key: 'raw', text: 'wc -l README.md' },
      { key: 'ask' },
      { key: 'report' },
      { key: 'report' },
      { key: 'raw', text: 'echo "it\'s $HOME" $USER' },
      { key: 'raw', text: "echo 'quoted'" },
      { key: 'raw', text: "zsh -lc 'echo one' two" },
      { key: 'raw', text: 'zsh scripts/build.zsh -c release' }
    ]
  )
  assert.deepEqual(steps[1].tools, [
    { name: 'shell', arg: 'sleep 20', failed: false },
    { name: 'shell', arg: 'sleep 20', failed: true }
  ])
})

test('a command inside the script of an exec tool is read as a command', () => {
  const exec = (script: string): TranscriptMessage => call('exec', script)
  const result: TranscriptMessage = { id: 'tool-result', timestamp: 0, role: 'tool', blocks: [{ type: 'tool-result' }] }
  const steps = splitSteps(
    [
      user(),
      exec('// @exec: {"yield_time_ms": 65000}\ntext(await tools.exec_command({cmd:"sleep 20",yield_time_ms:60000}))\n'),
      result,
      exec(`text(await tools.exec_command({cmd:"wc -l ${ROOT}/package.json"}))\n`),
      result,
      exec(
        '// @exec: {"yield_time_ms": 65000}\n' +
          "text(await tools.exec_command({cmd:'orca orchestration send --type worker_done --subject \"G done\" --body \"26 lines\"',yield_time_ms:60000}))\n"
      ),
      user(undefined, 'mail-notice'),
      exec('text(await tools.exec_command({ "cmd": "printf \\"a\\\\tb\\" | wc -c" }))'),
      user(undefined, 'mail-notice'),
      exec('text(await tools.exec_command({cmd:`echo one`}))\ntext(await tools.exec_command({cmd:"echo two"}))'),
      user(undefined, 'mail-notice'),
      // Orca cut this script inside the command, before its `send`.
      exec('text(await tools.exec_command({cmd:"BODY=\'all 11 files checked\n… (truncated)'),
      user(undefined, 'mail-notice'),
      // A script without a command stays what it is.
      exec('text(await tools.read_notes({topic:"layout"}))')
    ],
    { root: ROOT }
  )
  assert.deepEqual(
    steps.filter((step) => step.kind === 'step').map((step) => step.label),
    [
      { key: 'report' },
      { key: 'raw', text: 'printf "a\\tb" | wc -c' },
      { key: 'raw', text: 'echo one ; echo two' },
      { key: 'report' },
      { key: 'raw', text: 'text(await tools.read_notes({topic:"layout"}))' }
    ]
  )
  assert.deepEqual(
    steps[1].tools.map((tool) => tool.arg),
    ['sleep 20', 'wc -l package.json', 'orca orchestration send --type worker_done --subject "G done" --body "26 lines"']
  )
  assert.equal(steps[1].toolCount, 3)
  assert.equal(steps[3].mono, true)
  assert.equal(steps[steps.length - 1].mono, false)
})

test('only the first tool calls are kept, the count is exact, failures are marked', () => {
  const messages = [reasoning('many')]
  for (let index = 0; index < 9; index += 1) messages.push(call('execute', { command: `echo ${index}` }, index === 2 ? 'failed' : 'completed'))
  const [step] = splitSteps(messages)
  assert.equal(step.toolCount, 9)
  assert.equal(step.tools.length, 6)
  assert.equal(step.tools[2].failed, true)
})

test('long arguments are clipped and whitespace is folded', () => {
  const [step] = splitSteps([reasoning('x'), call('execute', { command: `echo ${'a'.repeat(200)}\n  && true` })])
  assert.equal(step.tools[0].arg.length, 93)
  assert.ok(step.tools[0].arg.endsWith('…'))
  assert.ok(step.label.key === 'raw' && !step.label.text.includes('\n'))
})

test('a transcript that does not start with the user message is truncated', () => {
  const tail = [call('execute', { command: 'ls' }), reasoning('next'), call('execute', { command: 'pwd' })]
  assert.equal(isTruncated(tail), true)
  assert.equal(isTruncated([user('ctx_1'), ...tail]), false)
  assert.equal(isTruncated([]), false)
  // The leading messages without a reasoning message still form a step.
  assert.deepEqual(splitSteps(tail).map((step) => step.label), [{ key: 'raw', text: 'ls' }, { key: 'raw', text: 'pwd' }])
})

test('a session that served two dispatches is cut at the user message of each', () => {
  const first = [user('ctx_1'), reasoning('a'), call('execute', { command: 'one' })]
  const second = [user('ctx_2'), reasoning('b'), call('execute', { command: 'two' })]
  const all = [...first, ...second]
  assert.deepEqual(messagesOfDispatch(all, 'ctx_1'), first)
  assert.deepEqual(messagesOfDispatch(all, 'ctx_2'), second)
  // A window that starts inside the first dispatch.
  assert.deepEqual(messagesOfDispatch(all.slice(1), 'ctx_1'), first.slice(1))
  assert.deepEqual(messagesOfDispatch(all, null), all)
})

test('a later user message without a task marker is a message, not the task', () => {
  const steps = splitSteps([user('ctx_1'), reasoning('a'), user('ctx_1', 'reply')])
  assert.deepEqual(steps.map((step) => step.label.key), ['task', 'think', 'message'])
})

// ---- subagents (synthetic transcripts in the shape that Orca's structured journal serves) ----

function spawn(callId: string, name: string, input: unknown, result: { output: string; isError?: boolean } | null, state = 'completed', durationMs?: number): TranscriptMessage {
  clock += 1_000
  return {
    id: `c${clock}`,
    timestamp: clock,
    role: 'assistant',
    blocks: [
      { type: 'tool-call', name, input, state, callId, ...(durationMs === undefined ? {} : { durationMs }) },
      ...(result ? [{ type: 'tool-result', callId, output: result.output, isError: result.isError === true }] : [])
    ]
  }
}

function row(agent: SubagentEntry): TranscriptMessage {
  clock += 1
  return { id: `sys-${agent.id}`, timestamp: clock, role: 'system', blocks: [{ type: 'text', text: 'Kicked off subagent' }, { type: 'subagent', agent }] }
}

function childCall(agentId: string, name: string, input: unknown): TranscriptMessage {
  return { ...call(name, input), agentId }
}

test('subagents: a Claude Agent call is one, with its description, type and report; its own calls are not the worker steps', () => {
  clock = 1_000
  const messages = [
    user('ctx_1'),
    reasoning('Split the review.'),
    spawn('toolu_1', 'Agent', { description: 'Review the API', subagent_type: 'Explore', prompt: 'Look at src/api.' }, { output: '[Subagent hand-back]\n  The API has 3 routes.\n  None is tested.' }, 'completed', 95_000),
    childCall('agent-1', 'Bash', { command: 'rg -n route src/api' }),
    childCall('agent-1', 'Read', { file_path: `${ROOT}/src/api/index.ts` }),
    spawn('toolu_2', 'Task', { description: 'Old name, same thing' }, { output: 'Done.' }),
    reasoning('Write the summary.'),
    reply('Both are back.')
  ]
  const steps = splitSteps(messages, { root: ROOT })
  assert.deepEqual(steps.map((step) => [step.toolCount, step.agents?.length]), [[0, 0], [2, 2], [0, 0]])
  const [first, second] = steps[1].agents!
  assert.deepEqual(first, { id: 'toolu_1', ts: 4_000, end: 99_000, description: 'Review the API', type: 'Explore', background: false, state: 'done', report: 'The API has 3 routes.\nNone is tested.' })
  // Without a duration, the result came back before the next message of the worker.
  assert.deepEqual([second.id, second.type, second.state, second.end, second.report], ['toolu_2', null, 'done', 8_000, 'Done.'])
  // The other tool calls of the step are shown as before.
  assert.deepEqual(steps[1].tools.map((tool) => tool.name), ['Agent', 'Task'])
})

test('subagents: Orca\'s subagent block gives the state, the times and the result; a background one runs until it settles', () => {
  clock = 1_000
  const start = [user('ctx_1'), reasoning('Watch the build.'), spawn('toolu_9', 'Agent', { description: 'Watch the build', run_in_background: true }, { output: 'Async agent launched successfully. agentId: a9' })]
  const running = [...start, row({ id: 'a9', label: 'Watch the build', state: 'working', startedAt: 4_000, run: 'toolu_9', background: true })]
  const [live] = splitSteps(running, {})[1].agents!
  assert.deepEqual([live.state, live.background, live.end, live.ts], ['running', true, null, 4_000])

  const settled = [...start, row({ id: 'a9', label: 'Watch the build', state: 'completed', startedAt: 4_000, settledAt: 64_000, run: 'toolu_9', background: true, lastMessage: 'The build passed.' })]
  const [done] = splitSteps(settled, { ended: true })[1].agents!
  assert.deepEqual([done.state, done.end, done.report], ['done', 64_000, 'The build passed.'])

  // The worker ended and its last read still shows it running: the result is not in the records.
  const [lost] = splitSteps(running, { ended: true })[1].agents!
  assert.deepEqual([lost.state, lost.end, lost.report], ['lost', null, ''])
  // Orca's note that the subagent started is not a step.
  assert.equal(splitSteps(settled, {}).length, 2)

  const stopped = [...start, row({ id: 'a9', state: 'stopped', startedAt: 4_000, settledAt: 9_000, run: 'toolu_9' })]
  assert.deepEqual(splitSteps(stopped, {})[1].agents!.map((agent) => [agent.state, agent.end]), [['stopped', 9_000]])
})

test('subagents: a Codex spawn_agent is one; its child is paired by id, or by a wait_agent that waited for it alone', () => {
  clock = 1_000
  const spawned = [user('ctx_1'), reasoning('Fan out.'), spawn('call_1', 'spawn_agent', { description: 'Count the files', agents: ['thr_1'], prompt: 'Count.' }, { output: 'Spawned' })]
  const [running] = splitSteps(spawned, {})[1].agents!
  assert.deepEqual([running.id, running.description, running.state], ['call_1', 'Count the files', 'running'])

  const withRow = [...spawned, row({ id: 'thr_1', label: 'Count the files', state: 'completed', startedAt: 3_500, settledAt: 20_000, background: true, lastMessage: '42 files.' })]
  const [paired] = splitSteps(withRow, {})[1].agents!
  assert.deepEqual([paired.state, paired.ts, paired.end, paired.report, paired.background], ['done', 3_500, 20_000, '42 files.', true])

  const waited = [...spawned, spawn('call_2', 'wait_agent', { agents: ['thr_1'] }, { output: '42 files.' }, 'completed', 15_000)]
  const [byWait] = splitSteps(waited, {})[1].agents!
  // It came back when the wait ended: the wait's own time plus its duration.
  assert.deepEqual([byWait.state, byWait.end, byWait.report], ['done', waited.at(-1)!.timestamp + 15_000, '42 files.'])

  // A Codex child that answered and stays open is idle: done once it has an end or a message, else still running.
  const answered = [...spawned, row({ id: 'thr_1', state: 'idle', startedAt: 3_500, settledAt: 12_000, background: true, lastMessage: '42 files.' })]
  assert.deepEqual(splitSteps(answered, {})[1].agents!.map((agent) => [agent.state, agent.end, agent.report]), [['done', 12_000, '42 files.']])
  const quiet = [...spawned, row({ id: 'thr_1', state: 'idle', startedAt: 3_500, background: true })]
  assert.deepEqual(splitSteps(quiet, {})[1].agents!.map((agent) => agent.state), ['running'])
  assert.deepEqual(splitSteps(quiet, { ended: true })[1].agents!.map((agent) => agent.state), ['lost'])

  const failed = [user('ctx_1'), spawn('call_3', 'spawn_agent', { description: 'Too many' }, { output: 'Agent spawn failed' }, 'failed')]
  assert.deepEqual(splitSteps(failed, { ended: true })[1].agents!.map((agent) => agent.state), ['failed'])
})

test('subagents: a call that is not one keeps its step as before, and a block without its call is left out', () => {
  clock = 1_000
  const messages = [user('ctx_1'), reasoning('Read.'), call('Read', { file_path: `${ROOT}/a.ts` }), row({ id: 'orphan', state: 'completed', run: 'toolu_gone' })]
  const steps = splitSteps(messages, { root: ROOT })
  assert.deepEqual(steps.map((step) => step.agents), [[], []])
  assert.equal(steps[1].label.key, 'read')
})
