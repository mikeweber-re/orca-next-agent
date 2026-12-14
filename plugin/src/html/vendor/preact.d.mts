// The slice of Preact's typings the panel uses (Preact ships its full ones; this keeps the vendored copy small).
export type Key = string | number
export type ComponentChild = VNode | string | number | bigint | boolean | null | undefined
export type ComponentChildren = ComponentChild | readonly ComponentChildren[]
export interface VNode<P = Record<string, unknown>> {
  readonly type: string | ((props: P) => ComponentChildren)
  readonly props: P & { children?: ComponentChildren }
  readonly key?: Key
}
export declare function h(type: unknown, props: Record<string, unknown> | null, ...children: ComponentChildren[]): VNode
export declare function render(tree: ComponentChild, parent: Element): void
export declare const Fragment: unknown
