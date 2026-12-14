import { assert, test } from 'orca/testing'

import {
  appendAudit,
  DEFAULT_AUTO_FORM,
  DEFAULT_DENY_WORDS,
  denyText,
  formHash,
  globMatch,
  HOUR_MS,
  isRecommended,
  NO_RATE,
  outOfScope,
  parseForm,
  rateCheck,
  recommendedAnswers,
  type AuditEntry
} from './autoform'

const option = (label: string, extra: Record<string, unknown> = {}) => ({ label, description: `${label} does a thing`, ...extra })
const question = (header: string, labels: readonly string[], extra: Record<string, unknown> = {}) => ({
  question: `Which ${header.toLowerCase()} should we use?`,
  header,
  options: labels.map((l) => option(l)),
  multiSelect: false,
  ...extra
})
const form = (...questions: unknown[]) => ({ questions })

test('labels that count as recommended, and ones that do not', () => {
  for (const label of ['Opus (Recommended)', 'Recommended: Opus', 'Opus (Rec.)', 'Rec. Opus', 'Opus [recommended]', 'OPUS (RECOMMENDED)', 'Opus - recommended'])
    assert.ok(isRecommended(label), label)
  for (const label of ['Opus', 'Recommendation pending', 'Opus (recommendations)', 'Skip (not recommended)', 'Prerecommended', 'Record it'])
    assert.ok(!isRecommended(label), label)
})

test('happy path: one recommended option per question gives every answer, in order', () => {
  const verdict = recommendedAnswers(form(question('Model', ['Opus (Recommended)', 'Sonnet']), question('Layout', ['Grid', 'List (Rec.)'])), DEFAULT_DENY_WORDS)
  assert.deepEqual(verdict, {
    ok: true,
    answers: [
      { header: 'Model', question: 'Which model should we use?', label: 'Opus (Recommended)' },
      { header: 'Layout', question: 'Which layout should we use?', label: 'List (Rec.)' }
    ]
  })
})

test('skip: zero or two recommended options in any question leaves the whole form', () => {
  const none = recommendedAnswers(form(question('Model', ['Opus (Recommended)', 'Sonnet']), question('Layout', ['Grid', 'List'])), [])
  assert.deepEqual(none, { ok: false, why: 'Q2: 0 recommended options' })
  const two = recommendedAnswers(form(question('Model', ['Opus (Recommended)', 'Sonnet (Rec.)'])), [])
  assert.deepEqual(two, { ok: false, why: 'Q1: 2 recommended options' })
})

test('skip: a multi-select question, or a text question, leaves the form', () => {
  assert.deepEqual(recommendedAnswers(form(question('Model', ['Opus (Recommended)', 'Sonnet'], { multiSelect: true })), []), { ok: false, why: 'Q1: multi-select' })
  assert.deepEqual(recommendedAnswers(form({ question: 'Name?', header: 'Name', kind: 'text' }), []), { ok: false, why: 'Q1: kind text' })
  assert.deepEqual(recommendedAnswers(form({ question: 'Name?', header: 'Name' }), []), { ok: false, why: 'Q1: no options' })
})

test('skip: a deny word anywhere in a question, header, label, description or preview', () => {
  const base = ['Opus (Recommended)', 'Sonnet']
  const cases: [unknown, string][] = [
    [question('Model', base, { question: 'Should I push the branch now?' }), 'push'],
    [question('Deploy', base), 'deploy'],
    [question('Model', ['Merge it (Recommended)', 'Wait']), 'merge'],
    [question('Model', base, { options: base.map((l) => option(l, { description: 'then posts to Slack' })) }), 'post'],
    [question('Model', base, { options: base.map((l) => option(l, { preview: 'git branch -D old (deleted)' })) }), 'delete'],
    [question('Model', base, { question: 'Run this at high   effort?' }), 'high effort']
  ]
  for (const [q, word] of cases) {
    const verdict = recommendedAnswers(form(q), DEFAULT_DENY_WORDS)
    assert.equal(verdict.ok, false, word)
    if (!verdict.ok) assert.equal(verdict.why, `Q1: deny word "${word}"`)
  }
  // Whole words only: "products" is not "prod", "repost" is not "post".
  assert.equal(recommendedAnswers(form(question('Model', base, { question: 'Which products list should repost-free mode use?' })), DEFAULT_DENY_WORDS).ok, true)
})

test('skip: an approval tag on the last line, or a [chain] question, even with no deny words', () => {
  const tagged = question('Model', ['Opus (Recommended)', 'Sonnet'], { question: 'Pick one\nbypass REN-1 sha256:abc123' })
  assert.deepEqual(recommendedAnswers(form(tagged), []), { ok: false, why: 'Q1: approval tag' })
  const chain = question('Model', ['Opus (Recommended)', 'Sonnet'], { question: '[chain] Pick one' })
  assert.deepEqual(recommendedAnswers(form(chain), []), { ok: false, why: 'Q1: approval tag' })
})

test('fail closed on input it does not understand', () => {
  for (const input of [null, 'x', {}, { questions: [] }, { questions: 'x' }, { questions: [{ header: 'x' }] }, { questions: [question('M', ['A (Recommended)'])], answers: {} }, form(question('M', ['A (Recommended)'], { header: 5 })), form({ question: 'q', options: [{ label: '' }] })])
    assert.equal(parseForm(input).ok, false, JSON.stringify(input))
})

test('scope: off for unknown, unlisted and blocked workspaces and other agents; on for a listed ticket workspace', () => {
  const config = { ...DEFAULT_AUTO_FORM, workspaces: ['REN-1234', 'id-ok'] }
  assert.equal(outOfScope({ agent: 'claude', workspaceName: 'REN-1234', workspaceIds: ['w1'] }, config), null)
  assert.equal(outOfScope({ agent: 'claude', workspaceName: null, workspaceIds: ['id-ok'] }, config), null)
  assert.equal(outOfScope({ agent: 'claude', workspaceName: 'REN-1234', workspaceIds: [] }, { ...DEFAULT_AUTO_FORM, workspaces: [] }), 'workspace REN-1234 not in autoForm.workspaces')
  assert.equal(outOfScope({ agent: 'claude', workspaceName: null, workspaceIds: [] }, config), 'workspace unknown')
  assert.equal(outOfScope({ agent: 'codex', workspaceName: 'REN-1234', workspaceIds: [] }, config), 'agent codex not in autoForm.agents')
  // The office tabs stay out even when someone lists them.
  assert.equal(outOfScope({ agent: 'claude', workspaceName: 'Office', workspaceIds: ['w2'] }, { ...config, workspaces: ['office'] }), 'workspace Office is blocked')
})

test('rate limit: one answer per pane and form, at most perHour an hour', () => {
  const first = rateCheck(NO_RATE, 't1|h', 0, 2)
  assert.ok(first.ok)
  const repeat = rateCheck(first.next, 't1|h', 10, 2)
  assert.deepEqual([repeat.ok, repeat.ok ? null : repeat.why], [false, 'repeat'])
  const second = rateCheck(repeat.next, 't2|h', 20, 2)
  assert.ok(second.ok)
  const third = rateCheck(second.next, 't3|h', 30, 2)
  assert.deepEqual([third.ok, third.ok ? null : third.why], [false, 'hourly'])
  assert.ok(rateCheck(third.next, 't3|h', HOUR_MS + 1, 2).ok)
})

test('the deny text names every pick and says it is not Mike', () => {
  const text = denyText([
    { header: 'Model', question: 'Which\nmodel?', label: 'Opus (Recommended)' },
    { header: '', question: 'Layout?', label: 'List (Rec.)' }
  ])
  assert.ok(text.includes('Q1 Model: "Which model?" -> Opus (Recommended)'))
  assert.ok(text.includes('Q2: "Layout?" -> List (Rec.)'))
  assert.ok(text.includes('not Mike'))
  assert.ok(!text.includes('\u2014'))
})

test('form hash is stable and tells forms apart; the audit log keeps the newest entries', () => {
  const a = parseForm(form(question('Model', ['Opus (Recommended)', 'Sonnet'])))
  const b = parseForm(form(question('Model', ['Opus', 'Sonnet (Recommended)'])))
  assert.ok(a.ok && b.ok)
  if (a.ok && b.ok) {
    assert.equal(formHash(a.questions), formHash(a.questions))
    assert.notEqual(formHash(a.questions), formHash(b.questions))
  }
  const entry = (at: number): AuditEntry => ({ at, terminalId: 't', callId: null, title: 'x', workspace: 'w', hash: 'h', answers: [] })
  assert.deepEqual(appendAudit('junk', entry(1)), [entry(1)])
  assert.deepEqual(appendAudit([entry(1), entry(2)], entry(3), 2), [entry(2), entry(3)])
})

test('globs: * is any run of characters, whole name, any case', () => {
  assert.ok(globMatch('REN-*', 'REN-3419-1 erase-applicant-esa-paths'))
  assert.ok(globMatch('ren-*', 'REN-3888'))
  assert.ok(globMatch('office*', 'OfficeHQ (main)'))
  assert.ok(globMatch('*-ui', 'office-ui'))
  assert.ok(globMatch('Execs', 'execs'))
  assert.ok(!globMatch('REN-*', 'INC-31-2 ai-cancel-guard-followups'))
  assert.ok(!globMatch('REN-*', 'cody/ren3883-kickoff-map'))
  assert.ok(!globMatch('Execs', 'Execs2'))
  // Regex characters are literal.
  assert.ok(!globMatch('REN.1', 'RENX1'))
  assert.ok(globMatch('OfficeHQ (main)', 'officehq (main)'))
})

test('scope defaults: REN cards allowed, every office card blocked, blocked wins over allowed', () => {
  const at = (workspaceName: string) => outOfScope({ agent: 'claude', workspaceName, workspaceIds: [] }, DEFAULT_AUTO_FORM)
  assert.equal(at('REN-3888 ren-3888-score-each-animal'), null)
  assert.equal(at('INC-31-2 ai-cancel-guard-followups'), 'workspace INC-31-2 ai-cancel-guard-followups not in autoForm.workspaces')
  for (const office of ['OfficeHQ (main)', 'office-board-of-directors', 'office-ui', 'Execs', 'Leads', 'Product', 'Secretaries', 'Talent', 'alien/home'])
    assert.ok(at(office)?.endsWith('is blocked'), office)
  const both = { ...DEFAULT_AUTO_FORM, workspaces: ['*'], blockWorkspaces: ['REN-3888*'] }
  assert.equal(outOfScope({ agent: 'claude', workspaceName: 'REN-3888 x', workspaceIds: [] }, both), 'workspace REN-3888 x is blocked')
  assert.equal(outOfScope({ agent: 'claude', workspaceName: 'REN-3889 x', workspaceIds: [] }, both), null)
})
