import type { SessionMessage, SessionUsage, TurnStepResult } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

import {
  COMPACTS,
  CYAN,
  EFFORT_LEVELS,
  FREE,
  PALETTE,
  allotCells,
  assignPins,
  elapsed,
  identityRow,
  layout,
  modelName,
  pickSegments,
  pips,
  summarize,
  toIdentity,
  toSnapshot,
} from '../hooks/meter'
import type { IdentityView, Run } from '../hooks/meter'

const WINDOW = 1_000_000
const THRESHOLD = 955_000
const FIXED = 14_000 + 21_000 + 41_000 + 7_000 + 5_000
const MINUTE = 60_000

/** A session's usage as the engine answers it: `used` exact, `messages` estimated. */
const usage = (used: number | undefined, messages: number): SessionUsage => {
  const total = FIXED + messages

  return {
    startedAt: 0,
    rateLimits: [],
    context: {
      ...(used === undefined
        ? {}
        : { tokens: used, percent: Math.round((used / WINDOW) * 100) }),
      window: WINDOW,
      breakdown: {
        categories: [
          { name: 'System prompt', tokens: 14_000, kind: 'used' },
          { name: 'System tools', tokens: 21_000, kind: 'used' },
          { name: 'MCP tools', tokens: 41_000, kind: 'used' },
          { name: 'Memory files', tokens: 7_000, kind: 'used' },
          { name: 'Skills', tokens: 5_000, kind: 'used' },
          { name: 'Messages', tokens: messages, kind: 'used' },
          { name: 'MCP tools (deferred)', tokens: 90_000, kind: 'deferred' },
          { name: 'Free space', tokens: THRESHOLD - total, kind: 'free' },
          { name: 'Autocompact buffer', tokens: WINDOW - THRESHOLD, kind: 'buffer' },
        ].map(row => ({
          ...row,
          color: 'inactive',
          isDeferred: row.kind === 'deferred',
        })) as NonNullable<SessionUsage['context']['breakdown']>['categories'],
        totalTokens: total,
        maxTokens: WINDOW,
        rawMaxTokens: WINDOW,
        autocompactSource: 'model-default',
        percentage: Math.round((total / WINDOW) * 100),
        gridRows: [],
        model: 'test',
        memoryFiles: [],
        mcpTools: [],
        agents: [],
        autoCompactThreshold: THRESHOLD,
        isAutoCompactEnabled: true,
        apiUsage: null,
      },
    },
  }
}

const snap = (used: number | undefined, messages: number) =>
  toSnapshot(usage(used, messages).context)

const textOf = (runs: readonly Run[]): string => runs.map(run => run.text).join('')

/** What a compaction runs over and leaves: at least one message. */
const SUMMARY: SessionMessage[] = [{ role: 'user', text: 'summary', toolUses: [] }]

/** A worktree of the repository `shop`, as `vcs.detect` answers it. */
const WORKTREE = {
  vcs: 'git',
  root: '/src/shop/.claude/worktrees/checkout-redesign',
  mainRoot: '/src/shop',
  revision: 'abc123',
  branch: 'fix/checkout-address-autocomplete',
  defaultBranch: 'main',
  remote: null,
}

// The test engine asks about the mod's own folder, and a hook's answer must
// be that folder or one above it: the worktree is the folder asked about.
const worktreeAt = (path: string, branch: string) => ({ ...WORKTREE, root: path, branch })
const nameOf = (path: string): string => path.split('/').pop() ?? path

const VIEW: IdentityView = {
  model: 'Opus 5.5',
  effort: 'high',
  repo: 'shop',
  worktree: 'checkout-redesign',
  branch: 'fix/checkout-address-autocomplete',
  elapsed: '6m',
}

const STATUS = (maxRows: number, columns = 124, surface: 'terminal' | 'desktop' = 'terminal') =>
  ({
    plugin: 'context-meter',
    surface,
    component: 'StatusLine',
    props: { text: 'from the command', isManaged: false, isWorking: false, maxRows, columns },
    viewport: { columns, rows: 40 },
  }) as const

const STEP_RESULT: TurnStepResult = {
  turnId: 't1',
  index: 0,
  answer: '',
  toolUses: [],
  stopReason: 'end_turn',
  usage: null,
}

test('the summary is the share of the space before compaction, and its tone', () => {
  const calm = summarize(snap(310_000, 222_000))
  // 310k of the 955k before auto-compaction.
  expect(calm.percent).toBe('32%')
  expect(calm.detail).toBe(' used · 645k left')
  expect(calm.tone).toBe('calm')
  expect(calm.hint).toBe(undefined)

  const amber = summarize(snap(726_000, 638_000))
  expect(amber.tone).toBe('amber')
  expect(amber.percent).toBe('76%')

  const coral = summarize(snap(869_000, 781_000))
  expect(coral.tone).toBe('coral')
  expect(coral.percent).toBe('91%')
  expect(coral.hint).toBe('/compact')
})

test('a fresh window shows the estimate, marked approximate', () => {
  const summary = summarize(snap(undefined, 8_000))

  expect(summary.percent).toBe('≈ 10%')
  expect(summary.detail).toBe(' used · 859k left')
})

test('before the first reading the window is assumed to be the default, unless already past it', () => {
  // The engine answers the whole 1M until a request has picked the window.
  const first = { isBeforeFirstReading: true }
  const fresh = summarize(toSnapshot(usage(undefined, 8_000).context, first))
  const resumed = summarize(toSnapshot(usage(undefined, 400_000).context, first))

  expect(fresh.percent).toBe('≈ 26%')
  expect(fresh.detail).toBe(' used · 271k left')
  expect(resumed.percent).toBe('≈ 51%')
  expect(resumed.detail).toBe(' used · 467k left')
})

test('a model id reads as its name', () => {
  expect(modelName('claude-fable-5-2')).toBe('Fable 5.2')
  expect(modelName('claude-opus-5-5[1m]')).toBe('Opus 5.5 1M')
  expect(modelName('claude-haiku-5-5-20261001')).toBe('Haiku 5.5')
  expect(modelName('some-other-model')).toBe('some-other-model')
})

test('the four largest rows keep the engine order; the rest are other; no buffer', () => {
  const segments = pickSegments(snap(310_000, 222_000))

  expect(segments.map(segment => segment.name)).toEqual([
    'System prompt',
    'System tools',
    'MCP tools',
    'Messages',
    'other',
    'free',
  ])
  expect(segments.find(segment => segment.name === 'other')?.tokens).toBe(12_000)
  expect(segments.find(segment => segment.name === 'free')?.tokens).toBe(645_000)
})

test('the bar sums to the width and spans used and free, not the buffer', () => {
  for (const width of [1, 3, 7, 40, 99, 180]) {
    const { bar } = layout(snap(310_000, 222_000), {}, width)

    expect(bar.reduce((cells, run) => cells + run.text.length, 0)).toBe(width)
  }

  const { bar } = layout(snap(310_000, 222_000), {}, 100)

  // Solid cells: spaces on a background, every one coloured.
  expect(bar.every(run => /^ +$/.test(run.text) && run.background !== undefined)).toBe(true)
  // Free is the last run: 645k of the 955k before compaction, not of the 1M window.
  expect(bar.at(-1)?.background).toBe(FREE)
  expect(bar.at(-1)?.text.length).toBe(68)
  expect(allotCells([1, 1_000, 0], 10)).toEqual([1, 9, 0])
  expect(allotCells([], 10)).toEqual([])
})

test('a narrow legend drops its smallest rows to leave room for the compaction mark', () => {
  const wide = layout(snap(310_000, 222_000), {}, 120)
  const narrow = layout(snap(310_000, 222_000), {}, 40)
  const none = layout(snap(310_000, 222_000), {}, 20)

  expect(wide.legend.map(entry => entry.label)).toEqual([
    'system prompt',
    'system tools',
    'mcp tools',
    'messages',
    'other',
  ])
  expect(narrow.legend.map(entry => entry.label)).toEqual(['messages'])
  expect(none.legend).toEqual([])

  for (const { legendRow } of [wide, narrow, none]) {
    expect(legendRow.at(-1)?.text).toBe(COMPACTS)
  }
  expect(textOf(wide.legendRow).length).toBe(120)
  expect(textOf(narrow.legendRow).length).toBe(40)
  expect(textOf(none.legendRow)).toBe(`${' '.repeat(10)}${COMPACTS}`)
})

test('a row keeps its colour when sizes swap', () => {
  const early = pickSegments(snap(94_000, 6_000))
  const pins = assignPins({}, early)
  const late = layout(snap(310_000, 222_000), pins, 120)
  const colorOf = (label: string) =>
    late.legend.find(entry => entry.label === label)?.color

  // Early on Memory files is in the top four and Messages is the fifth row in.
  expect(pins['Memory files']).toBe(3)
  expect(colorOf('mcp tools')).toBe(PALETTE[pins['MCP tools'] ?? -1])
  expect(colorOf('system tools')).toBe(PALETTE[pins['System tools'] ?? -1])
  expect(colorOf('messages')).toBe(PALETTE[4])
})

test('the pips fill one per effort level, and are absent without one', () => {
  EFFORT_LEVELS.forEach((level, index) => {
    const runs = pips(level)

    expect(textOf(runs)).toBe('━'.repeat(index + 1) + '─'.repeat(4 - index))
    expect(runs[0]?.color).toBe(CYAN)
  })
  expect(pips(undefined)).toEqual([])
  expect(textOf(identityRow({ ...VIEW, effort: undefined }, summarize(snap(310_000, 222_000)), 160)))
    .not.toContain('━')
})

test('elapsed time reads in minutes, then hours and minutes', () => {
  expect(elapsed(0, 0)).toBe('0m')
  expect(elapsed(0, 6 * MINUTE + 59_000)).toBe('6m')
  expect(elapsed(0, 72 * MINUTE)).toBe('1h 12m')
  expect(elapsed(0, 120 * MINUTE)).toBe('2h 0m')
  expect(elapsed(5_000, 0)).toBe('0m')
})

test('the repository is the main copy, and a worktree is named only off it', () => {
  expect(toIdentity('Opus 5.5', WORKTREE, 0, 6 * MINUTE)).toEqual({
    model: 'Opus 5.5',
    repo: 'shop',
    worktree: 'checkout-redesign',
    branch: 'fix/checkout-address-autocomplete',
    startedAt: 0,
    minutes: 6,
  })
  expect(
    toIdentity('Opus 5.5', { root: '/src/shop', mainRoot: '/src/shop', branch: 'main' }, 0, 0),
  ).toEqual({ model: 'Opus 5.5', repo: 'shop', branch: 'main', startedAt: 0, minutes: 0 })
  expect(toIdentity('Opus 5.5', { root: '/src/x/', mainRoot: null, branch: null }, 0, 0)).toEqual(
    { model: 'Opus 5.5', repo: 'x', startedAt: 0, minutes: 0 },
  )
  expect(toIdentity('Opus 5.5', null, 0, 0)).toEqual({
    model: 'Opus 5.5',
    startedAt: 0,
    minutes: 0,
  })
})

test('the first row fits its width, giving up the branch, then the worktree, then the effort label', () => {
  const summary = summarize(snap(310_000, 222_000))
  const at = (width: number) => {
    const runs = identityRow(VIEW, summary, width)

    expect(textOf(runs).length).toBe(width)
    expect(width < 22 || textOf(runs).endsWith('32% used · 645k left')).toBe(true)
    return textOf(runs)
  }

  // At these widths everything fits.
  for (const width of [156, 116]) {
    expect(at(width)).toContain(
      'Opus 5.5 ━━━── high  shop ▸ checkout-redesign  ⎇ fix/checkout-address-autocomplete  6m',
    )
  }

  // 80 columns: the branch goes first.
  const eighty = at(76)
  expect(eighty).not.toContain('⎇')
  expect(eighty).toContain('Opus 5.5 ━━━── high  shop ▸ checkout-redesign  6m')

  // Then the worktree, then the effort's label; the model stays.
  expect(at(60)).toContain('Opus 5.5 ━━━── high  shop  6m')
  expect(at(48)).toContain('Opus 5.5 ━━━──  shop  6m')

  // Narrower still, the model's name is cut and the summary stays whole.
  expect(at(26).startsWith('Opus  ')).toBe(true)
  expect(at(10)).toBe('32% used ·')
})

test('the status line draws three rows in place of the command, cut to the rows it has', async ($, on) => {
  mock.clock(on, { now: 6 * MINUTE })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => ({ value: usage(310_000, 222_000) }))
  on('session.model', () => ({ value: 'Opus 5.5' }))
  let asked = ''
  on('vcs.detect', (_, e) => {
    asked = e.path
    return worktreeAt(e.path, WORKTREE.branch)
  })
  on('ui.status', () => ({ value: undefined }))
  on('turn.step', async function* () {
    return STEP_RESULT
  })
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)

    return <Text>engine</Text>
  })

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  // The effort a main-loop request carries; a subagent's is its own.
  const drain = async (effort: 'low' | 'high', agentId?: string) => {
    const stream = $.turn.step({
      turnId: 't1',
      index: 0,
      model: 'opus',
      effort,
      messageCount: 1,
      ...(agentId === undefined ? {} : { agentId }),
    })
    for await (const _ of stream) {
      // Read to its end.
    }
    return stream.result
  }
  await drain('high')
  await drain('low', 'a1')

  const three = await $.ui.mount(STATUS(3))
  const texts = await three.findAll({ type: 'Text' })
  const joined = texts.map(one => one.text).join('')

  expect(joined).not.toContain('engine')
  expect(joined).toContain(
    `Opus 5.5 ━━━── high  shop ▸ ${nameOf(asked)}  ⎇ fix/checkout-address-autocomplete  6m`,
  )
  expect((await three.find({ type: 'Text', text: /^32%$/ }))?.props.weight).toBe('bold')
  expect((await three.find({ type: 'Text', text: /^ used/ }))?.text).toBe(' used · 645k left')
  expect((await three.find({ type: 'Text', text: /^messages/ }))?.text).toBe('messages ')
  expect((await three.find({ type: 'Text', text: COMPACTS }))?.props.dimColor).toBe(true)

  const bar = texts.filter(one => one.props.backgroundColor !== undefined)
  // The rows fill the footer's columns, its padding already outside them.
  expect(bar.reduce((cells, run) => cells + run.text.length, 0)).toBe(124)
  expect(bar.at(-1)?.props.backgroundColor).toBe(FREE)
  await three.unmount()

  // Two rows: the legend goes.
  const two = await $.ui.mount(STATUS(2))
  expect(await two.find({ type: 'Text', text: COMPACTS })).toBe(undefined)
  expect(
    (await two.findAll({ type: 'Text' })).some(one => one.props.backgroundColor !== undefined),
  ).toBe(true)
  await two.unmount()

  // One row: the first alone.
  const one = await $.ui.mount(STATUS(1))
  const only = await one.findAll({ type: 'Text' })
  expect(only.some(run => run.props.backgroundColor !== undefined)).toBe(false)
  expect(only.map(run => run.text).join('')).toContain('Opus 5.5')
  await one.unmount()

  // No rows to spare: the engine's own answer.
  const none = await $.ui.mount(STATUS(0))
  expect((await none.findAll({ type: 'Text' })).map(run => run.text)).toEqual(['engine'])
  await none.unmount()
})

test('with nothing measured the status line is the engine’s', async ($, on) => {
  on('session.usage', () => ({ value: usage(310_000, 222_000) }))
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)

    return <Text>engine</Text>
  })

  // Before any session.start there is no snapshot.
  const before = await $.ui.mount(STATUS(3))
  expect((await before.findAll({ type: 'Text' })).map(one => one.text)).toEqual(['engine'])
  await before.unmount()
})

test('the rows follow the window between turns and within one', async ($, on) => {
  // What the engine would answer now; nothing raises `session.measure` here.
  let now = usage(310_000, 222_000)
  const clock = mock.clock(on)

  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => ({ value: now }))
  on('ui.status', () => ({ value: undefined }))
  on('tool.call', () => ({ result: {} }))
  on('command.run', () => ({}))
  on('session.compact', (_, e) =>
    e.instructions === 'veto' ? { skip: 'vetoed' } : { messages: e.messages },
  )
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)

    return <Text>engine</Text>
  })

  const percent = async (): Promise<string | undefined> => {
    const ui = await $.ui.mount(STATUS(3))
    const text = (await ui.find({ type: 'Text', text: /%$/ }))?.text

    await ui.unmount()
    return text
  }

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  expect(await percent()).toBe('32%')

  // A tool call of the main loop: measured once the burst has settled.
  now = usage(420_000, 332_000)
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await $.tool.call({ tool: 'Bash', command: 'pwd' })
  expect(await percent()).toBe('32%')
  await clock.advance(200)
  expect(await percent()).toBe('44%')

  // A subagent's call fills its own window, not this one.
  now = usage(500_000, 412_000)
  await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'a1' })
  await clock.advance(200)
  expect(await percent()).toBe('44%')

  // /compact: the window is read again with no prompt sent.
  now = usage(undefined, 8_000)
  await $.command.run({
    command: 'compact',
    args: '',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 124 },
  })
  await clock.advance(200)
  expect(await percent()).toBe('≈ 10%')

  // The threshold's compaction runs no command.
  now = usage(undefined, 30_000)
  await $.session.compact({ trigger: 'auto', messages: SUMMARY })
  await clock.advance(200)
  expect(await percent()).toBe('≈ 12%')

  // One a hook vetoed, or computed ahead of time, changes nothing.
  now = usage(640_000, 552_000)
  await $.session.compact({ trigger: 'manual', instructions: 'veto', messages: SUMMARY })
  await $.session.compact({ trigger: 'precompute', messages: SUMMARY })
  await clock.advance(200)
  expect(await percent()).toBe('≈ 12%')
})

test('a change no event announces shows at the next poll, and a quiet poll writes nothing', async ($, on) => {
  let now = usage(310_000, 222_000)
  let branch = 'main'
  let writes = 0
  const clock = mock.clock(on)

  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => ({ value: now }))
  on('session.model', () => ({ value: 'Opus 5.5' }))
  on('vcs.detect', (_, e) => worktreeAt(e.path, branch))
  on('ui.status', () => ({ value: undefined }))
  on('state.set', (_, e, next) => {
    writes += 1
    return next(e)
  })
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)

    return <Text>engine</Text>
  })

  const row = async (): Promise<string> => {
    const ui = await $.ui.mount(STATUS(1))
    const text = (await ui.findAll({ type: 'Text' })).map(one => one.text).join('')

    await ui.unmount()
    return text
  }

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  // The identity is read off the start's path: let it land.
  await clock.advance(0)
  expect(await row()).toContain('⎇ main  0m')
  expect(await row()).toContain('32%')

  // Nothing moved within the minute: polls come and go and nothing is written.
  const atStart = writes
  await clock.advance(55_000)
  expect(writes).toBe(atStart)

  // The minute turns: one write, and the time moves.
  await clock.advance(5_000)
  expect(writes).toBe(atStart + 1)
  expect(await row()).toContain('⎇ main  1m')

  // A rewind and a branch switched in a shell: no event, and the next poll has both.
  now = usage(120_000, 32_000)
  branch = 'feature'
  await clock.advance(4_000)
  expect(await row()).toContain('32%')
  await clock.advance(1_000)
  expect(await row()).toContain('13%')
  expect(await row()).toContain('⎇ feature  1m')
})

test('no poll runs where the rows are not drawn', async ($, on) => {
  let now = usage(310_000, 222_000)
  let reads = 0
  const clock = mock.clock(on)

  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => {
    reads += 1
    return { value: now }
  })
  on('ui.status', () => ({ value: undefined }))

  await $.session.start({ cwd: '/', surface: null, isInteractive: false })
  await clock.advance(0)
  const atStart = reads
  now = usage(420_000, 332_000)
  await clock.advance(30_000)
  expect(reads).toBe(atStart)
})
