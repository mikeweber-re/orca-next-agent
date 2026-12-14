// htm's typings: bind it to a hyperscript function (Preact's h) to get a tagged template.
declare function htm<R>(this: (type: unknown, props: Record<string, unknown> | null, ...children: unknown[]) => R, strings: TemplateStringsArray, ...values: unknown[]): R | R[]
export default htm
