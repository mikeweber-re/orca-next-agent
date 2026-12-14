// Test helper for the HTML panel: expands a Preact tree from src/html/view.ts into plain elements
// (function components called with their props), so node tests can read text, find buttons and
// press them without a DOM. Only the tests import it.
import type { VNode } from './ui'

export type El = { readonly tag: string; readonly props: Readonly<Record<string, unknown>>; readonly children: readonly Node[] }
export type Node = El | string

export const expand = (child: unknown): Node[] => {
  if (child === null || child === undefined || typeof child === 'boolean') return []
  if (typeof child === 'string' || typeof child === 'number') return [String(child)]
  if (Array.isArray(child)) return child.flatMap(expand)
  const node = child as VNode
  if (typeof node.type === 'function') return expand((node.type as (props: unknown) => unknown)(node.props))
  const { children, ...props } = node.props as Record<string, unknown>
  return [{ tag: String(node.type), props, children: expand(children) }]
}

export const isEl = (node: Node): node is El => typeof node !== 'string'

/** Visible text, with spaces between elements. */
export const textOf = (node: Node | readonly Node[]): string =>
  (Array.isArray(node) ? node : [node])
    .map((n: Node) => (isEl(n) ? n.children.map((c) => textOf(c)).join(' ') : n))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()

export const findAll = (nodes: Node | readonly Node[], test: (el: El) => boolean): El[] =>
  (Array.isArray(nodes) ? nodes : [nodes]).flatMap((n: Node) => (isEl(n) ? [...(test(n) ? [n] : []), ...findAll(n.children, test)] : []))

export const hasClass = (name: string) => (el: El): boolean => String(el.props.class ?? '').split(/\s+/).includes(name)

export const byLabel = (label: string) => (el: El): boolean => el.props['aria-label'] === label

/** The one element that passes `test`; throws when none or several do. */
export const one = (nodes: Node | readonly Node[], test: (el: El) => boolean, what: string = 'element'): El => {
  const found = findAll(nodes, test)
  if (found.length !== 1) throw new Error(`expected one ${what}, found ${found.length}`)
  return found[0] as El
}

/** Calls a handler prop with a fake event; answers whether propagation was stopped. */
export const fire = (el: El, handler: string, event: Record<string, unknown> = {}): { stopped: boolean } => {
  const run = el.props[handler]
  if (typeof run !== 'function') throw new Error(`${el.tag} has no ${handler}`)
  const state = { stopped: false }
  run({ preventDefault: () => undefined, stopPropagation: () => void (state.stopped = true), currentTarget: { value: '' }, ...event })
  return state
}

export const press = (el: El): { stopped: boolean } => fire(el, 'onClick')
