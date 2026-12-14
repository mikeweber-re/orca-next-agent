// The slice of Preact's hook typings the panel uses.
export declare function useState<S>(initial: S | (() => S)): [S, (next: S | ((prev: S) => S)) => void]
export declare function useReducer<S, A>(reducer: (state: S, action: A) => S, initial: S): [S, (action: A) => void]
export declare function useEffect(effect: () => void | (() => void), inputs?: readonly unknown[]): void
export declare function useRef<T>(initial: T): { current: T }
