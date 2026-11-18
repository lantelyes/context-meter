import type { SessionContextUsage } from 'claude-code'

import type { Snapshot } from '../types'

// Pure layout for the band: no `$`, so every piece is testable on its own.

/** Colours a row is pinned to, in the order rows first reach the top four. */
export const PALETTE = [
  '#5b9dff',
  '#f0a04b',
  '#d5d8de',
  '#7a5cd6',
  '#4fd1c5',
  '#f28fb5',
] as const
export const OTHER = '#8d939e'
export const AMBER = '#f2b84b'
export const CORAL = '#ff7a6b'

/** How many rows get a segment of their own; the rest merge into `other`. */
export const TOP = 4

export type Tone = 'calm' | 'amber' | 'coral'
export type Pins = Readonly<Record<string, number>>
export type Segment = {
  name: string
  tokens: number
  kind: 'row' | 'other' | 'free' | 'buffer'
}
export type Run = { text: string; color?: string; isDim: boolean }
export type Entry = { label: string; value: string; color?: string }
export type Layout = {
  /** The bar: one run per segment, summing to the width. */
  line: Run[]
  /** The labelled rows that fit beside the summary, in the engine's order. */
  legend: Entry[]
  summary: { percent: string; free: string; hint?: string; tone: Tone }
}

const sum = (values: readonly number[]): number =>
  values.reduce((total, value) => total + value, 0)

/** 1_000_000 -> "1M", 184_320 -> "184k", 950 -> "950" */
export const short = (tokens: number): string => {
  if (tokens >= 999_500) {
    const millions = Math.round(tokens / 100_000) / 10
    return `${millions}M`
  }
  if (tokens >= 1_000) {
    return `${Math.round(tokens / 1_000)}k`
  }
  return String(Math.max(0, Math.round(tokens)))
}

/** Trims what `$.session.usage({ breakdown })` answered down to what is drawn. */
export const toSnapshot = (context: SessionContextUsage): Snapshot => {
  const { tokens, percent, window, breakdown } = context
  const exact = {
    ...(tokens === undefined ? {} : { tokens }),
    ...(percent === undefined ? {} : { percent }),
  }

  if (breakdown === undefined) {
    const used = tokens ?? 0

    return {
      ...exact,
      window,
      estimate: used,
      used: used > 0 ? [{ name: 'used', tokens: used }] : [],
      free: Math.max(0, window - used),
      buffer: 0,
      usable: window,
    }
  }

  const rows = breakdown.categories
  const of = (kind: 'free' | 'buffer'): number =>
    sum(rows.filter(row => row.kind === kind).map(row => row.tokens))
  const usable =
    breakdown.isAutoCompactEnabled &&
    breakdown.autoCompactThreshold !== undefined
      ? breakdown.autoCompactThreshold
      : breakdown.rawMaxTokens

  return {
    ...exact,
    window,
    estimate: breakdown.totalTokens,
    used: rows
      .filter(row => row.kind === 'used')
      .map(row => ({ name: row.name, tokens: row.tokens })),
    free: of('free'),
    buffer: of('buffer'),
    usable,
  }
}

/** Amber from 75% and coral from 90% of the space before auto-compaction. */
export const tone = (used: number, usable: number): Tone => {
  const share = usable > 0 ? used / usable : 0

  if (share >= 0.9) {
    return 'coral'
  }
  return share >= 0.75 ? 'amber' : 'calm'
}

/** The four largest rows in the engine's order, then other, free and buffer. */
export const pickSegments = (snap: Snapshot): Segment[] => {
  const live = snap.used.filter(row => row.tokens > 0)
  const top = new Set(
    [...live]
      .sort((a, b) => b.tokens - a.tokens)
      .slice(0, TOP)
      .map(row => row.name),
  )
  const other = sum(live.filter(row => !top.has(row.name)).map(row => row.tokens))

  return [
    ...live
      .filter(row => top.has(row.name))
      .map(row => ({ name: row.name, tokens: row.tokens, kind: 'row' as const })),
    ...(other > 0 ? [{ name: 'other', tokens: other, kind: 'other' as const }] : []),
    { name: 'free', tokens: Math.max(0, snap.free), kind: 'free' as const },
    ...(snap.buffer > 0
      ? [{ name: 'buffer', tokens: snap.buffer, kind: 'buffer' as const }]
      : []),
  ]
}

/** Gives each row its first free palette slot and never moves one already pinned. */
export const assignPins = (
  pins: Pins,
  segments: readonly Segment[],
): Record<string, number> => {
  const next: Record<string, number> = { ...pins }

  for (const segment of segments) {
    if (segment.kind === 'row' && next[segment.name] === undefined) {
      next[segment.name] = Object.keys(next).length % PALETTE.length
    }
  }
  return next
}

const colorOf = (segment: Segment, pins: Pins): string | undefined => {
  if (segment.kind === 'row') {
    return PALETTE[(pins[segment.name] ?? 0) % PALETTE.length]
  }
  return segment.kind === 'other' ? OTHER : undefined
}

/**
 * Splits `width` cells by weight: they always sum to `width`, and every
 * non-empty weight keeps at least one cell while there are cells to give.
 */
export const allotCells = (weights: readonly number[], width: number): number[] => {
  const total = sum(weights)
  const cells = weights.map(() => 0)

  if (total <= 0 || width <= 0) {
    return cells
  }

  const bySize = weights
    .map((weight, index) => ({ weight, index }))
    .filter(one => one.weight > 0)
    .sort((a, b) => b.weight - a.weight)

  // One cell each, largest first, for as long as the width lasts.
  for (const one of bySize.slice(0, width)) {
    cells[one.index] = 1
  }

  const left = width - Math.min(width, bySize.length)
  const wants = weights.map((weight, index) =>
    Math.max(0, (weight / total) * width - (cells[index] ?? 0)),
  )
  const wanted = sum(wants)

  if (left <= 0 || wanted <= 0) {
    return cells
  }

  const shares = wants.map(want => (want / wanted) * left)
  let given = 0

  shares.forEach((share, index) => {
    const whole = Math.floor(share)
    cells[index] = (cells[index] ?? 0) + whole
    given += whole
  })

  const byRemainder = shares
    .map((share, index) => ({ rest: share - Math.floor(share), index }))
    .sort((a, b) => b.rest - a.rest)

  for (const one of byRemainder.slice(0, left - given)) {
    cells[one.index] = (cells[one.index] ?? 0) + 1
  }
  return cells
}

const GAP = 2
// "■ " before a row's label.
const MARK = 2
// " · " between the parts of the summary.
const DOT = 3
// What is used: half a cell, sitting on the row's floor.
const BLOCK = '▄'
// What is free: an eighth of a cell, the line the blocks sit on.
const FLOOR = '▁'

const widthOf = (entries: readonly Entry[]): number =>
  sum(entries.map(entry => MARK + entry.label.length + 1 + entry.value.length)) +
  Math.max(0, entries.length - 1) * GAP

/** Drops the smallest labelled rows until the legend fits in `room` cells. */
export const fitLegend = (
  segments: readonly Segment[],
  pins: Pins,
  room: number,
): Entry[] => {
  const entryOf = (segment: Segment): Entry => {
    const color = colorOf(segment, pins)

    return {
      label: segment.name.toLowerCase(),
      value: short(segment.tokens),
      ...(color === undefined ? {} : { color }),
    }
  }
  let kept = segments.filter(
    segment => segment.kind === 'row' || segment.kind === 'other',
  )

  while (kept.length > 0 && widthOf(kept.map(entryOf)) > room) {
    const smallest = kept.reduce((least, one) =>
      one.tokens < least.tokens ? one : least,
    )
    kept = kept.filter(one => one !== smallest)
  }
  return kept.map(entryOf)
}

/** Everything drawn for one snapshot at one width: the bar, legend and summary. */
export const layout = (snap: Snapshot, pins: Pins, width: number): Layout => {
  const segments = pickSegments(snap)
  const held = assignPins(pins, segments)
  const used = snap.tokens ?? snap.estimate
  const level = tone(used, snap.usable)
  const share =
    snap.percent ?? (snap.window > 0 ? Math.round((used / snap.window) * 100) : 0)
  const percent = snap.tokens === undefined ? `≈ ${share}%` : `${share}%`
  const free = `${short(Math.max(0, snap.free))} free`
  const hint = level === 'coral' ? '/compact' : undefined
  const summaryWidth =
    percent.length + DOT + free.length + (hint === undefined ? 0 : DOT + hint.length)

  // The line shows what is used, row by row, and everything else as one rest.
  const filled = segments.filter(
    segment => segment.kind === 'row' || segment.kind === 'other',
  )
  const rest = sum(
    segments
      .filter(segment => segment.kind === 'free' || segment.kind === 'buffer')
      .map(segment => segment.tokens),
  )
  const cells = allotCells([...filled.map(segment => segment.tokens), rest], width)

  return {
    line: [
      ...filled.map((segment, index): Run => {
        const color = colorOf(segment, held)

        return {
          text: BLOCK.repeat(cells[index] ?? 0),
          ...(color === undefined ? {} : { color }),
          isDim: false,
        }
      }),
      { text: FLOOR.repeat(cells[filled.length] ?? 0), isDim: true },
    ].filter(run => run.text.length > 0),
    legend: fitLegend(segments, held, width - summaryWidth - GAP),
    summary: {
      percent,
      free,
      ...(hint === undefined ? {} : { hint }),
      tone: level,
    },
  }
}
