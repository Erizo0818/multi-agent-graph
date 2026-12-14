// Tells which project each Run belongs to, for the panel's project filter. Reads Orca's
// workspaces and projects through the host (`workspace:read`), and a Run's workers through the
// read-only `worker-list`. Paths stay in this worker: the panel gets project keys and names.
import type { OrcaWorkerApi } from 'orca/worker'
import { focusOf, isRowSettled, placeRun, projectEntries, workspaceRefOf, type Catalog, type RunPlace } from './lib/projects'
import type { PlacesAnswer, ProjectsAnswer } from './protocol'
import { runRows } from './run-store'

/** Orca's lists change when a workspace or project is added; a newer copy is read when one is missing. */
const CATALOG_TTL_MS = 30_000
/** A catalog this fresh is not read again to place a workspace it does not know. */
const CATALOG_FRESH_MS = 2_000
/** How many `worker-list` commands run at once. */
const PLACE_READS = 3
/** Host errors that say the filter is not allowed or not offered, rather than that a read failed. */
const NOT_ALLOWED = new Set(['capability_denied', 'consent_required', 'not_permitted', 'unknown_method'])

let cached: { at: number; catalog: Catalog } | null = null

function denial(error: unknown): string | null {
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' && NOT_ALLOWED.has(code) ? code : null
}

async function readCatalog(orca: OrcaWorkerApi, fresh: boolean): Promise<Catalog> {
  if (!fresh && cached && Date.now() - cached.at < CATALOG_TTL_MS) return cached.catalog
  if (!orca.host.has('workspace.list')) throw Object.assign(new Error('workspace.list is not offered'), { code: 'unknown_method' })
  // Why: `project.list` came with host API 1.7. Without it the workspaces name their projects.
  const [listed, projects] = await Promise.all([
    orca.host.call('workspace.list', {}),
    orca.host.has('project.list') ? orca.host.call('project.list', {}) : null
  ])
  const catalog: Catalog = {
    workspaces: listed.workspaces.map((row) => ({
      id: row.id,
      projectId: row.projectId ?? null,
      project: row.project ?? null,
      name: row.name,
      path: row.path,
      hostId: row.hostId
    })),
    projects: (projects?.projects ?? []).map((project) => ({ id: project.id, name: project.name, hostId: project.hostId }))
  }
  cached = { at: Date.now(), catalog }
  return catalog
}

function catalogAge(): number {
  return cached ? Date.now() - cached.at : Infinity
}

/** The projects the filter can offer and the project of the focused workspace. */
export async function readProjects(orca: OrcaWorkerApi, refresh: boolean): Promise<ProjectsAnswer> {
  try {
    const context = await orca.host.call('workspace.readContext', {})
    const focusId = context?.workspaceId ?? null
    let catalog = await readCatalog(orca, refresh)
    if (focusId && !catalog.workspaces.some((row) => row.id === focusId) && catalogAge() > CATALOG_FRESH_MS) {
      catalog = await readCatalog(orca, true)
    }
    const workspaces = catalog.workspaces.map(({ id, name, path, hostId }) => ({ id, name, path, hostId }))
    return { ok: true, focused: context !== null, focus: focusOf(focusId, catalog), projects: projectEntries(catalog), workspaces }
  } catch (error) {
    const reason = denial(error)
    if (reason) return { ok: false, reason }
    throw error
  }
}

/** Places each Run, one `worker-list` each; a Run this worker already reads costs none. */
export async function placeRuns(orca: OrcaWorkerApi, runIds: string[]): Promise<PlacesAnswer> {
  let catalog: Catalog
  try {
    catalog = await readCatalog(orca, false)
  } catch (error) {
    const reason = denial(error)
    if (reason) return { ok: false, reason, places: {} }
    throw error
  }
  const rowsOf = new Map<string, Record<string, unknown>[]>()
  const queue = [...runIds]
  const readNext = async (): Promise<void> => {
    for (let runId = queue.shift(); runId !== undefined; runId = queue.shift()) {
      // Why: one Run that cannot be read is left out; the panel asks for it again later.
      const rows = await runRows(runId).catch(() => null)
      if (rows) rowsOf.set(runId, rows)
    }
  }
  await Promise.all(Array.from({ length: Math.min(PLACE_READS, queue.length) }, readNext))
  const place = (rows: Record<string, unknown>[]): RunPlace =>
    placeRun(
      rows.map((row) => ({ dispatchId: String(row.dispatchId ?? ''), ref: workspaceRefOf(row) })),
      rows.length > 0 && rows.every(isRowSettled),
      catalog
    )
  let places = Object.fromEntries([...rowsOf].map(([runId, rows]) => [runId, place(rows)]))
  // Why: a workspace made after the catalog was read is not in it yet.
  if (Object.values(places).some((item) => item.unknown) && catalogAge() > CATALOG_FRESH_MS) {
    catalog = await readCatalog(orca, true).catch(() => catalog)
    places = Object.fromEntries([...rowsOf].map(([runId, rows]) => [runId, place(rows)]))
  }
  return { ok: true, places }
}
