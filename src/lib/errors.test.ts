import { assert, test } from 'orca/testing'
import { describeError, errorMessage, parseError } from './errors'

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

test('a message without a known token is shown as it is', () => {
  assert.equal(parseError('host did not answer'), null)
  assert.equal(parseError('mag:something_else x'), null)
  assert.equal(describeError('host did not answer'), 'host did not answer')
})

test('each token has its sentence', () => {
  assert.equal(describeError(errorMessage('bad_param', 'runId')), '参数无效：runId')
  assert.equal(describeError(errorMessage('cli_missing')), '找不到 orca 命令行（PATH 和常见安装位置都没有）')
  assert.equal(describeError(errorMessage('not_allowed', 'worker-stop')), '不允许的命令：worker-stop')
  assert.equal(describeError(errorMessage('cli_failed', 'run-list', 'timed out')), 'orca run-list 失败：timed out')
  assert.equal(describeError(errorMessage('cli_no_json', 'run-list')), 'orca run-list 失败：输出不是 JSON')
  assert.equal(describeError(errorMessage('cli_error', 'run-show', 'Run not found')), 'orca run-show：Run not found')
})
