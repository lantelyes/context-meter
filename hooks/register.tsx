import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'

import type { Effort } from '../types'
import {
  assignPins,
  formatMinutes,
  identityRow,
  isEffort,
  layout,
  pickSegments,
  toIdentity,
  toSnapshot,
} from './meter'
import type { Run } from './meter'

// Bump a tag when the value's fields change: it declines what an earlier
// version stored, which outlives a reload.
const snapshot = atom({ plugin: 'context-meter', key: 'snapshot' } as const, null, {
  shape: 'snapshot-2',
})
const pins = atom({ plugin: 'context-meter', key: 'pins' } as const, {}, {
  shape: 'pins-1',
})
const identity = atom({ plugin: 'context-meter', key: 'identity' } as const, null, {
  shape: 'identity-1',
})
const effort = atom({ plugin: 'context-meter', key: 'effort' } as const, null, {
  shape: 'effort-1',
})

// How often the window is read with no event to prompt it: what raises none
// (a rewind, a branch switched in a shell) still shows within this long.
const POLL_MS = 5_000

// `summary` estimates the split locally and sends no request. A reading equal
// to the one held writes nothing, so a quiet poll redraws nothing.
// Whether a request has answered with exact tokens yet: before one, the engine
// has not picked the session's window.
let hasReading = false

async function measure($: EngineInterface): Promise<void> {
  const { context } = await $.session.usage({ breakdown: 'summary' })
  hasReading ||= context.tokens !== undefined
  const snap = toSnapshot(context, { isBeforeFirstReading: !hasReading })

  if (JSON.stringify(snap) === JSON.stringify(await read($, snapshot))) {
    return
  }
  await update($, pins, held => assignPins(held, pickSegments(snap)))
  await update($, snapshot, () => snap)
}

let isMeasuring = false
let isAskedAgain = false

// One measurement at a time: a call that arrives during one folds into a
// single further run, so the last event's reading is never the one dropped.
async function refresh($: EngineInterface): Promise<void> {
  if (isMeasuring) {
    isAskedAgain = true
    return
  }
  isMeasuring = true
  try {
    do {
      isAskedAgain = false
      await measure($)
    } while (isAskedAgain)
  } finally {
    isMeasuring = false
  }
}

let isIdentifying = false

// The model, the working copy and the elapsed minutes. The minutes change once
// a minute, so an unchanged poll writes nothing and the time still moves. A
// session with no disk has no working copy, and is drawn without one.
async function identify($: EngineInterface): Promise<void> {
  if (isIdentifying) {
    return
  }
  isIdentifying = true
  try {
    const [model, copy, usage, now] = await Promise.all([
      $.session.model(),
      $.vcs.detect({ path: '.' }).catch(() => null),
      $.session.usage(),
      $.clock.now(),
    ])
    const next = toIdentity(model, copy, usage.startedAt, now)

    if (JSON.stringify(next) !== JSON.stringify(await read($, identity))) {
      await update($, identity, () => next)
    }
  } finally {
    isIdentifying = false
  }
}

// Before the first request carries one, the effort the settings name, so the
// pips show from the start; each request's own level replaces it.
async function seedEffort($: EngineInterface): Promise<void> {
  const level: unknown = await $.settings.read({ key: 'effortLevel' })

  if (isEffort(level) && (await read($, effort)) === null) {
    await update($, effort, () => level)
  }
}

// How long a burst of events waits before one re-measure answers them all, and
// long enough for the engine to have installed what the event changed.
const SETTLE_MS = 200
let pending: Timer | undefined
let isIdentityPending = false

// Re-measures shortly, off the event's own path: a tool call or a command is
// never held up by the meter, and parallel calls fold into one measurement.
// Each hook that calls it passes the event on untouched, and should the meter
// fail, its `.catch` does the same.
function refreshSoon($: EngineInterface, options: { identity?: boolean } = {}): void {
  isIdentityPending ||= options.identity === true
  if (pending !== undefined) {
    return
  }
  pending = $.clock.after(SETTLE_MS, () => {
    pending = undefined
    void refresh($).catch(() => undefined)
    if (isIdentityPending) {
      isIdentityPending = false
      void identify($).catch(() => undefined)
    }
  })
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    // The first version pinned a text line under the prompt; these rows replace it.
    $.ui.status(undefined)
    await refresh($)
    // Not awaited: the session's start never waits on version control.
    void identify($).catch(() => undefined)
    void seedEffort($).catch(() => undefined)

    // Only where the rows are drawn and someone is there to see them. The
    // engine stops the timer at a reload, and this hook then starts the next.
    if (e.isInteractive && e.surface === 'terminal') {
      $.clock.every(POLL_MS, () => {
        void refresh($).catch(() => undefined)
        void identify($).catch(() => undefined)
      })
    }
    return next(e)
  })

  // The engine pushes this after each main-thread turn, and at no other time:
  // the hooks below cover what changes the window between those pushes.
  on('session.measure', async ($, e, next) => {
    await refresh($)

    return next(e)
  })

  // The effort each main-loop request carries; none on a model without effort.
  // A streaming event: the hook is a generator that passes the stream on whole.
  on('turn.step', async function* ($, e, next) {
    if (e.agentId === undefined) {
      const level: Effort | null = isEffort(e.effort) ? e.effort : null

      void read($, effort)
        .then(held => (held === level ? undefined : update($, effort, () => level)))
        .catch(() => undefined)
    }
    return yield* next(e)
  })

  // Within a turn: each finished tool call of the main loop has grown the window.
  on('tool.call', async ($, e, next) => {
    const result = await next(e)

    if (e.agentId === undefined) {
      refreshSoon($)
    }
    return result
  }).catch(($, e, next) => next(e))

  // Between turns: /compact, /clear and /model each change the window or its
  // fill, and /model the name on the first row.
  on('command.run', async ($, e, next) => {
    const result = await next(e)

    refreshSoon($, { identity: true })
    return result
  }).catch(($, e, next) => next(e))

  // A compaction by any road (the threshold's and a plugin's run no command).
  on('session.compact', async ($, e, next) => {
    const result = await next(e)
    const isInstalled =
      e.agentId === undefined && e.trigger !== 'precompute' && result.skip === undefined

    if (isInstalled) {
      refreshSoon($)
    }
    return result
  }).catch(($, e, next) => next(e))

  // The status line under the prompt: the meter's rows take the place of
  // whatever a `statusLine` command printed, cut to the rows the footer spares.
  on('ui.render', { component: 'StatusLine' }, async ($, e, next) => {
    if (e.surface !== 'terminal' || e.props.maxRows <= 0) {
      return next(e)
    }
    const snap = await read($, snapshot)

    if (snap === null) {
      return next(e)
    }

    const [held, who, level] = await Promise.all([
      read($, pins),
      read($, identity),
      read($, effort),
    ])
    // The footer's columns inside its padding: the rows fill them edge to edge.
    const width = Math.max(1, e.props.columns)
    const { bar, legendRow, summary } = layout(snap, held, width)
    const first = identityRow(
      {
        model: who?.model ?? '',
        ...(level === null ? {} : { effort: level }),
        ...(who?.repo === undefined ? {} : { repo: who.repo }),
        ...(who?.worktree === undefined ? {} : { worktree: who.worktree }),
        ...(who?.branch === undefined ? {} : { branch: who.branch }),
        ...(who === null ? {} : { elapsed: formatMinutes(who.minutes) }),
      },
      summary,
      width,
    )
    const rows: Run[][] = [first, bar, legendRow].slice(0, e.props.maxRows)
    const { Box, Text } = $.ui.resolve(e)

    return (
      <Box flexDirection="column">
        {rows.map(runs => (
          <Box flexDirection="row">
            {runs.map(run => (
              <Text
                color={run.color}
                backgroundColor={run.background}
                dimColor={run.isDim}
                weight={run.isBold ? 'bold' : undefined}
              >
                {run.text}
              </Text>
            ))}
          </Box>
        ))}
      </Box>
    )
  })
}
