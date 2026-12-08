/** One row of the context breakdown the meter keeps: the engine's label and its tokens. */
export type Row = { name: string; tokens: number }

/** What the bar and the legend draw from, trimmed out of `$.session.usage({ breakdown })`. */
export type Snapshot = {
  /** Exact input tokens of the last response; absent in a fresh or just-compacted window. */
  tokens?: number
  /** The model's context window, in tokens. */
  window: number
  /** The breakdown's own estimated total, shown while `tokens` is absent. */
  estimate: number
  /** The rows that occupy the window, in the engine's order. */
  used: Row[]
  /** Space left before auto-compaction. */
  free: number
  /** Tokens at which auto-compaction runs, or the window when it is off. */
  usable: number
}

/** A reasoning effort level, as a main-loop request carried it. */
export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'

/** What the first row names: the model, where the session runs, and since when. */
export type Identity = {
  /** The main loop's model, as `/model` shows it. */
  model: string
  /** The repository's name: its main copy's folder. Absent outside version control. */
  repo?: string
  /** The worktree's folder, only where the session is not in the main copy. */
  worktree?: string
  /** The branch checked out; absent where the copy is on none. */
  branch?: string
  /** When the session began, in `$.clock.now()`'s milliseconds. */
  startedAt: number
  /** Whole minutes since `startedAt` at the last reading, so the time redraws once a minute. */
  minutes: number
}

declare module 'claude-code' {
  interface PluginState {
    'context-meter': {
      snapshot: Shaped<Snapshot | null>
      pins: Shaped<Record<string, number>>
      identity: Shaped<Identity | null>
      effort: Shaped<Effort | null>
    }
  }
}
