import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'

import {
  AMBER,
  CORAL,
  assignPins,
  layout,
  pickSegments,
  toSnapshot,
} from './meter'

// Bump a tag when the value's fields change: it declines what an earlier
// version stored, which outlives a reload.
const snapshot = atom({ plugin: 'context-meter', key: 'snapshot' } as const, null, {
  shape: 'snapshot-1',
})
const pins = atom({ plugin: 'context-meter', key: 'pins' } as const, {}, {
  shape: 'pins-1',
})

const TONE_COLOR = { calm: undefined, amber: AMBER, coral: CORAL } as const
// Cells kept clear of the terminal's edges, so the rows never wrap.
const MARGIN = 4

// How often the window is read with no event to prompt it: what raises none
// (a rewind) still shows within this long.
const POLL_MS = 5_000

// `summary` estimates the split locally and sends no request. A reading equal
// to the one held writes nothing, so a quiet poll redraws nothing.
async function measure($: EngineInterface): Promise<void> {
  const { context } = await $.session.usage({ breakdown: 'summary' })
  const snap = toSnapshot(context)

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

// How long a burst of events waits before one re-measure answers them all, and
// long enough for the engine to have installed what the event changed.
const SETTLE_MS = 200
let pending: Timer | undefined

// Re-measures shortly, off the event's own path: a tool call or a command is
// never held up by the meter, and parallel calls fold into one measurement.
// Each hook that calls it passes the event on untouched, and should the meter
// fail, its `.catch` does the same.
function refreshSoon($: EngineInterface): void {
  if (pending !== undefined) {
    return
  }
  pending = $.clock.after(SETTLE_MS, () => {
    pending = undefined
    void refresh($).catch(() => undefined)
  })
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    // The first version pinned a text line under the prompt; these rows replace it.
    $.ui.status(undefined)
    await refresh($)

    // Only where the rows are drawn and someone is there to see them. The
    // engine stops the timer at a reload, and this hook then starts the next.
    if (e.isInteractive && e.surface === 'terminal') {
      $.clock.every(POLL_MS, () => {
        void refresh($).catch(() => undefined)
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

  // Within a turn: each finished tool call of the main loop has grown the window.
  on('tool.call', async ($, e, next) => {
    const result = await next(e)

    if (e.agentId === undefined) {
      refreshSoon($)
    }
    return result
  }).catch(($, e, next) => next(e))

  // Between turns: /compact, /clear and /model each change the window or its fill.
  on('command.run', async ($, e, next) => {
    const result = await next(e)

    refreshSoon($)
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

  // The hint line under the prompt: the engine's own line stays, the meter's
  // two rows go beneath it.
  on('ui.render', { component: 'PromptHint' }, async ($, e, next) => {
    const own = await next(e)
    const snap = await read($, snapshot)

    // Only the terminal lays the footer out in character cells.
    if (snap === null || e.surface !== 'terminal') {
      return own
    }

    const { Box, Text } = $.ui.resolve(e)
    const width = Math.max(1, (e.viewport?.columns ?? 80) - MARGIN)
    const { line, legend, summary } = layout(snap, await read($, pins), width)
    const toneColor = TONE_COLOR[summary.tone]

    return (
      <Box flexDirection="column">
        {own}
        <Box flexDirection="row" width={width}>
          {line.map(run => (
            <Text color={run.color} dimColor={run.isDim}>
              {run.text}
            </Text>
          ))}
        </Box>
        <Box flexDirection="row" justifyContent="space-between" width={width}>
          <Box flexDirection="row" gap={2}>
            {legend.map(entry => (
              <Box flexDirection="row">
                <Text color={entry.color}>■ </Text>
                <Text dimColor>{entry.label} </Text>
                <Text>{entry.value}</Text>
              </Box>
            ))}
          </Box>
          <Box flexDirection="row">
            <Text bold color={toneColor}>
              {summary.percent}
            </Text>
            <Text dimColor>
              {' · '}
              {summary.free}
            </Text>
            {summary.hint !== undefined && (
              <Text color={toneColor}>
                {' · '}
                {summary.hint}
              </Text>
            )}
          </Box>
        </Box>
      </Box>
    )
  })
}
