import { assert, test } from 'orca/testing'
import { DEFAULT_VIEW, normalizeView } from './view'

test('the project choice defaults to current; an old or invalid value reads as current', () => {
  assert.equal(DEFAULT_VIEW.project, 'current')
  assert.equal(normalizeView(null).project, 'current')
  assert.equal(normalizeView({ runId: 'run_1', dir: 'up' }).project, 'current')
  assert.equal(normalizeView({ project: 'all' }).project, 'all')
  assert.equal(normalizeView({ project: 'proj-a' }).project, 'proj-a')
  assert.equal(normalizeView({ project: 'folder:group-1' }).project, 'folder:group-1')
  for (const bad of ['', 42, null, ['proj-a'], { id: 'proj-a' }, 'x'.repeat(1025), 'proj\nx']) {
    assert.equal(normalizeView({ project: bad }).project, 'current')
  }
})

test('the project menu can be open; an unknown menu reads as closed', () => {
  assert.equal(normalizeView({ menu: 'project' }).menu, 'project')
  assert.equal(normalizeView({ menu: 'run' }).menu, 'run')
  assert.equal(normalizeView({ menu: 'workers' }).menu, 'workers')
  assert.equal(normalizeView({ menu: 'projects' }).menu, null)
})
