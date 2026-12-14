// How a failure crosses from the worker to the panel. Orca passes an error as a code and a
// message, and turns every code it does not know into `action_failed`. So the message names what
// went wrong with a token, and the panel writes the sentence in its own language.

export type ErrorToken =
  /** A request parameter is not a usable id. `subject` is the parameter's name. */
  | 'bad_param'
  /** No `orca` executable was found. */
  | 'cli_missing'
  /** The command is not on the read-only list. `subject` is the command. */
  | 'not_allowed'
  /** The command could not run or timed out. `detail` is what the system said. */
  | 'cli_failed'
  /** The command ran and its output was not JSON. */
  | 'cli_no_json'
  /** Orca answered with an error. `detail` is Orca's own message. */
  | 'cli_error'

export type ParsedError = { token: ErrorToken; subject: string; detail: string }

const MARK = 'mag:'
const TOKENS: readonly ErrorToken[] = ['bad_param', 'cli_missing', 'not_allowed', 'cli_failed', 'cli_no_json', 'cli_error']
const PATTERN = /mag:([a-z_]+)(?: (\S+))?(?: ([\s\S]*))?$/

/** `subject` is one word: a parameter name or a command. */
export function errorMessage(token: ErrorToken, subject = '', detail = ''): string {
  return [`${MARK}${token}`, subject || (detail ? '-' : ''), detail].filter(Boolean).join(' ')
}

/** Null for a message that carries no token, such as one Orca wrote itself. */
export function parseError(message: string): ParsedError | null {
  const match = PATTERN.exec(message)
  if (!match || !TOKENS.includes(match[1] as ErrorToken)) return null
  const subject = match[2] && match[2] !== '-' ? match[2] : ''
  return { token: match[1] as ErrorToken, subject, detail: (match[3] ?? '').trim() }
}

export function describeError(message: string): string {
  const parsed = parseError(message)
  if (!parsed) return message
  const { token, subject, detail } = parsed
  if (token === 'bad_param') return `参数无效：${subject}`
  if (token === 'cli_missing') return '找不到 orca 命令行（PATH 和常见安装位置都没有）'
  if (token === 'not_allowed') return `不允许的命令：${subject}`
  if (token === 'cli_failed') return `orca ${subject} 失败：${detail}`
  if (token === 'cli_no_json') return `orca ${subject} 失败：输出不是 JSON`
  return `orca ${subject}：${detail}`
}
