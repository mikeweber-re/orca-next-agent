// Under Jump to next and Enter: the arrow row (← ↑ ↓ →), the target line (where presses go), and the
// button grid, 3x3 pages of `panel.buttons` with side arrows and dots when there is more than one page.
// All type into the gated pane: the last jump's, while it has focus. Plain functions of props, like
// src/html/view.ts; src/html/panel.ts wires them.
import { ARROW_KEYS, BUTTON_TYPE_LABEL, pageButtons, pageCount, type PanelButton } from '../buttons'
import { targetLine, type ButtonTarget } from '../focus'
import type { Action } from './actions'
import type { Msg } from './state'
import { html, icon, type VNode } from './ui'

type GridOn = { readonly msg: (msg: Msg) => void; readonly act: (action: Action) => void }

type KeyEvent = { readonly key: string; readonly preventDefault: () => void; readonly stopPropagation?: () => void }

/** A button's hover text: what it sends, and where. */
export const buttonTitle = (button: PanelButton, target: ButtonTarget): string => {
  const what = button.type === 'key' ? `${button.value} (key)` : `${JSON.stringify(button.value)}${button.enter ? ' then Enter' : ''} (${BUTTON_TYPE_LABEL[button.type].toLowerCase()})`
  return target.ok ? `${what} → ${target.target.title}` : `${what}. ${target.why}`
}

/** Four small buttons in one row: the arrow keys, sent to the gated pane. */
export const ArrowRow = ({ target, on }: { target: ButtonTarget; on: GridOn }): VNode => html`<div class="na-arrows" role="group" aria-label="Arrow keys">
  ${ARROW_KEYS.map(
    ([key, glyph]) => html`<button
      key=${key}
      class="na-arrow"
      disabled=${!target.ok}
      title=${target.ok ? `${key} → ${target.target.title}` : target.why}
      aria-label=${`${key} arrow`}
      onClick=${() => on.act({ kind: 'arrow', key, shown: target.ok ? target.target.terminalId : null })}
    >${glyph}</button>`
  )}
</div>`

/** Where Enter, the arrows and the grid type, or why they are off. */
export const TargetLine = ({ target }: { target: ButtonTarget }): VNode =>
  html`<p class=${`na-target${target.ok ? '' : ' is-off'}`} role="status" title=${targetLine(target)}>${targetLine(target)}</p>`

/** Nothing with no buttons; else the page in view and, past 9 buttons, arrows and dots. */
export const ButtonGrid = ({ buttons, target, page, on }: { buttons: readonly PanelButton[]; target: ButtonTarget; page: number; on: GridOn }): VNode | null => {
  if (buttons.length === 0) return null
  const pages = pageCount(buttons.length)
  const paged = pages > 1
  const shown = pageButtons(buttons, page)
  const current = Math.min(page, pages - 1)
  const onKey = (event: KeyEvent): void => {
    if (!paged || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return
    event.preventDefault()
    event.stopPropagation?.()
    on.msg({ type: 'grid-page', by: event.key === 'ArrowLeft' ? -1 : 1 })
  }
  return html`<div class=${`na-grid-wrap${target.ok ? '' : ' is-off'}`} role="group" aria-label="Buttons" tabindex="-1" onKeyDown=${onKey}>
    <div class="na-grid-row">
      ${paged && html`<button class="na-grid-side na-grid-side--prev" aria-label="Previous page" title="Previous page" onClick=${() => on.msg({ type: 'grid-page', by: -1 })}>${icon('next', 'na-icon na-flip')}</button>`}
      <div class="na-grid" data-page=${current}>
        ${shown.map(
          ({ button, index }) => html`<button
            key=${`${index}:${button.label}`}
            class=${`na-gbtn na-gbtn--${button.type}${button.color ? ' has-color' : ''}`}
            style=${button.color ? `--na-gbtn:${button.color}` : ''}
            disabled=${!target.ok}
            title=${buttonTitle(button, target)}
            aria-label=${buttonTitle(button, target)}
            onClick=${() => on.act({ kind: 'button', index, label: button.label, shown: target.ok ? target.target.terminalId : null })}
          >${button.label}</button>`
        )}
      </div>
      ${paged && html`<button class="na-grid-side na-grid-side--next" aria-label="Next page" title="Next page" onClick=${() => on.msg({ type: 'grid-page', by: 1 })}>${icon('next')}</button>`}
    </div>
    ${paged &&
    html`<div class="na-dots" role="tablist" aria-label="Button pages">
      ${Array.from({ length: pages }, (_, i) => html`<button key=${i} class=${`na-dot-btn${i === current ? ' is-on' : ''}`} role="tab" aria-selected=${i === current ? 'true' : 'false'} aria-label=${`Page ${i + 1} of ${pages}`} onClick=${() => on.msg({ type: 'grid-goto', page: i })}></button>`)}
    </div>`}
  </div>`
}
