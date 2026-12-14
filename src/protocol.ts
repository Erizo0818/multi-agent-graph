// The panel <-> worker contract, declared once: src/panel.ts and src/worker.ts both read it.
import type { Lang } from './lib/i18n'
import type { RunInfo, RunSnapshot, StepsResult } from './lib/model'
import type { ProjectEntry, RunPlace, WorkspaceEntry } from './lib/projects'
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
  /** When the panel asked for a snapshot, newest last: shows whether reading stopped. */
  snapshotRequests: number[]
  /** The worker's process, to find it in `ps`, and the CPU time it has used, in microseconds. */
  pid: number
  cpu: { user: number; system: number }
  /** The newest lines the panel and worker logged: each read, and agent events (all of them only with `view.debug`). */
  log: { at: number; text: string }[]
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

/**
 * The projects the filter offers, and the project of the focused workspace. `focused` is false
 * when no workspace is focused; `focus` is null then, and also when the workspace has no project.
 * `ok` is false when Orca does not allow or offer the workspace reads.
 */
/** `workspaces` names the workspaces of the Workers menu; an answer cached by an older panel has none. */
export type ProjectsAnswer =
  | { ok: true; focused: boolean; focus: string | null; projects: ProjectEntry[]; workspaces?: WorkspaceEntry[] }
  | { ok: false; reason: string }

/** Where each Run that could be read belongs, by Run id. */
export type PlacesAnswer = { ok: boolean; reason?: string; places: Record<string, RunPlace> }

/** One graph row as text, for checking the graph without looking at the panel. */
export type RowDump = { time: string; utc: string; lane: string; kind: string; status: string; label: string; meta: string }

declare module 'orca' {
  interface PluginRequests {
    /** Where the worker runs and how many `orca` commands it has started. */
    diag: { input: { peek?: string }; output: Diag }
    /** Lines for `orca plugin logs`: the panel has no log of its own. */
    log: { input: { lines: string[] }; output: { ok: true } }
    'runs.list': { output: { runs: RunInfo[]; fetchedAt: number } }
    /**
     * `load` and `poll`: one command for a Run the worker holds, more only when it shows a change;
     * `poll` is the background read. `refresh`: read everything that can still change.
     * `known` is the digest of the caller's copy of a finished Run: the answer is null when one
     * command shows that the copy is current.
     */
    'run.snapshot': { input: { runId: string; mode: 'load' | 'poll' | 'refresh'; known?: string }; output: RunSnapshot | null }
    /** The steps of one dispatch; `root` is the worker's workspace folder. */
    'dispatch.steps': { input: { dispatchId: string; root?: string | null; refresh?: boolean }; output: StepsResult }
    /** Orca's projects and the focused one; `refresh` reads Orca's lists again. */
    'projects.read': { input: { refresh?: boolean }; output: ProjectsAnswer }
    /** Which projects the workers of these Runs ran in: one `worker-list` per Run this worker does not hold. */
    'runs.places': { input: { runIds: string[] }; output: PlacesAnswer }
    'view.get': { output: ViewState }
    /** Merges the given fields into the stored view; an open panel redraws. */
    'view.set': { input: Partial<ViewState>; output: ViewState }
    /**
     * The rows the panel would draw for a Run, as text, oldest first whichever way the panel
     * draws them. `lang` is `zh` when left out: the worker cannot see Orca's UI language.
     */
    'run.rows': {
      input: { runId: string; hidden?: string[]; expanded?: string[]; detail?: boolean; lang?: Lang }
      output: { lanes: string[]; rows: RowDump[] }
    }
  }
}
