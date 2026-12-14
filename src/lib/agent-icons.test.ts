import { assert, test } from 'orca/testing'
import { agentIcon } from './agent-icons'

test('an agent gets the icon Orca draws for it, and an unknown agent gets none', () => {
  const codex = agentIcon('codex')
  assert.equal(codex?.kind, 'path')
  // The OpenAI logo takes the text colour of the theme; the Claude logo keeps its own colour.
  assert.equal(codex?.kind === 'path' && codex.fill, 'currentColor')
  const claude = agentIcon('claude')
  assert.equal(claude?.kind === 'path' && claude.fill, '#D97757')
  assert.equal(agentIcon('claude-agent-teams'), claude)
  const antigravity = agentIcon('antigravity')
  assert.ok(antigravity?.kind === 'image' && antigravity.src.startsWith('data:image/png;base64,'))
  for (const agent of [null, undefined, '', 'aider', 'constructor', 'toString']) assert.equal(agentIcon(agent), null)
})
