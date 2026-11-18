/** One row of the context breakdown the meter keeps: the engine's label and its tokens. */
export type Row = { name: string; tokens: number }

/** What the band draws from, trimmed out of `$.session.usage({ breakdown })`. */
export type Snapshot = {
  /** Exact input tokens of the last response; absent in a fresh or just-compacted window. */
  tokens?: number
  /** `tokens` over `window` as a whole percentage; absent with `tokens`. */
  percent?: number
  /** The model's context window, in tokens. */
  window: number
  /** The breakdown's own estimated total, shown while `tokens` is absent. */
  estimate: number
  /** The rows that occupy the window, in the engine's order. */
  used: Row[]
  /** Space left before auto-compaction. */
  free: number
  /** The auto-compact reserve; 0 when there is none. */
  buffer: number
  /** Tokens at which auto-compaction runs, or the window when it is off. */
  usable: number
}

declare module 'claude-code' {
  interface PluginState {
    'context-meter': {
      snapshot: Shaped<Snapshot | null>
      pins: Shaped<Record<string, number>>
    }
  }
}
