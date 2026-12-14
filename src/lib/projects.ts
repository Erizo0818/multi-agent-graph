// Which project a Run belongs to. A Run records no project: each of its workers records the
// workspace it ran in, and Orca's workspace and project lists tell which project that is.
import { isDispatchSettled } from './model'

/** A worker's workspace: `projection.workspace.id` of a `worker-list` row, and its host. */
export type WorkspaceRef = { id: string; host: string | null }

/** What the rules need of `workspace.list` and `project.list`. */
export type Catalog = {
  workspaces: { id: string; projectId: string | null; project: string | null; name: string; path: string; hostId: string | null }[]
  projects: { id: string; name: string; hostId: string | null }[]
}

/**
 * A project the filter offers: a repository or folder project of Orca, keyed by its id, or a
 * folder of a project group, which has no project and is keyed by its `folder:` workspace id.
 */
export type ProjectEntry = { key: string; name: string; host: string | null }

/**
 * Where a Run belongs. `keys` are the projects of its workers. `empty`: it has no worker yet, so
 * no project can be told. `unknown`: a worker's workspace matched no project. `byDispatch` gives
 * each dispatch's project, null when none matched; a place cached by an older panel has none.
 */
export type RunPlace = {
  keys: string[]
  empty: boolean
  unknown: boolean
  settled: boolean
  dispatches: number
  byDispatch?: Record<string, string | null>
}

/** A dispatch of a Run and the workspace its `worker-list` row records. */
export type DispatchWhere = { dispatchId: string; ref: WorkspaceRef | null }

/** The `view.project` choices besides a project's key. */
export const CURRENT_PROJECT = 'current'
export const ALL_PROJECTS = 'all'

type Raw = Record<string, unknown>

function record(value: unknown): Raw {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Raw) : {}
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null
}

/** The workspace a `worker-list` row records, or null when it records none. */
export function workspaceRefOf(rawRow: unknown): WorkspaceRef | null {
  const row = record(rawRow)
  const projection = record(row.projection)
  const id = text(record(projection.workspace).id) ?? text(record(row.resource).worktreeId)
  if (!id) return null
  const host = record(projection.host)
  return { id, host: host.kind === 'local' ? 'local' : text(host.id) }
}

/** Whether a `worker-list` row's dispatch is over. */
export function isRowSettled(rawRow: unknown): boolean {
  const row = record(rawRow)
  return isDispatchSettled({ status: String(row.dispatchStatus ?? ''), workerState: String(row.workerState ?? '') })
}

/** This machine is `local` or unnamed; an SSH host is `ssh:<target>` in Orca's lists and the bare target in a worker's record. */
export function hostKey(host: string | null | undefined): string {
  if (!host || host === 'local') return 'local'
  if (!host.startsWith('ssh:')) return host
  try {
    return decodeURIComponent(host.slice(4))
  } catch {
    return host.slice(4)
  }
}

/** A path to compare: forward slashes, no trailing slash, and a Windows drive path in lower case. */
export function pathKey(path: string): string {
  const slashed = path.replace(/\\/g, '/')
  const trimmed = slashed.length > 1 ? slashed.replace(/\/+$/, '') : slashed
  return /^[a-z]:(?:\/|$)/i.test(trimmed) ? trimmed.toLowerCase() : trimmed
}

const SEPARATOR = '::'

function rowKey(row: Catalog['workspaces'][number]): string | null {
  return row.projectId ?? (row.id.startsWith('folder:') ? row.id : null)
}

/**
 * The project of a worker's workspace, or null when none matches. By id first: the workspace's
 * own id in `workspace.list`, then the project id that starts a worktree id `<projectId>::<path>`.
 * Only then by host and path, for a project whose id Orca no longer lists.
 */
export function projectOf(ref: WorkspaceRef, catalog: Catalog): string | null {
  const listed = catalog.workspaces.find((row) => row.id === ref.id)
  if (listed) return rowKey(listed)
  const at = ref.id.indexOf(SEPARATOR)
  if (at <= 0) return null
  const projectId = ref.id.slice(0, at)
  if (catalog.projects.some((project) => project.id === projectId)) return projectId
  const path = pathKey(ref.id.slice(at + SEPARATOR.length))
  const host = hostKey(ref.host)
  const byPath = catalog.workspaces.find((row) => pathKey(row.path) === path && hostKey(row.hostId) === host)
  return byPath ? rowKey(byPath) : null
}

/** Where a Run belongs, from the workspace of each of its dispatches; a null `ref` records none. */
export function placeRun(dispatches: DispatchWhere[], settled: boolean, catalog: Catalog): RunPlace {
  const keys = new Set<string>()
  const byDispatch: Record<string, string | null> = {}
  let unknown = false
  for (const { dispatchId, ref } of dispatches) {
    const key = ref ? projectOf(ref, catalog) : null
    byDispatch[dispatchId] = key
    if (key) keys.add(key)
    else unknown = true
  }
  return { keys: [...keys], empty: dispatches.length === 0, unknown, settled, dispatches: dispatches.length, byDispatch }
}

/** Every project the filter can offer. Without `project.list` (older Orca) the names come from the workspaces. */
export function projectEntries(catalog: Catalog): ProjectEntry[] {
  const entries = new Map<string, ProjectEntry>()
  for (const project of catalog.projects) entries.set(project.id, { key: project.id, name: project.name || project.id, host: project.hostId })
  for (const row of catalog.workspaces) {
    const key = rowKey(row)
    if (!key || entries.has(key)) continue
    entries.set(key, { key, name: (row.projectId ? row.project : row.name) || row.name || key, host: row.hostId })
  }
  return [...entries.values()]
}

/** What the Workers menu needs of a `workspace.list` row. */
export type WorkspaceEntry = Pick<Catalog['workspaces'][number], 'id' | 'name' | 'path' | 'hostId'>

/** How the Workers menu names a worker's workspace. `host` is null on this machine. */
export type WorkspaceLabel = { name: string; path: string | null; host: string | null }

/** The last folder of a path, as written. */
export function lastSegment(path: string | null): string | null {
  const parts = (path ?? '').replace(/\\/g, '/').split('/').filter(Boolean)
  return parts.length ? parts[parts.length - 1] : null
}

/**
 * A worker's workspace for the Workers menu, or null when it has no name. The name is the one in
 * `workspace.list` (by id, then by host and path); without it, the last folder of the path in a
 * worktree id `<projectId>::<path>`. A `folder:` id has no path, so only the list can name it.
 */
export function workspaceLabel(ref: WorkspaceRef | null, workspaces: readonly WorkspaceEntry[]): WorkspaceLabel | null {
  if (!ref) return null
  const at = ref.id.indexOf(SEPARATOR)
  const ownPath = at > 0 && ref.id.length > at + SEPARATOR.length ? ref.id.slice(at + SEPARATOR.length) : null
  const host = hostKey(ref.host)
  const listed =
    workspaces.find((row) => row.id === ref.id) ??
    (ownPath ? workspaces.find((row) => pathKey(row.path) === pathKey(ownPath) && hostKey(row.hostId) === host) : undefined)
  const path = ownPath ?? (listed?.path || null)
  const name = listed?.name || lastSegment(path)
  return name ? { name, path, host: host === 'local' ? null : host } : null
}

/** The project of the focused workspace, named by the id `workspace.readContext` gives it. */
export function focusOf(workspaceId: string | null | undefined, catalog: Catalog): string | null {
  return workspaceId ? projectOf({ id: workspaceId, host: null }, catalog) : null
}

/**
 * The project whose Runs are shown, or null for all of them. `current` follows the focused
 * workspace, and shows all when none is focused. A chosen project Orca no longer lists is
 * dropped for `current`; `known` is null while the list is not read yet.
 */
export function shownProject(choice: string, focus: string | null, known: ReadonlySet<string> | null): string | null {
  if (choice === ALL_PROJECTS) return null
  if (choice !== CURRENT_PROJECT && (known === null || known.has(choice))) return choice
  return focus
}

type RunLike = { id: string; legacy: boolean }

/**
 * The Runs of one project, or all with null. A Run with no worker yet, or not placed yet, is in
 * every project. A legacy Run and a Run placed in no project are shown with all projects only.
 */
export function runsInProject<T extends RunLike>(runs: T[], places: Readonly<Record<string, RunPlace | undefined>>, project: string | null): T[] {
  if (project === null) return runs
  return runs.filter((run) => {
    if (run.legacy) return false
    const place = places[run.id]
    return !place || place.empty || place.keys.includes(project)
  })
}

/**
 * Whether a Run is to be placed: it was not, or its place was kept before places named the
 * project of each dispatch.
 */
export function needsPlace(place: RunPlace | undefined): boolean {
  return !place || !place.byDispatch
}

/**
 * The dispatches of a Run that the graph leaves out for a project: those in another project or
 * in none. A dispatch not placed yet is kept, as a Run not placed yet is.
 */
export function dispatchesApart(place: RunPlace | undefined, project: string | null, dispatchIds: string[]): string[] {
  const byDispatch = place?.byDispatch
  if (project === null || !byDispatch) return []
  return dispatchIds.filter((id) => id in byDispatch && byDispatch[id] !== project)
}

/** The selected Run while it is shown; else the newest shown Run. `shown` is newest first. */
export function pickRun(selected: string | null, shown: RunLike[]): string | null {
  if (selected && shown.some((run) => run.id === selected)) return selected
  return (shown.find((run) => !run.legacy) ?? shown[0])?.id ?? null
}
