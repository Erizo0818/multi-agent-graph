import { assert, test } from 'orca/testing'
import { errorMessage } from './errors'
import { errorText, resolveLang, stepText, TEXT } from './i18n'

test('the language follows the choice, else the locale: Chinese for zh, English for the rest', () => {
  assert.equal(resolveLang('auto', 'zh-CN'), 'zh')
  assert.equal(resolveLang('auto', 'zh'), 'zh')
  assert.equal(resolveLang('auto', 'ZH-Hant-TW'), 'zh')
  assert.equal(resolveLang('auto', 'zh_CN'), 'zh')
  assert.equal(resolveLang('auto', 'en-SG'), 'en')
  assert.equal(resolveLang('auto', 'ja-JP'), 'en')
  assert.equal(resolveLang('auto', 'zhx'), 'en')
  assert.equal(resolveLang('auto', ''), 'en')
  assert.equal(resolveLang('auto', null), 'en')
  assert.equal(resolveLang('en', 'zh-CN'), 'en')
  assert.equal(resolveLang('zh', 'en-SG'), 'zh')
})

test('step labels in both languages; a command or a tool list is shown as it is', () => {
  assert.equal(stepText('zh', { key: 'task' }), '收到任务说明')
  assert.equal(stepText('en', { key: 'task' }), 'Task received')
  assert.equal(stepText('zh', { key: 'read', file: 'AGENTS.md' }), '读 AGENTS.md')
  assert.equal(stepText('en', { key: 'read', file: 'AGENTS.md' }), 'Read AGENTS.md')
  assert.equal(stepText('zh', { key: 'readFiles', count: 3 }), '读 3 个文件')
  assert.equal(stepText('en', { key: 'readFiles', count: 3 }), 'Read 3 files')
  assert.equal(stepText('zh', { key: 'commands', first: 'rg -n foo docs/', count: 2 }), 'rg -n foo docs/… 等 2 条命令')
  assert.equal(stepText('en', { key: 'commands', first: 'rg -n foo docs/', count: 2 }), 'rg -n foo docs/… (2 commands)')
  assert.equal(stepText('zh', { key: 'raw', text: 'ls -la' }), 'ls -la')
  assert.equal(stepText('en', { key: 'raw', text: 'ls -la' }), 'ls -la')
})

test('each failure token has its sentence; other messages stay as they are', () => {
  assert.equal(errorText('zh', errorMessage('bad_param', 'runId')), '参数无效：runId')
  assert.equal(errorText('en', errorMessage('bad_param', 'runId')), 'Invalid parameter: runId')
  assert.equal(errorText('zh', errorMessage('cli_missing')), '找不到 orca 命令行（PATH 和常见安装位置都没有）')
  assert.equal(errorText('en', errorMessage('cli_missing')), 'The orca CLI was not found (not on PATH or in the usual places)')
  assert.equal(errorText('zh', errorMessage('not_allowed', 'worker-stop')), '不允许的命令：worker-stop')
  assert.equal(errorText('en', errorMessage('not_allowed', 'worker-stop')), 'Command not allowed: worker-stop')
  assert.equal(errorText('zh', errorMessage('cli_failed', 'run-list', 'timed out')), 'orca run-list 失败：timed out')
  assert.equal(errorText('en', errorMessage('cli_failed', 'run-list', 'timed out')), 'orca run-list failed: timed out')
  assert.equal(errorText('zh', errorMessage('cli_no_json', 'run-list')), 'orca run-list 失败：输出不是 JSON')
  assert.equal(errorText('en', errorMessage('cli_no_json', 'run-list')), 'orca run-list failed: the output is not JSON')
  assert.equal(errorText('zh', errorMessage('cli_error', 'run-show', 'Run not found')), 'orca run-show：Run not found')
  assert.equal(errorText('en', errorMessage('cli_error', 'run-show', 'Run not found')), 'orca run-show: Run not found')
  assert.equal(errorText('en', 'host did not answer'), 'host did not answer')
})

test('English counts take the singular for one', () => {
  const en = TEXT.en
  assert.equal(en.footRunning(1), 'Running · 1 worker')
  assert.equal(en.footRunning(2), 'Running · 2 workers')
  assert.equal(en.footEnded(1, 1), 'Ended · 1 task · 1 round')
  assert.equal(en.footEnded(3, 4), 'Ended · 3 tasks · 4 rounds')
  assert.equal(en.moreCalls(1), '… 1 more call')
  assert.equal(en.moreCalls(5), '… 5 more calls')
  assert.equal(TEXT.zh.footEnded(3, 4), '已结束 · 3 个任务 · 4 轮')
})

test('the direction button names the direction and what a click does, in both languages', () => {
  assert.match(TEXT.zh.timeDown, /向下.*底部.*点击改为向上/)
  assert.match(TEXT.zh.timeUp, /向上.*顶部.*点击改为向下/)
  assert.match(TEXT.en.timeDown, /down.*bottom.*Click.*up/)
  assert.match(TEXT.en.timeUp, /up.*top.*Click.*down/)
})

test('no English text holds a Chinese character', () => {
  const texts: string[] = []
  const collect = (value: unknown): void => {
    if (typeof value === 'string') texts.push(value)
    else if (typeof value === 'function') {
      // `list` and `groups` take an array; every other entry takes words and numbers.
      const call = value as (...args: unknown[]) => unknown
      const takesArray = value === TEXT.en.list || value === TEXT.en.groups
      texts.push(String(takesArray ? call(['x', 'y']) : call('x', 2, 3)))
    }
    else if (value && typeof value === 'object') Object.values(value).forEach(collect)
  }
  collect(TEXT.en)
  assert.ok(texts.length > 60)
  assert.deepEqual(texts.filter((item) => /[一-鿿　-〿＀-￯]/.test(item)), [])
})
