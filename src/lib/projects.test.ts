import { assert, test } from 'orca/testing'
import {
  focusOf,
  hostKey,
  isRowSettled,
  pathKey,
  pickRun,
  placeRun,
  projectEntries,
  projectOf,
  runsInProject,
  shownProject,
  workspaceRefOf,
  type Catalog,
  type RunPlace
} from './projects'

const catalog: Catalog = {
  workspaces: [
    { id: 'identity:wt-alpha-main', projectId: 'proj-a', project: 'alpha', name: 'main', path: '/work/alpha', hostId: 'local' },
    { id: 'identity:wt-alpha-fix', projectId: 'proj-a', project: 'alpha', name: 'fix', path: '/work/trees/alpha-fix', hostId: 'local' },
    { id: 'proj-n::/work/notes', projectId: 'proj-n', project: 'notes', name: 'notes', path: '/work/notes', hostId: 'local' },
    { id: 'identity:wt-box', projectId: 'proj-r', project: 'remote', name: 'main', path: '/home/dev/remote', hostId: 'ssh:dev%20box' },
    { id: 'identity:wt-win', projectId: 'proj-w', project: 'win', name: 'main', path: 'C:\\Work\\Win\\', hostId: null },
    { id: 'folder:group-1', projectId: null, project: null, name: 'scratch', path: '/work/scratch', hostId: null }
  ],
  projects: [
    { id: 'proj-a', name: 'alpha', hostId: 'local' },
    { id: 'proj-n', name: 'notes', hostId: 'local' },
    { id: 'proj-r', name: 'remote', hostId: 'ssh:dev%20box' },
    { id: 'proj-w', name: 'win', hostId: 'local' }
  ]
}

const ref = (id: string, host: string | null = 'local') => ({ id, host })

test('a worker row names its workspace and host; a row without one names none', () => {
  const row = { projection: { workspace: { id: 'proj-a::/work/alpha', kind: 'folder_or_worktree' }, host: { kind: 'local', id: 'local' } } }
  assert.deepEqual(workspaceRefOf(row), { id: 'proj-a::/work/alpha', host: 'local' })
  const remote = { projection: { workspace: { id: 'folder:group-1' }, host: { kind: 'remote', id: 'dev box' } } }
  assert.deepEqual(workspaceRefOf(remote), { id: 'folder:group-1', host: 'dev box' })
  assert.deepEqual(workspaceRefOf({ projection: { workspace: null }, resource: { worktreeId: 'folder:group-1' } }), { id: 'folder:group-1', host: null })
  assert.equal(workspaceRefOf({ projection: { workspace: null } }), null)
  assert.equal(workspaceRefOf(null), null)
  assert.equal(isRowSettled({ dispatchStatus: 'completed', workerState: 'succeeded' }), true)
  assert.equal(isRowSettled({ dispatchStatus: 'dispatched', workerState: 'ready' }), false)
})

test('hosts and paths compare the way Orca writes them', () => {
  assert.equal(hostKey(null), 'local')
  assert.equal(hostKey('local'), 'local')
  assert.equal(hostKey('ssh:dev%20box'), 'dev box')
  assert.equal(hostKey('dev box'), 'dev box')
  assert.equal(hostKey('runtime:pair'), 'runtime:pair')
  assert.equal(pathKey('/work/alpha/'), '/work/alpha')
  assert.equal(pathKey('/'), '/')
  assert.equal(pathKey('C:\\Work\\Win\\'), 'c:/work/win')
  assert.equal(pathKey('/Work/Case'), '/Work/Case')
})

test('a workspace is matched by id first, then by the project id of a worktree id, then by host and path', () => {
  assert.equal(projectOf(ref('identity:wt-alpha-fix'), catalog), 'proj-a')
  // A worktree that Orca no longer lists still names its project.
  assert.equal(projectOf(ref('proj-a::/work/trees/gone'), catalog), 'proj-a')
  assert.equal(projectOf(ref('proj-n::/work/notes'), catalog), 'proj-n')
  // A project id Orca does not list: the path on the same host tells.
  assert.equal(projectOf(ref('old-id::/work/trees/alpha-fix'), catalog), 'proj-a')
  assert.equal(projectOf(ref('old-id::/work/trees/alpha-fix', 'dev box'), catalog), null)
  assert.equal(projectOf(ref('old-id::/home/dev/remote', 'dev box'), catalog), 'proj-r')
  assert.equal(projectOf(ref('old-id::/home/dev/remote'), catalog), null)
  assert.equal(projectOf(ref('old-id::c:/work/win', null), catalog), 'proj-w')
  // A folder of a project group is a project of its own.
  assert.equal(projectOf(ref('folder:group-1'), catalog), 'folder:group-1')
  assert.equal(projectOf(ref('folder:group-gone'), catalog), null)
  assert.equal(projectOf(ref('old-id::/nowhere'), catalog), null)
  assert.equal(projectOf(ref('::/work/alpha'), catalog), null)
})

test('a Run is in the project of each worker; one with no worker is in none yet', () => {
  const both = placeRun([ref('proj-a::/work/alpha'), ref('proj-n::/work/notes'), ref('identity:wt-alpha-main')], true, catalog)
  assert.deepEqual(both, { keys: ['proj-a', 'proj-n'], empty: false, unknown: false, settled: true, dispatches: 3 })
  const partly = placeRun([ref('proj-a::/work/alpha'), ref('folder:group-gone'), null], false, catalog)
  assert.deepEqual(partly, { keys: ['proj-a'], empty: false, unknown: true, settled: false, dispatches: 3 })
  assert.deepEqual(placeRun([], false, catalog), { keys: [], empty: true, unknown: false, settled: false, dispatches: 0 })
})

test('the filter offers every project, a project-group folder included, and the focused one', () => {
  assert.deepEqual(
    projectEntries(catalog).map((entry) => `${entry.key}=${entry.name}`),
    ['proj-a=alpha', 'proj-n=notes', 'proj-r=remote', 'proj-w=win', 'folder:group-1=scratch']
  )
  // Without `project.list`, the workspaces name their projects.
  assert.deepEqual(
    projectEntries({ ...catalog, projects: [] }).map((entry) => `${entry.key}=${entry.name}`),
    ['proj-a=alpha', 'proj-n=notes', 'proj-r=remote', 'proj-w=win', 'folder:group-1=scratch']
  )
  assert.equal(focusOf('identity:wt-alpha-fix', catalog), 'proj-a')
  assert.equal(focusOf('proj-n::/work/notes', catalog), 'proj-n')
  assert.equal(focusOf('folder:group-1', catalog), 'folder:group-1')
  assert.equal(focusOf('identity:wt-unknown', catalog), null)
  assert.equal(focusOf(null, catalog), null)
})

test('the project shown: current follows the focus, a chosen one stays while Orca lists it', () => {
  const known = new Set(['proj-a', 'proj-n'])
  assert.equal(shownProject('current', 'proj-a', known), 'proj-a')
  assert.equal(shownProject('current', null, known), null)
  assert.equal(shownProject('all', 'proj-a', known), null)
  assert.equal(shownProject('proj-n', 'proj-a', known), 'proj-n')
  assert.equal(shownProject('proj-gone', 'proj-a', known), 'proj-a')
  assert.equal(shownProject('proj-gone', null, known), null)
  assert.equal(shownProject('proj-n', null, null), 'proj-n')
})

const run = (id: string, legacy = false) => ({ id, legacy })
const place = (keys: string[], extra: Partial<RunPlace> = {}): RunPlace => ({ keys, empty: false, unknown: false, settled: true, dispatches: keys.length, ...extra })

test('a project lists its Runs, Runs spanning it, and Runs with no worker or not placed yet', () => {
  const runs = [run('r-new'), run('r-both'), run('r-a'), run('r-b'), run('r-lost'), run('r-unread'), run('r-old', true)]
  const places = {
    'r-new': place([], { empty: true, settled: false }),
    'r-both': place(['proj-a', 'proj-b']),
    'r-a': place(['proj-a']),
    'r-b': place(['proj-b']),
    'r-lost': place([], { unknown: true })
  }
  const ids = (project: string | null) => runsInProject(runs, places, project).map((item) => item.id)
  assert.deepEqual(ids('proj-a'), ['r-new', 'r-both', 'r-a', 'r-unread'])
  assert.deepEqual(ids('proj-b'), ['r-new', 'r-both', 'r-b', 'r-unread'])
  assert.deepEqual(ids('proj-c'), ['r-new', 'r-unread'])
  assert.deepEqual(ids(null), ['r-new', 'r-both', 'r-a', 'r-b', 'r-lost', 'r-unread', 'r-old'])
})

test('the selected Run stays while it is shown; else the newest shown Run is selected', () => {
  const shown = [run('r-3'), run('r-2'), run('r-1')]
  assert.equal(pickRun('r-2', shown), 'r-2')
  assert.equal(pickRun('r-9', shown), 'r-3')
  assert.equal(pickRun(null, shown), 'r-3')
  assert.equal(pickRun(null, [run('r-old', true), run('r-1')]), 'r-1')
  assert.equal(pickRun(null, [run('r-old', true)]), 'r-old')
  assert.equal(pickRun('r-2', []), null)
})
