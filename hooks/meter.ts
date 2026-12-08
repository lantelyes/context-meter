import type { SessionContextUsage, VcsWorkingCopy } from 'claude-code'

import type { Effort, Identity, Snapshot } from '../types'

// Pure layout for the status line: no `$`, so every piece is testable on its own.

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
export const CYAN = '#56c8d8'
export const GREEN = '#58c295'
/** The cells of the bar no category fills yet. */
export const FREE = '#2a2930'

/** How many rows get a segment of their own; the rest merge into `other`. */
export const TOP = 4

/** The effort levels in order: the pips fill one per level. */
export const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const

/** The mark at the right of the legend, under where the bar ends. */
export const COMPACTS = 'compacts ┘'

export type Tone = 'calm' | 'amber' | 'coral'
export type Pins = Readonly<Record<string, number>>
export type Segment = {
  name: string
  tokens: number
  kind: 'row' | 'other' | 'free'
}
export type Run = {
  text: string
  color?: string
  background?: string
  isDim?: boolean
  isBold?: boolean
}
export type Entry = { label: string; value: string; color?: string }
export type Summary = {
  /** `33%`, or `≈ 33%` while the figure is an estimate. */
  percent: string
  /** ` used · 244k left` */
  detail: string
  hint?: string
  tone: Tone
}
export type Layout = {
  /** The bar: one run per category, then the free cells, summing to the width. */
  bar: Run[]
  /** The labelled rows that fit beside the compaction mark, in the engine's order. */
  legend: Entry[]
  /** The legend drawn as one row of the width, the compaction mark at its end. */
  legendRow: Run[]
  summary: Summary
}
/** What the first row names, as the render hook has it at the moment it draws. */
export type IdentityView = {
  model: string
  effort?: Effort
  repo?: string
  worktree?: string
  branch?: string
  elapsed?: string
}

export const TONE_COLOR = { calm: undefined, amber: AMBER, coral: CORAL } as const

const sum = (values: readonly number[]): number =>
  values.reduce((total, value) => total + value, 0)

const widthOfRuns = (runs: readonly Run[]): number =>
  sum(runs.map(run => run.text.length))

const pad = (cells: number): Run => ({ text: ' '.repeat(Math.max(0, cells)) })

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

export const isEffort = (value: unknown): value is Effort =>
  EFFORT_LEVELS.some(level => level === value)

/** low -> one cyan pip of five, max -> all five; none without an effort. */
export const pips = (effort: Effort | undefined): Run[] => {
  if (effort === undefined) {
    return []
  }
  const filled = EFFORT_LEVELS.indexOf(effort) + 1
  const runs: Run[] = [
    { text: '━'.repeat(filled), color: CYAN },
    { text: '─'.repeat(EFFORT_LEVELS.length - filled), isDim: true },
  ]
  return runs.filter(run => run.text.length > 0)
}

/** Whole minutes from `startedAt` to `now`, never negative. */
export const minutesSince = (startedAt: number, now: number): number =>
  Math.max(0, Math.floor((now - startedAt) / 60_000))

/** 6 -> "6m", 72 -> "1h 12m" */
export const formatMinutes = (minutes: number): string =>
  minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`

/** How long the session has run: `6m`, or `1h 12m` past an hour. */
export const elapsed = (startedAt: number, now: number): string =>
  formatMinutes(minutesSince(startedAt, now))

const basename = (path: string): string =>
  path.split(/[\\/]+/).filter(part => part.length > 0).pop() ?? path

/** claude-fable-5-2 -> "Fable 5.2", claude-opus-5-5[1m] -> "Opus 5.5 1M"; any other id as given. */
export const modelName = (id: string): string => {
  const match = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(\[1m\])?$/i.exec(id)

  if (match === null) {
    return id
  }
  const [, family = '', major = '', minor, long] = match
  const version = minor === undefined ? major : `${major}.${minor}`

  return `${family.charAt(0).toUpperCase()}${family.slice(1)} ${version}${long ? ' 1M' : ''}`
}

/**
 * What the first row names, from the session's model, the working copy the
 * session is in, and when it began. The worktree is named only where it is
 * not the repository's main copy.
 */
export const toIdentity = (
  model: string,
  copy: Pick<VcsWorkingCopy, 'root' | 'mainRoot' | 'branch'> | null,
  startedAt: number,
  now: number,
): Identity => {
  const main = copy === null ? undefined : (copy.mainRoot ?? copy.root)
  const isWorktree = copy !== null && copy.mainRoot !== null && copy.mainRoot !== copy.root

  return {
    model: modelName(model),
    ...(main === undefined ? {} : { repo: basename(main) }),
    ...(isWorktree ? { worktree: basename(copy.root) } : {}),
    ...(copy?.branch ? { branch: copy.branch } : {}),
    startedAt,
    minutes: minutesSince(startedAt, now),
  }
}

/** Trims what `$.session.usage({ breakdown })` answered down to what is drawn. */
/** Claude Code's default (`auto`) window, and where it compacts. */
export const AUTO_WINDOW = 400_000
export const AUTO_THRESHOLD = 367_000

export const toSnapshot = (
  context: SessionContextUsage,
  { isBeforeFirstReading = false }: { isBeforeFirstReading?: boolean } = {},
): Snapshot => {
  const { tokens, window, breakdown } = context
  const exact = tokens === undefined ? {} : { tokens }

  if (breakdown === undefined) {
    const used = tokens ?? 0

    return {
      ...exact,
      window,
      estimate: used,
      used: used > 0 ? [{ name: 'used', tokens: used }] : [],
      free: Math.max(0, window - used),
      usable: window,
    }
  }

  const rows = breakdown.categories
  // Until a session's first request the engine has not picked its window and
  // answers the model's whole one. Claude Code's `auto` default compacts at
  // 367k of 400k, so assume that, unless the context is already past it, as a
  // resumed session's can be. The first request's reading replaces it. A window
  // that is only empty again (just compacted) keeps the engine's figure.
  const isProvisional =
    isBeforeFirstReading &&
    tokens === undefined &&
    breakdown.isAutoCompactEnabled &&
    breakdown.rawMaxTokens > AUTO_WINDOW &&
    breakdown.totalTokens < AUTO_THRESHOLD
  const usable = isProvisional
    ? AUTO_THRESHOLD
    : breakdown.isAutoCompactEnabled && breakdown.autoCompactThreshold !== undefined
      ? breakdown.autoCompactThreshold
      : breakdown.rawMaxTokens

  return {
    ...exact,
    window,
    estimate: breakdown.totalTokens,
    used: rows
      .filter(row => row.kind === 'used')
      .map(row => ({ name: row.name, tokens: row.tokens })),
    free: isProvisional
      ? AUTO_THRESHOLD - breakdown.totalTokens
      : sum(rows.filter(row => row.kind === 'free').map(row => row.tokens)),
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

/** The four largest rows in the engine's order, then other and free. */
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

const colorOf = (segment: Segment, pins: Pins): string => {
  if (segment.kind === 'row') {
    return PALETTE[(pins[segment.name] ?? 0) % PALETTE.length] ?? OTHER
  }
  return segment.kind === 'other' ? OTHER : FREE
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
const DOT = ' · '

const widthOf = (entries: readonly Entry[]): number =>
  sum(entries.map(entry => MARK + entry.label.length + 1 + entry.value.length)) +
  Math.max(0, entries.length - 1) * GAP

/** Drops the smallest labelled rows until the legend fits in `room` cells. */
export const fitLegend = (
  segments: readonly Segment[],
  pins: Pins,
  room: number,
): Entry[] => {
  const entryOf = (segment: Segment): Entry => ({
    label: segment.name.toLowerCase(),
    value: short(segment.tokens),
    color: colorOf(segment, pins),
  })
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

/** The share of the space before compaction in use, and what is left of it. */
export const summarize = (snap: Snapshot): Summary => {
  const used = snap.tokens ?? snap.estimate
  const level = tone(used, snap.usable)
  const share = snap.usable > 0 ? Math.round((used / snap.usable) * 100) : 0

  return {
    percent: snap.tokens === undefined ? `≈ ${share}%` : `${share}%`,
    detail: ` used${DOT}${short(Math.max(0, snap.free))} left`,
    ...(level === 'coral' ? { hint: '/compact' } : {}),
    tone: level,
  }
}

const summaryRuns = (summary: Summary): Run[] => [
  { text: summary.percent, color: TONE_COLOR[summary.tone], isBold: true },
  { text: summary.detail, isDim: true },
  ...(summary.hint === undefined
    ? []
    : [{ text: `${DOT}${summary.hint}`, color: TONE_COLOR[summary.tone] }]),
]

/** Keeps the first `width` cells of a row, cutting the run that crosses it. */
const cut = (runs: readonly Run[], width: number): Run[] => {
  const kept: Run[] = []
  let room = width

  for (const run of runs) {
    if (room <= 0) {
      break
    }
    kept.push(run.text.length <= room ? run : { ...run, text: run.text.slice(0, room) })
    room -= run.text.length
  }
  return kept.filter(run => run.text.length > 0)
}

/** Everything the bar and the legend draw for one snapshot at one width. */
export const layout = (snap: Snapshot, pins: Pins, width: number): Layout => {
  const segments = pickSegments(snap)
  const held = assignPins(pins, segments)

  // Used and free alone: the bar ends where auto-compaction runs.
  const cells = allotCells(
    segments.map(segment => segment.tokens),
    width,
  )
  const bar = segments
    .map((segment, index): Run => ({
      text: ' '.repeat(cells[index] ?? 0),
      background: colorOf(segment, held),
    }))
    .filter(run => run.text.length > 0)

  const legend = fitLegend(segments, held, width - COMPACTS.length - GAP)
  const entries = legend.flatMap((entry, index): Run[] => [
    ...(index > 0 ? [pad(GAP)] : []),
    { text: '■ ', ...(entry.color === undefined ? {} : { color: entry.color }) },
    { text: `${entry.label} `, isDim: true },
    { text: entry.value },
  ])
  const legendRow =
    width < COMPACTS.length
      ? []
      : [
          ...entries,
          pad(width - widthOfRuns(entries) - COMPACTS.length),
          { text: COMPACTS, isDim: true },
        ].filter(run => run.text.length > 0)

  return { bar, legend, legendRow, summary: summarize(snap) }
}

// What the first row gives up as it narrows, first to last. The model and
// the summary always stay.
const DROPS = ['branch', 'worktree', 'effortLabel', 'elapsed', 'repo', 'pips'] as const
type Part = (typeof DROPS)[number]

const leftRuns = (view: IdentityView, dropped: ReadonlySet<Part>): Run[] => {
  const shows = (part: Part): boolean => !dropped.has(part)
  const runs: Run[] = [{ text: view.model, color: CYAN }]

  if (view.effort !== undefined && shows('pips')) {
    runs.push(pad(1), ...pips(view.effort))
    if (shows('effortLabel')) {
      runs.push({ text: ` ${view.effort}`, isDim: true })
    }
  }
  if (view.repo !== undefined && shows('repo')) {
    runs.push(pad(GAP), { text: view.repo, isDim: true })
    if (view.worktree !== undefined && shows('worktree')) {
      runs.push({ text: ' ▸ ', isDim: true }, { text: view.worktree })
    }
  }
  if (view.branch !== undefined && shows('branch')) {
    runs.push(pad(GAP), { text: `⎇ ${view.branch}`, color: GREEN })
  }
  if (view.elapsed !== undefined && shows('elapsed')) {
    runs.push(pad(GAP), { text: view.elapsed, isDim: true })
  }
  return runs.filter(run => run.text.length > 0)
}

/**
 * The first row: who and where on the left, the summary flush right, exactly
 * `width` cells. As the width shrinks the branch goes first, then the
 * worktree, the effort's label, the elapsed time, the repository and the
 * pips; past that the model's name is cut, and the summary is cut last.
 */
export const identityRow = (view: IdentityView, summary: Summary, width: number): Run[] => {
  const right = summaryRuns(summary)
  const rightWidth = widthOfRuns(right)
  const dropped = new Set<Part>()

  for (const part of [undefined, ...DROPS]) {
    if (part !== undefined) {
      dropped.add(part)
    }
    const left = leftRuns(view, dropped)
    const room = width - widthOfRuns(left) - rightWidth

    if (room >= GAP) {
      return [...left, pad(room), ...right]
    }
  }

  // Only the model and the summary are left: cut the model to what fits.
  const model = cut([{ text: view.model, color: CYAN }], width - GAP - rightWidth)
  const room = width - widthOfRuns(model) - rightWidth

  return cut([...model, pad(room), ...right], width)
}
