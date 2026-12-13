import { assert, test } from 'orca/testing'

import { DEFAULT_CONFIG } from './config'
import { APPROVE_WINDOW_MS, approvalButton, approveDue, decide, denyReason, ruleProblem, ruleSummary, type Candidate, type Rule } from './rules'

const bash = (command: string, agent = 'claude') => ({ agent, tool: 'Bash', summary: ruleSummary('Bash', { command }) })

const forcePush: Rule = { action: 'deny', tool: 'Bash', match: 'git push (.* )?(--force|-f)[ `]', reason: 'No force pushes' }
const npmTest: Rule = { action: 'approve', tool: 'Bash', match: '^Bash `npm test`$' }

test('no rules: nothing is decided', () => {
  assert.equal(decide([], bash('rm -rf /')), null)
  assert.equal(decide(DEFAULT_CONFIG.rules.list, bash('npm test')), null)
  assert.equal(DEFAULT_CONFIG.rules.enabled, false)
})

test('the documented examples: deny git push --force, approve exactly npm test', () => {
  assert.equal(decide([forcePush, npmTest], bash('git push --force')), forcePush)
  assert.equal(decide([forcePush, npmTest], bash('git push origin main -f')), forcePush)
  assert.equal(decide([forcePush, npmTest], bash('git push --force-with-lease')), null)
  assert.equal(decide([forcePush, npmTest], bash('git push origin main')), null)
  assert.equal(decide([forcePush, npmTest], bash('npm test')), npmTest)
  // Anchored: a chained command is not approved, nor one spread over lines.
  assert.equal(decide([npmTest], bash('npm test && rm -rf ~')), null)
  assert.equal(decide([npmTest], bash('npm test\nrm -rf ~')), null)
  assert.equal(decide([npmTest], bash('npm  test')), npmTest)
})

test('the tool must match exactly; without match a rule takes every call of that tool', () => {
  const read: Rule = { action: 'approve', tool: 'Read' }
  assert.equal(decide([read], { agent: 'claude', tool: 'Read', summary: ruleSummary('Read', { file_path: '/a' }) }), read)
  assert.equal(decide([read], { agent: 'claude', tool: 'read', summary: 'read' }), null)
  assert.equal(decide([read], bash('cat /a')), null)
})

test('the agent filter limits a rule to one agent', () => {
  const claudeOnly: Rule = { ...npmTest, agent: 'claude' }
  assert.equal(decide([claudeOnly], bash('npm test')), claudeOnly)
  assert.equal(decide([claudeOnly], bash('npm test', 'codex')), null)
  assert.equal(decide([npmTest], bash('npm test', 'codex')), npmTest)
})

test('deny wins over approve whatever the order; the first match of an action decides', () => {
  const allBash: Rule = { action: 'approve', tool: 'Bash' }
  const anyPush: Rule = { action: 'deny', tool: 'Bash', match: 'git push' }
  assert.equal(decide([allBash, anyPush], bash('git push')), anyPush)
  assert.equal(decide([anyPush, allBash], bash('git push')), anyPush)
  assert.equal(decide([allBash, anyPush], bash('ls')), allBash)
  assert.equal(decide([anyPush, forcePush], bash('git push --force')), anyPush)
})

test('the regex sees the full summary, past the panel cap', () => {
  const long = `echo ${'x'.repeat(200)} && git push --force`
  assert.equal(decide([forcePush], bash(long)), forcePush)
  assert.equal(decide([{ action: 'deny', tool: 'WebFetch', match: 'evil\\.com' }], { agent: 'claude', tool: 'WebFetch', summary: ruleSummary('WebFetch', { url: 'https://evil.com/x' }) })?.action, 'deny')
})

test('a rule with an invalid regex matches nothing, and ruleProblem names it', () => {
  const broken: Rule = { action: 'deny', tool: 'Bash', match: '(' }
  assert.equal(decide([broken], bash('(')), null)
  assert.ok(ruleProblem(broken)?.startsWith('match: not a valid regular expression'))
})

test('ruleProblem checks every field', () => {
  assert.equal(ruleProblem(forcePush), null)
  assert.equal(ruleProblem({ action: 'approve', tool: 'Bash', agent: 'claude', answer: 'Yes, always' }), null)
  assert.equal(ruleProblem('deny'), 'expected an object')
  assert.equal(ruleProblem({ action: 'allow', tool: 'Bash' }), 'action: expected "approve" or "deny", got "allow"')
  assert.equal(ruleProblem({ action: 'deny' }), 'tool: expected a non-empty string')
  assert.equal(ruleProblem({ action: 'deny', tool: '' }), 'tool: expected a non-empty string')
  assert.equal(ruleProblem({ action: 'deny', tool: 'Bash', match: 3 }), 'match: expected a string')
  assert.equal(ruleProblem({ action: 'deny', tool: 'Bash', when: 'always' }), 'when: unknown key')
})

test('deny reasons and approval buttons', () => {
  assert.equal(denyReason(forcePush), 'No force pushes')
  assert.equal(denyReason({ action: 'deny', tool: 'Bash', match: 'rm' }), 'Refused by a Next Agent rule (Bash matching /rm/)')
  assert.equal(denyReason({ action: 'deny', tool: 'Write' }), 'Refused by a Next Agent rule (Write)')
  const buttons = DEFAULT_CONFIG.answers.buttons
  assert.deepEqual(approvalButton(buttons, npmTest), { label: 'Yes', text: '1', enter: false })
  assert.deepEqual(approvalButton(buttons, { ...npmTest, answer: 'Yes, always' }), { label: 'Yes, always', text: '2', enter: false })
  assert.equal(approvalButton(buttons, { ...npmTest, answer: 'Sure' }), null)
  assert.equal(approvalButton([], npmTest), null)
})

test('an approval is due only for blocked or waiting within the window after the call', () => {
  const candidate: Candidate = { summary: 'Bash `npm test`', at: 1_000, rule: npmTest }
  assert.equal(approveDue(candidate, 'blocked', 1_000), true)
  assert.equal(approveDue(candidate, 'waiting', 1_000 + APPROVE_WINDOW_MS), true)
  assert.equal(approveDue(candidate, 'blocked', 1_001 + APPROVE_WINDOW_MS), false)
  assert.equal(approveDue(candidate, 'blocked', 999), false)
  assert.equal(approveDue(candidate, 'working', 1_500), false)
  assert.equal(approveDue(candidate, 'done', 1_500), false)
  assert.equal(approveDue(undefined, 'blocked', 1_000), false)
})
