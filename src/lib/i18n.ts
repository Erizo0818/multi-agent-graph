// Every fixed text the panel shows, in Chinese and in English.
// Not translated: task titles, Run objectives, commands, tool names and an agent's own words.
import { parseError } from './errors'
import type { NodeStatus } from './model'
import type { StepLabel } from './steps'

export type Lang = 'zh' | 'en'
/** `auto` follows Orca's UI language. */
export type LangChoice = 'auto' | Lang

/** How a round starts: a first dispatch, a follow-up message to a finished worker, or a retry. */
export type Verb = 'dispatch' | 'follow' | 'retry'
/** How a round ends. */
export type Ending = 'done' | 'cancelled' | 'failed'

/** `locale` is a BCP-47 tag such as `zh-CN` or `en-SG`. Every language but Chinese gets English. */
export function resolveLang(choice: LangChoice, locale: string | null | undefined): Lang {
  if (choice === 'zh' || choice === 'en') return choice
  return /^zh(?:[-_]|$)/i.test(locale ?? '') ? 'zh' : 'en'
}

const zh = {
  htmlLang: 'zh-CN',
  status: { running: '运行中', done: '完成', failed: '失败', blocked: '阻塞', waiting: '等待', cancelled: '已取消', idle: '空闲' } as Record<NodeStatus, string>,
  coordinator: '协调者',
  hidden: '隐藏',
  list: (items: string[]): string => items.join('、'),
  /** Lists that each end with their own bracket, so a bracket never seems to cover the list before it. */
  groups: (items: string[]): string => items.join('；'),
  /** A short addition after a text, in brackets. */
  paren: (text: string): string => `（${text}）`,
  seconds: (seconds: number): string => `${seconds}秒`,
  minutes: (minutes: number, seconds: string): string => `${minutes}分${seconds}秒`,
  hours: (hours: number, minutes: string): string => `${hours}时${minutes}分`,

  runCreated: '创建 Run',
  started: {
    dispatch: (workers: string) => `派发 ${workers}`,
    follow: (workers: string) => `跟进 ${workers}`,
    retry: (workers: string) => `重试 ${workers}`
  } as Record<Verb, (workers: string) => string>,
  roundTitle: {
    dispatch: (task: string) => task,
    follow: (task: string) => `跟进：${task}`,
    retry: (task: string) => `重试：${task}`
  } as Record<Verb, (task: string) => string>,
  ended: {
    done: (workers: string) => `收到 ${workers} 的报告`,
    cancelled: (workers: string) => `${workers} 已停止`,
    failed: (workers: string) => `${workers} 失败`
  } as Record<Ending, (workers: string) => string>,
  waitingFor: (workers: string): string => `等待 ${workers} 的报告`,
  needs: (workers: string): string => `依赖 ${workers}`,
  noteAgent: (agent: string): string => `agent：${agent}`,
  noteModel: (model: string): string => `模型：${model}`,
  noteEffort: (effort: string): string => `effort：${effort}`,
  noteStatus: (status: string): string => `状态：${status}`,
  noteProgress: (note: string): string => `进度：${note}`,
  noteReason: (reason: string): string => `原因：${reason}`,

  stepsLoading: '正在读取步骤…',
  stepsFailed: (error: string): string => `读取步骤失败：${error}`,
  stepsTerminal: '这个 worker 没有结构化记录，只能显示到轮',
  stepsTruncated: '更早的步骤没有取到（只能读到最近 50 条记录）',
  subagents: (count: number): string => `${count} 个子代理`,
  subagent: '子代理',
  subagentLost: '结果不在最近的记录里',
  subagentUnknown: '结果未知',
  background: '后台',
  calls: (count: number): string => `${count} 次调用`,
  moreCalls: (count: number): string => `… 另有 ${count} 次调用`,
  savedOutput: '（上一条命令的完整输出）',
  step: {
    task: '收到任务说明',
    message: '收到消息',
    report: '发送 worker_done 报告',
    ask: '向协调者提问',
    reply: '写回复',
    think: '思考',
    readSaved: '读上一条命令的完整输出'
  },
  stepRead: (file: string): string => `读 ${file}`,
  stepReadFiles: (count: number): string => `读 ${count} 个文件`,
  stepCommands: (first: string, count: number): string => `${first}… 等 ${count} 条命令`,

  errBadParam: (name: string): string => `参数无效：${name}`,
  errCliMissing: '找不到 orca 命令行（PATH 和常见安装位置都没有）',
  errNotAllowed: (command: string): string => `不允许的命令：${command}`,
  errCliFailed: (command: string, detail: string): string => `orca ${command} 失败：${detail}`,
  errCliNoJson: (command: string): string => `orca ${command} 失败：输出不是 JSON`,
  errCli: (command: string, detail: string): string => `orca ${command}：${detail}`,
  readFailed: (error: string): string => `读取失败：${error}`,

  noRuns: '还没有编排 Run。开始一次编排后，这里会画出它的过程。',
  loadingRuns: '正在读取 Run 列表…',
  loadingRun: '正在读取这个 Run…',
  loading: '正在读取…',
  noDispatch: '这个 Run 还没有派发任务。',
  noRun: '没有 Run',
  noWorkers: '这个 Run 还没有 worker',
  legacy: '旧版，只读',
  refresh: '刷新',
  timeDown: '时间向下：最新的在底部。点击改为向上',
  timeUp: '时间向上：最新的在顶部。点击改为向下',
  detailTitle: '展开所有步骤和工具调用',
  runTitle: (run: string): string => `Run：${run}`,
  workersTitle: (shown: string): string => `Workers：${shown}`,
  projectTitle: (project: string): string => `项目：${project}`,
  projectCurrent: '当前项目',
  projectAll: '全部项目',
  projectUnknown: '未知项目',
  projectNoFocus: '没有打开的工作区，显示全部项目',
  projectNoProject: '打开的工作区不属于已知项目，显示全部项目',
  projectDenied: '按项目筛选需要 workspace:read 权限，现在显示全部项目',
  projectRuns: (runs: number): string => `${runs} 个 Run`,
  projectUnplaced: (runs: number): string => `${runs} 个看不出项目`,
  projectEmpty: (project: string): string => `${project} 下没有 Run。`,
  showAllProjects: '显示全部项目',
  workspaceTip: (where: string, host: string | null): string => `工作区：${where}${host ? `（${host}）` : ''}`,
  footWhole: (summary: string): string => `整个 Run：${summary}`,
  footApart: (rounds: number): string => `另有 ${rounds} 轮在其他项目，没有画出`,
  workersApart: (workers: number, project: string): string => `另有 ${workers} 个 worker 不在 ${project}，没有列出`,
  noRunInProject: '这个项目下没有 Run',
  allShown: '显示全部',
  showAll: '显示全部',
  someShown: (workers: string, shown: number, total: number): string => `${workers}（${shown}/${total}）`,
  noneShown: (total: number): string => `全部隐藏（0/${total}）`,

  onEvents: '事件触发',
  retryIn: (seconds: number): string => `${seconds} 秒后重试`,
  refreshEvery: (seconds: number): string => `每 ${seconds} 秒刷新`,
  watchEvery: (seconds: number): string => `继续观察 · 每 ${seconds} 秒`,
  footRunning: (workers: number): string => `运行中 · ${workers} 个 worker 在跑`,
  footElapsed: (time: string): string => `已用时 ${time}`,
  footNotDispatched: (tasks: number): string => `${tasks} 个任务 · 还没有派发`,
  footIdle: (tasks: number, rounds: number): string => `没有 worker 在跑 · ${tasks} 个任务 · ${rounds} 轮`,
  footEnded: (tasks: number, rounds: number): string => `已结束 · ${tasks} 个任务 · ${rounds} 轮`,
  footTook: (time: string): string => `用时 ${time}`,
  footTasksOpen: (tasks: number): string => `${tasks} 个任务未完成`
}

export type Text = typeof zh

const count = (value: number, one: string, many = `${one}s`): string => `${value} ${value === 1 ? one : many}`

const en: Text = {
  htmlLang: 'en',
  status: { running: 'Running', done: 'Done', failed: 'Failed', blocked: 'Blocked', waiting: 'Waiting', cancelled: 'Cancelled', idle: 'Idle' },
  coordinator: 'Coordinator',
  hidden: 'hidden',
  list: (items) => items.join(', '),
  groups: (items) => items.join('; '),
  paren: (text) => ` (${text})`,
  seconds: (seconds) => `${seconds}s`,
  minutes: (minutes, seconds) => `${minutes}m ${seconds}s`,
  hours: (hours, minutes) => `${hours}h ${minutes}m`,

  runCreated: 'Run created',
  started: {
    dispatch: (workers) => `Dispatch ${workers}`,
    follow: (workers) => `Follow up ${workers}`,
    retry: (workers) => `Retry ${workers}`
  },
  roundTitle: {
    dispatch: (task) => task,
    follow: (task) => `Follow-up: ${task}`,
    retry: (task) => `Retry: ${task}`
  },
  ended: {
    done: (workers) => `Report from ${workers}`,
    cancelled: (workers) => `${workers} stopped`,
    failed: (workers) => `${workers} failed`
  },
  waitingFor: (workers) => `Waiting for ${workers}`,
  needs: (workers) => `needs ${workers}`,
  noteAgent: (agent) => `agent: ${agent}`,
  noteModel: (model) => `model: ${model}`,
  noteEffort: (effort) => `effort: ${effort}`,
  noteStatus: (status) => `Status: ${status}`,
  noteProgress: (note) => `Progress: ${note}`,
  noteReason: (reason) => `Reason: ${reason}`,

  stepsLoading: 'Loading steps…',
  stepsFailed: (error) => `Could not load steps: ${error}`,
  stepsTerminal: 'This worker has no structured transcript: rounds only',
  stepsTruncated: 'Earlier steps are not available (only the last 50 records can be read)',
  subagents: (agents) => count(agents, 'subagent'),
  subagent: 'Subagent',
  subagentLost: 'Result not in the recent records',
  subagentUnknown: 'Result unknown',
  background: 'background',
  calls: (calls) => count(calls, 'call'),
  moreCalls: (calls) => `… ${calls} more ${calls === 1 ? 'call' : 'calls'}`,
  savedOutput: '(full output of the last command)',
  step: {
    task: 'Task received',
    message: 'Message received',
    report: 'Send the worker_done report',
    ask: 'Ask the coordinator',
    reply: 'Write a reply',
    think: 'Think',
    readSaved: "Read the last command's full output"
  },
  stepRead: (file) => `Read ${file}`,
  stepReadFiles: (files) => `Read ${count(files, 'file')}`,
  stepCommands: (first, commands) => `${first}… (${count(commands, 'command')})`,

  errBadParam: (name) => `Invalid parameter: ${name}`,
  errCliMissing: 'The orca CLI was not found (not on PATH or in the usual places)',
  errNotAllowed: (command) => `Command not allowed: ${command}`,
  errCliFailed: (command, detail) => `orca ${command} failed: ${detail}`,
  errCliNoJson: (command) => `orca ${command} failed: the output is not JSON`,
  errCli: (command, detail) => `orca ${command}: ${detail}`,
  readFailed: (error) => `Read failed: ${error}`,

  noRuns: 'No orchestration Run yet. Start one and its graph appears here.',
  loadingRuns: 'Loading Runs…',
  loadingRun: 'Loading this Run…',
  loading: 'Loading…',
  noDispatch: 'This Run has not dispatched a task yet.',
  noRun: 'No Run',
  noWorkers: 'This Run has no worker yet',
  legacy: 'legacy, read-only',
  refresh: 'Refresh',
  timeDown: 'Time runs down: newest at the bottom. Click to turn it up',
  timeUp: 'Time runs up: newest at the top. Click to turn it down',
  detailTitle: 'Expand all steps and tool calls',
  runTitle: (run) => `Run: ${run}`,
  workersTitle: (shown) => `Workers: ${shown}`,
  projectTitle: (project) => `Project: ${project}`,
  projectCurrent: 'Current project',
  projectAll: 'All projects',
  projectUnknown: 'Unknown project',
  projectNoFocus: 'No workspace is open: all projects',
  projectNoProject: 'The open workspace is in no known project: all projects',
  projectDenied: 'Filtering by project needs the workspace:read permission: all projects',
  projectRuns: (runs) => count(runs, 'Run'),
  projectUnplaced: (runs) => `${runs} in no known project`,
  projectEmpty: (project) => `No Run in ${project}.`,
  showAllProjects: 'Show all projects',
  workspaceTip: (where, host) => `Workspace: ${where}${host ? ` (${host})` : ''}`,
  footWhole: (summary) => `Whole Run: ${summary}`,
  footApart: (rounds) => (rounds === 1 ? '1 more round in another project, not drawn' : `${rounds} more rounds in other projects, not drawn`),
  workersApart: (workers, project) => `${count(workers, 'worker')} not in ${project}, not listed`,
  noRunInProject: 'No Run in this project',
  allShown: 'All',
  showAll: 'Show all',
  someShown: (workers, shown, total) => `${workers} (${shown}/${total})`,
  noneShown: (total) => `None (0/${total})`,

  onEvents: 'On events',
  retryIn: (seconds) => `Retry in ${seconds}s`,
  refreshEvery: (seconds) => `Every ${seconds}s`,
  watchEvery: (seconds) => `Watching · every ${seconds}s`,
  footRunning: (workers) => `Running · ${count(workers, 'worker')}`,
  footElapsed: (time) => `${time} elapsed`,
  footNotDispatched: (tasks) => `${count(tasks, 'task')} · none dispatched`,
  footIdle: (tasks, rounds) => `No worker running · ${count(tasks, 'task')} · ${count(rounds, 'round')}`,
  footEnded: (tasks, rounds) => `Ended · ${count(tasks, 'task')} · ${count(rounds, 'round')}`,
  footTook: (time) => `took ${time}`,
  footTasksOpen: (tasks) => `${count(tasks, 'task')} open`
}

export const TEXT: Record<Lang, Text> = { zh, en }

export function stepText(lang: Lang, label: StepLabel): string {
  const text = TEXT[lang]
  if (label.key === 'raw') return label.text
  if (label.key === 'read') return text.stepRead(label.file)
  if (label.key === 'readFiles') return text.stepReadFiles(label.count)
  if (label.key === 'commands') return text.stepCommands(label.first, label.count)
  return text.step[label.key]
}

/** The sentence for a failure the worker sent. A message without a token is shown as it is. */
export function errorText(lang: Lang, message: string): string {
  const parsed = parseError(message)
  if (!parsed) return message
  const text = TEXT[lang]
  const { token, subject, detail } = parsed
  if (token === 'bad_param') return text.errBadParam(subject)
  if (token === 'cli_missing') return text.errCliMissing
  if (token === 'not_allowed') return text.errNotAllowed(subject)
  if (token === 'cli_failed') return text.errCliFailed(subject, detail)
  if (token === 'cli_no_json') return text.errCliNoJson(subject)
  return text.errCli(subject, detail)
}
