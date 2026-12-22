import { assert, test } from 'orca/testing'

import {
  appendAudit,
  DEFAULT_AUTO_FORM,
  DEFAULT_DENY_WORDS,
  deniedSession,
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
  type AuditEntry, notAllowed } from './autoform'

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

test('built-in deny words are generic: no tool, model or team words', () => {
  for (const word of ['slack', 'linear', 'chain', 'fable', 'opencode', 'high effort']) assert.ok(!DEFAULT_DENY_WORDS.includes(word), word)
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
    const verdict = recommendedAnswers(form(q), [...DEFAULT_DENY_WORDS, 'high effort'])
    assert.equal(verdict.ok, false, word)
    if (!verdict.ok) assert.equal(verdict.why, `Q1: deny word "${word}"`)
  }
  // Whole words only: "products" is not "prod", "repost" is not "post".
  assert.equal(recommendedAnswers(form(question('Model', base, { question: 'Which products list should repost-free mode use?' })), DEFAULT_DENY_WORDS).ok, true)
})

test('skip: an approval tag on the last line, or a [chain] question, even with no deny words', () => {
  const tagged = question('Model', ['Opus (Recommended)', 'Sonnet'], { question: 'Pick one\nbypass PROJ-1 sha256:abc123' })
  assert.deepEqual(recommendedAnswers(form(tagged), []), { ok: false, why: 'Q1: approval tag' })
  const chain = question('Model', ['Opus (Recommended)', 'Sonnet'], { question: '[chain] Pick one' })
  assert.deepEqual(recommendedAnswers(form(chain), []), { ok: false, why: 'Q1: approval tag' })
})

test('fail closed on input it does not understand', () => {
  for (const input of [null, 'x', {}, { questions: [] }, { questions: 'x' }, { questions: [{ header: 'x' }] }, { questions: [question('M', ['A (Recommended)'])], answers: {} }, form(question('M', ['A (Recommended)'], { header: 5 })), form({ question: 'q', options: [{ label: '' }] })])
    assert.equal(parseForm(input).ok, false, JSON.stringify(input))
})

test('scope: agent, known workspace, and the session type must allow it', () => {
  const on = { id: 'tickets', autoForm: true }
  const off = { id: 'other', autoForm: false }
  assert.equal(outOfScope({ agent: 'claude', workspaceName: 'PROJ-1234', workspaceIds: ['w1'] }, DEFAULT_AUTO_FORM, on), null)
  assert.equal(outOfScope({ agent: 'claude', workspaceName: null, workspaceIds: ['id-ok'] }, DEFAULT_AUTO_FORM, on), null)
  assert.equal(outOfScope({ agent: 'claude', workspaceName: 'PROJ-1234', workspaceIds: [] }, DEFAULT_AUTO_FORM, off), 'session type other has autoForm off')
  assert.equal(outOfScope({ agent: 'claude', workspaceName: null, workspaceIds: [] }, DEFAULT_AUTO_FORM, on), 'workspace unknown')
  assert.equal(outOfScope({ agent: 'codex', workspaceName: 'PROJ-1234', workspaceIds: [] }, DEFAULT_AUTO_FORM, on), 'agent codex not in autoForm.agents')
  // The fallback type with autoForm on still waits for the workspace name: a named type could match it.
  assert.equal(outOfScope({ agent: 'claude', workspaceName: null, workspaceIds: ['w9'] }, DEFAULT_AUTO_FORM, { id: 'other', autoForm: true }), 'workspace name unknown')
})

test('the plugin defaults are generic: auto-form scope lives in session types, no workspace lists', () => {
  assert.ok(!('workspaces' in DEFAULT_AUTO_FORM) && !('blockWorkspaces' in DEFAULT_AUTO_FORM))
  assert.deepEqual([DEFAULT_AUTO_FORM.dryRun, DEFAULT_AUTO_FORM.activeHours, DEFAULT_AUTO_FORM.perWorkspaceHour], [false, null, null])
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

test('perWorkspaceHour: null is the same as perHour (old behavior); a lower cap stops one workspace only', () => {
  const ws = (workspace: string, perWorkspace: number | null) => ({ workspace, perWorkspace })
  // Default: two answers in one workspace with perHour 2 both pass; the third hits the overall cap, as before.
  const a = rateCheck(NO_RATE, 't1|h', 0, 2, ws('alpha', null))
  const b = rateCheck(a.next, 't2|h', 1, 2, ws('alpha', null))
  assert.ok(a.ok && b.ok)
  const c = rateCheck(b.next, 't3|h', 2, 2, ws('beta', null))
  assert.deepEqual([c.ok, c.ok ? null : c.why], [false, 'hourly'])
  // Cap 1 per workspace: alpha's second form waits, beta still gets one.
  const one = rateCheck(NO_RATE, 't1|h', 0, 10, ws('alpha', 1))
  const again = rateCheck(one.next, 't2|h', 1, 10, ws('alpha', 1))
  assert.deepEqual([again.ok, again.ok ? null : again.why], [false, 'workspace-hourly'])
  assert.ok(rateCheck(again.next, 't3|h', 2, 10, ws('beta', 1)).ok)
  assert.ok(rateCheck(again.next, 't2|h', HOUR_MS + 1, 10, ws('alpha', 1)).ok)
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
  assert.ok(globMatch('PROJ-*', 'PROJ-3419-1 some-branch-name'))
  assert.ok(globMatch('proj-*', 'PROJ-3888'))
  assert.ok(globMatch('home*', 'HomeBase (main)'))
  assert.ok(globMatch('*-ui', 'site-ui'))
  assert.ok(globMatch('Docs', 'docs'))
  assert.ok(!globMatch('PROJ-*', 'OPS-31-2 follow-ups'))
  assert.ok(!globMatch('PROJ-*', 'bot/proj3883-map'))
  assert.ok(!globMatch('Docs', 'Docs2'))
  // Regex characters are literal.
  assert.ok(!globMatch('PROJ.1', 'PROJX1'))
  assert.ok(globMatch('HomeBase (main)', 'homebase (main)'))
})

test('allow list: empty allows all; else every header must match a rule for the session type', () => {
  const q = (header: string) => ({ question: 'Go?', header, options: [] })
  assert.equal(notAllowed([q('Anything')], [], 'office'), null)
  const allow = [{ header: 'Resume' }, { header: 'hand*', type: 'tickets' }]
  assert.equal(notAllowed([q('resume ')], allow, 'office'), null)
  assert.equal(notAllowed([q('Resume run')], allow, 'office'), 'Q1: header "Resume run" not in autoForm.allow')
  assert.equal(notAllowed([q('Resume'), q('Handoff')], allow, 'tickets'), null)
  assert.equal(notAllowed([q('Resume'), q('Handoff')], allow, 'office'), 'Q2: header "Handoff" not in autoForm.allow')
  assert.equal(notAllowed([q('')], allow, 'tickets'), 'Q1: header "" not in autoForm.allow')
})

test('denied sessions: only the session name clears a pane; a title can deny, never clear', () => {
  assert.equal(deniedSession(null, [], []), null)
  const deny = ['solo', '*-manual']
  const listed = 'session in autoForm.denySessions'
  const unknown = 'session name unknown (autoForm.denySessions is set)'
  assert.equal(deniedSession('other', ['PROJ-1 · other'], deny), null)
  assert.equal(deniedSession('Solo', ['Fix the login bug'], deny), listed)
  for (const title of ['solo', 'Nick · Solo', 'x-manual']) for (const session of ['other', null]) assert.equal(deniedSession(session, [title], deny), listed, title)
  for (const session of [null, '', ' ']) assert.equal(deniedSession(session, ['Fix the login bug', undefined], deny), unknown)
})
