import { assert, test } from 'orca/testing'
import { errorMessage, parseError } from './errors'

test('an error message names what went wrong with a token', () => {
  assert.equal(errorMessage('cli_missing'), 'mag:cli_missing')
  assert.equal(errorMessage('bad_param', 'runId'), 'mag:bad_param runId')
  assert.equal(errorMessage('cli_failed', 'run-list', 'timed out'), 'mag:cli_failed run-list timed out')
  assert.deepEqual(parseError('mag:cli_failed run-list spawn orca ENOENT\nsecond line'), {
    token: 'cli_failed',
    subject: 'run-list',
    detail: 'spawn orca ENOENT\nsecond line'
  })
  assert.deepEqual(parseError(errorMessage('cli_no_json', 'worker-list')), { token: 'cli_no_json', subject: 'worker-list', detail: '' })
  assert.deepEqual(parseError(errorMessage('cli_missing')), { token: 'cli_missing', subject: '', detail: '' })
})

test('a message keeps its token when something was put in front of it', () => {
  assert.deepEqual(parseError('Error: mag:not_allowed worker-stop'), { token: 'not_allowed', subject: 'worker-stop', detail: '' })
})

test('a message without a known token carries none', () => {
  assert.equal(parseError('host did not answer'), null)
  assert.equal(parseError('mag:something_else x'), null)
})
