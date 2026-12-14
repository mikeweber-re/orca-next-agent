import { readFileSync } from 'node:fs'
import { assert, test } from 'orca/testing'

import {
  capPrompt,
  cleanLine,
  cleanPreview,
  cleanPrompt,
  dropChrome,
  keepKeys,
  keysToRead,
  lastMessage,
  previewReadLines,
  PROMPT_MAX_CHARS,
  PROMPT_MAX_LINES,
  readLines,
  toPreviewText,
  type Preview
} from './preview'

/** Real Claude Code screens read with `orca terminal read`, trimmed, paths and names replaced. */
const fixture = (name: string): string[] => readFileSync(new URL(`./fixtures/${name}.txt`, import.meta.url), 'utf8').split('\n')
const on = { cleanup: true, done: false }

test('escapes, control characters and trailing spaces leave each line', () => {
  assert.equal(cleanLine('\u001b[1;32m❯ 1. Yes\u001b[0m   '), '❯ 1. Yes')
  assert.equal(cleanLine('\u001b]0;title\u0007prompt\r'), 'prompt')
  assert.equal(cleanLine('\u001b]8;;https://x\u001b\\link\u001b]8;;\u001b\\'), 'link')
  assert.equal(cleanLine('a\u001b[?25lb\u001b7c\u0008'), 'abc')
  assert.equal(cleanLine('\u001b(Bplain\u001b>'), 'plain')
  assert.equal(cleanLine('\tkeeps tabs'), '\tkeeps tabs')
})

test('the preview is the last lines before the trailing blank ones', () => {
  const lines = ['one', 'two', '', 'three', '   ', '\u001b[0m', '']
  assert.equal(cleanPreview(lines, 12), 'one\ntwo\n\nthree')
  assert.equal(cleanPreview(lines, 2), '\nthree')
  assert.equal(cleanPreview(['a\nb', 'c'], 2), 'b\nc')
  assert.equal(cleanPreview(['', '  ', '\u001b[2K'], 5), '')
  assert.equal(cleanPreview([], 5), '')
})

test('reads ask for extra lines, at most 2000', () => {
  assert.equal(readLines(12), 32)
  assert.equal(readLines(1990), 2000)
})

test('a pane is read when new to the line or in another state, not while a read runs', () => {
  const cache = new Map<string, Preview>([
    ['a', { state: 'waiting', text: 'x' }],
    ['b', { state: 'waiting', text: null }]
  ])
  const line = [
    { key: 'a', state: 'waiting' as const },
    { key: 'b', state: 'blocked' as const },
    { key: 'c', state: 'waiting' as const },
    { key: 'd', state: 'done' as const }
  ]
  assert.deepEqual(keysToRead(line, cache, new Set(['d'])), ['b', 'c'])
  assert.deepEqual([...keepKeys(cache, new Set(['b'])).keys()], ['b'])
})

test('cleanup drops the input box, status line, footer, spinner and tip from real Claude Code screens', () => {
  assert.equal(
    cleanPreview(fixture('claude-done'), 12, on),
    [
      '  - Contrast table: docs/design-contrast.md covers the colours the app uses outside the tokens, and every text pair passes AA.',
      '  - Tests: npm run ci passes (type check, 166/166 tests, build), and the full e2e suite passes 24/24.',
      '⏺ Done. The light rail and the Swagger page now use the new tokens.',
      '  - Screenshots: /Users/me/work/evidence/ holds sign-in-light.png and sign-in-dark.png.',
      '  The rail is sticky and one screen tall (public/style.css:344), so a full-page screenshot draws it only once.'
    ].join('\n')
  )
  // A labelled rule, a spinner with a two-line tip, and a key hint inside the tool output.
  assert.equal(
    cleanPreview(fixture('claude-working-tip'), 12, on),
    [
      '⏺ Finish last turn, step 10 log grep · 2m 51s',
      '  ⎿  $ cd /Users/me/work/agent-depot;',
      '     for i in $(seq 1 60); do [ $(grep -c turn_end $L) -ge 4 ] &&',
      '     break; sleep 3; done; tail -2 $L',
      '     (2m 51s)'
    ].join('\n')
  )
  // A draft typed into the box goes with the box.
  assert.equal(
    cleanPreview(fixture('claude-draft'), 12, on),
    '⏺ Reading the Orca host typings for terminal.sendText before writing code.\n  ⎿  $ ls /Applications | grep -i orca'
  )
})

test('cleanup off keeps the screen as it is', () => {
  assert.ok(cleanPreview(fixture('claude-done'), 12).includes('⏵⏵ auto mode on'))
  assert.ok(cleanPreview(fixture('claude-done'), 12, { cleanup: false, done: true }).includes('✻ Worked for 6m 1s'))
})

test('a permission question stays: its options are not an input box', () => {
  const screen = ['⏺ Bash(git push --force)', '─'.repeat(40), ' Bash command', '   git push --force', ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No', '']
  assert.deepEqual(dropChrome(screen), ['⏺ Bash(git push --force)', ' Bash command', '   git push --force', ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No', ''])
})

test('older Claude Code: a rounded input box and empty box rows go', () => {
  const screen = ['answer', '╭' + '─'.repeat(20) + '╮', '│ > draft          │', '╰' + '─'.repeat(20) + '╯', '  ? for shortcuts']
  assert.deepEqual(dropChrome(screen), ['answer'])
  assert.deepEqual(dropChrome(['text', '│        │', '']), ['text', ''])
})

test('a finished turn shows the last message only, or everything when no message mark shows', () => {
  assert.equal(
    cleanPreview(fixture('claude-done'), 12, { cleanup: true, done: true }),
    [
      '⏺ Done. The light rail and the Swagger page now use the new tokens.',
      '  - Screenshots: /Users/me/work/evidence/ holds sign-in-light.png and sign-in-dark.png.',
      '  The rail is sticky and one screen tall (public/style.css:344), so a full-page screenshot draws it only once.'
    ].join('\n')
  )
  assert.deepEqual(lastMessage(['plain', 'shell']), ['plain', 'shell'])
})

test('the full prompt is the whole last message, cleaned; it rides along only when the preview cut it', () => {
  const screen = ['old output', '⏺ Which of these should I do first?', ...Array.from({ length: 15 }, (_, i) => `  ${i + 1}. option ${i + 1}`), '', '─'.repeat(30), '❯ ', '─'.repeat(30)]
  const prompt = cleanPrompt(screen, 12, false)
  assert.ok(prompt.startsWith('⏺ Which of these should I do first?\n  1. option 1'))
  assert.ok(prompt.endsWith('  15. option 15'))
  const read = toPreviewText(screen, 12, on)
  assert.equal(read.text.split('\n').length, 12)
  assert.equal(read.prompt, prompt)
  // A short last message under older output: the preview holds it all, so no second copy.
  assert.deepEqual(toPreviewText(['⏺ Reading files.', '⏺ Done.'], 12, on), { text: '⏺ Reading files.\n⏺ Done.' })
  // A finished turn: from its last message on, like its preview.
  assert.equal(cleanPrompt(['⏺ Reading files.', '⏺ Done.', '  all green'], 1, true), '⏺ Done.\n  all green')
  // Cleanup off: no prompt at all.
  assert.equal(toPreviewText(screen, 12, { cleanup: false, done: false }).prompt, undefined)
  assert.equal(cleanPrompt(['', '  '], 12, false), '')
})

test('the full prompt keeps its end within the caps and says how much it cut', () => {
  const many = Array.from({ length: PROMPT_MAX_LINES + 5 }, (_, i) => `line ${i}`).join('\n')
  const cut = capPrompt(many).split('\n')
  assert.equal(cut[0], '(5 earlier lines not shown)')
  assert.equal(cut.length, PROMPT_MAX_LINES + 1)
  assert.equal(cut.at(-1), `line ${PROMPT_MAX_LINES + 4}`)
  const wide = capPrompt(Array.from({ length: 20 }, () => 'x'.repeat(1000)).join('\n'))
  assert.ok(wide.length <= PROMPT_MAX_CHARS + 40)
  assert.ok(wide.startsWith('(5 earlier lines not shown)'))
  assert.equal(capPrompt('short'), 'short')
})

test('with cleanup on, reads ask for enough lines for the full prompt', () => {
  assert.equal(previewReadLines(12, true), PROMPT_MAX_LINES + 20)
  assert.equal(previewReadLines(12, false), 32)
})
