// The panel <-> worker contract, declared once: src/panel.ts and src/worker.ts both read it.
import type { RunInfo, RunSnapshot, StepsResult } from './lib/model'
import type { ViewState } from './lib/view'
import type { CliStats } from './orca-cli'

export type Diag = {
  path: string
  execPath: string
  node: string
  userDataPath: string | null
  binary: string | null
  version: string
  cli: CliStats
  /** When each handler was last called, in epoch milliseconds. */
  lastRequestAt: Record<string, number>
  /** When the panel asked for a snapshot, newest last: shows whether polling stopped. */
  snapshotRequests: number[]
  /** The cached snapshot of the Run named in `peek`, cut down to states. Reading it runs no command. */
  peek: PeekedRun | null
  now: number
}

export type PeekedRun = {
  fetchedAt: number
  changedAt: number
  tasks: { name: string; status: string }[]
  dispatches: { id: string; task: string; status: string; workerState: string; activity: string; shown: string }[]
}

/** One graph row as text, for checking the graph without looking at the panel. */
export type RowDump = { time: string; utc: string; lane: string; kind: string; status: string; label: string; meta: string }

declare module 'orca' {
  interface PluginRequests {
    /** Where the worker runs and how many `orca` commands it has started. */
    diag: { input: { peek?: string }; output: Diag }
    'runs.list': { output: { runs: RunInfo[]; fetchedAt: number } }
    /**
     * `load`: a cached settled Run costs no command. `poll`: one command, more only when it
     * shows a change. `refresh`: read everything that can still change.
     */
    'run.snapshot': { input: { runId: string; mode: 'load' | 'poll' | 'refresh' }; output: RunSnapshot }
    /** The steps of one dispatch; `root` is the worker's workspace folder. */
    'dispatch.steps': { input: { dispatchId: string; root?: string | null; refresh?: boolean }; output: StepsResult }
    'view.get': { output: ViewState }
    /** Merges the given fields into the stored view; an open panel redraws. */
    'view.set': { input: Partial<ViewState>; output: ViewState }
    /** The rows the panel would draw for a Run, as text. */
    'run.rows': {
      input: { runId: string; hidden?: string[]; expanded?: string[]; detail?: boolean }
      output: { lanes: string[]; rows: RowDump[] }
    }
  }
}
