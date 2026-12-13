import { assert, test } from 'orca/testing'

import { cleanLine, cleanPreview, keepKeys, keysToRead, readLines, type Preview } from './preview'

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
