// The HTML panel's markup helper: htm bound to the vendored Preact's `h`, so components read like
// HTML with no build step. Components built with it are plain functions of their props (no hooks);
// only src/html/panel.ts holds state.
import { h, type ComponentChildren, type VNode } from './vendor/preact.mjs'
import htm from './vendor/htm.mjs'

export type { ComponentChildren, VNode }

/** A tagged template that answers one Preact node (write one root element per template). */
export const html = htm.bind(h) as (strings: TemplateStringsArray, ...values: readonly unknown[]) => VNode

/** The icons the panel draws, as SVG children on a 24-unit grid (stroke icons, like Orca's own). */
const ICONS = {
  chevron: '<polyline points="6 9 12 15 18 9"/>',
  next: '<polyline points="9 18 15 12 9 6"/>',
  star: '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>',
  pause: '<rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/>',
  play: '<polygon points="5 3 19 12 5 21 5 3"/>',
  refresh: '<polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
  close: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  warning: '<path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>'
} as const

export type IconName = keyof typeof ICONS

/** A decorative icon (hidden from screen readers; the button around it carries the label). */
export const icon = (name: IconName, className: string = 'na-icon'): VNode =>
  html`<svg class=${`${className} na-icon--${name}`} viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML=${{ __html: ICONS[name] }}></svg>`
