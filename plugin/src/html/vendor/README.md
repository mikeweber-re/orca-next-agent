# Vendored UI libraries

The HTML panel runs in a sandboxed frame with no network and no bundler, so its two small libraries
sit here as plain ES modules.

| File | Source | Change |
|---|---|---|
| `preact.mjs` | preact 10.29.8 `dist/preact.module.js` (MIT, `LICENSE-preact`) | source map line dropped |
| `hooks.mjs` | preact 10.29.8 `hooks/dist/hooks.module.js` | `from"preact"` now `from"./preact.mjs"`, source map line dropped |
| `htm.mjs` | htm 3.1.1 `dist/htm.module.js` (Apache-2.0, `LICENSE-htm`) | none |

The `.d.mts` files are hand-written slices of the typings, only what `src/html/` uses.

SHA-256 of the npm files they came from:
- preact.module.js `c30e721ebfdc6e2ad4c18c14d2dfb82667829c8aec27de1207774e3fc16858a8`
- hooks.module.js `a6ee626f2d01570592dd569a792e3f050154aa02890eead8c223fa3ed5aa3d5a`
- htm.module.js `ab33dd3f38059b9be4d5f5350128eefb2356639c4e0bbe9d9e8b3ba75847e9e4`

To update: `npm pack preact@<v> htm@<v>` into a scratch folder, repeat the table's changes, rerun
`orca plugin test plugin`.
