import { assert, test } from 'orca/testing'

import { DEFAULT_CONFIG } from '../config'
import { themeCss } from './theme'

test('the default theme writes nothing: Orca greys and the built-in accent stay', () => {
  assert.equal(themeCss(DEFAULT_CONFIG.panel.theme), '')
})

test('set colors become variables per mode; unset ones are left out', () => {
  const none = DEFAULT_CONFIG.panel.theme.dark
  const css = themeCss({ accentUsage: 'full', dark: { ...none, accent: '#123456', lineStrong: '#404040' }, light: { ...none, accent: '#abcdef' } })
  assert.equal(css, 'html:not(.light) {\n  --na-accent: #123456;\n  --na-line-strong: #404040;\n}\nhtml.light {\n  --na-accent: #abcdef;\n}\n')
})
