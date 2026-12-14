// Runs read-only `orca orchestration …` commands from the worker process.
// Each call starts one CLI process (about 0.2 s and 110 MB), so calls are limited to a few
// at a time and identical calls that are still in flight share one process.
import { execFile } from 'node:child_process'
import { errorMessage } from './lib/errors'

const FALLBACK_PATHS = [
  '/opt/homebrew/bin/orca',
  '/usr/local/bin/orca',
  '/Applications/Orca.app/Contents/Resources/bin/orca'
]
const READ_ONLY = new Set([
  'run-list',
  'run-show',
  'task-list',
  'dispatch-show',
  'inbox',
  'worker-read',
  'worker-show',
  'worker-list'
])
const MAX_CONCURRENT = 2
const TIMEOUT_MS = 20_000
const MAX_BUFFER = 16 * 1024 * 1024

export type CliError = Error & { code: string }

export type CliStats = { calls: number; byCommand: Record<string, number>; startedAt: number }

type ExecResult = { stdout: string; stderr: string; missing: boolean; failure?: string }

let resolvedBinary: string | null = null
let active = 0
const waiting: (() => void)[] = []
const inFlight = new Map<string, Promise<unknown>>()
const stats: CliStats = { calls: 0, byCommand: {}, startedAt: Date.now() }

export function cliStats(): CliStats {
  return { calls: stats.calls, byCommand: { ...stats.byCommand }, startedAt: stats.startedAt }
}

export function cliBinary(): string | null {
  return resolvedBinary
}

function cliError(code: string, message: string): CliError {
  const error = new Error(message) as CliError
  error.code = code
  return error
}

function exec(binary: string, args: string[]): Promise<ExecResult> {
  return new Promise((resolve) => {
    execFile(
      binary,
      args,
      { timeout: TIMEOUT_MS, maxBuffer: MAX_BUFFER, windowsHide: true },
      (error, stdout, stderr) => {
        const failed = error as (Error & { code?: string | number; killed?: boolean }) | null
        resolve({
          stdout: String(stdout ?? ''),
          stderr: String(stderr ?? ''),
          missing: failed?.code === 'ENOENT',
          failure: failed ? (failed.killed ? 'timed out' : failed.message) : undefined
        })
      }
    )
  })
}

async function execResolved(args: string[]): Promise<ExecResult> {
  if (resolvedBinary) return exec(resolvedBinary, args)
  for (const candidate of ['orca', ...FALLBACK_PATHS]) {
    const result = await exec(candidate, args)
    if (result.missing) continue
    resolvedBinary = candidate
    return result
  }
  throw cliError('unavailable', errorMessage('cli_missing'))
}

async function limited<T>(run: () => Promise<T>): Promise<T> {
  if (active >= MAX_CONCURRENT) await new Promise<void>((resolve) => waiting.push(resolve))
  active += 1
  try {
    return await run()
  } finally {
    active -= 1
    waiting.shift()?.()
  }
}

/** The answer of `orca --version`, for `diag`. Nothing else in this file runs outside the read-only list. */
export async function orcaVersion(): Promise<string> {
  const result = await limited(() => execResolved(['--version']))
  return result.stdout.trim() || result.stderr.trim() || result.failure || ''
}

/** Runs `orca orchestration <command> … --environment local --json` and returns `result`. */
export function orchestration<T>(command: string, args: string[] = []): Promise<T> {
  if (!READ_ONLY.has(command)) {
    return Promise.reject(cliError('not_permitted', errorMessage('not_allowed', command)))
  }
  const fullArgs = ['orchestration', command, ...args, '--environment', 'local', '--json']
  const key = fullArgs.join('\u0000')
  const pending = inFlight.get(key)
  if (pending) return pending as Promise<T>
  const promise = limited(async () => {
    stats.calls += 1
    stats.byCommand[command] = (stats.byCommand[command] ?? 0) + 1
    const { stdout, stderr, failure } = await execResolved(fullArgs)
    let parsed: { ok?: boolean; result?: T; error?: { code?: string; message?: string } }
    try {
      parsed = JSON.parse(stdout)
    } catch {
      const detail = failure || stderr.trim()
      throw cliError('action_failed', detail ? errorMessage('cli_failed', command, detail) : errorMessage('cli_no_json', command))
    }
    if (!parsed.ok) {
      const code = parsed.error?.code ?? 'action_failed'
      throw cliError(code, errorMessage('cli_error', command, parsed.error?.message ?? code))
    }
    return parsed.result as T
  }).finally(() => inFlight.delete(key))
  inFlight.set(key, promise)
  return promise
}
