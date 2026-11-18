import type { SessionMessage, SessionUsage } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

import {
  PALETTE,
  allotCells,
  assignPins,
  layout,
  pickSegments,
  toSnapshot,
} from '../hooks/meter'

const WINDOW = 1_000_000
const THRESHOLD = 955_000
const FIXED = 14_000 + 21_000 + 41_000 + 7_000 + 5_000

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

/** What a compaction runs over and leaves: at least one message. */
const SUMMARY: SessionMessage[] = [{ role: 'user', text: 'summary', toolUses: [] }]

const HINT = (columns: number, surface: 'terminal' | 'desktop' = 'terminal') =>
  ({
    plugin: 'context-meter',
    surface,
    component: 'PromptHint',
    props: { isDraft: false, isWorking: false, hint: '? for shortcuts' },
    viewport: { columns, rows: 40 },
  }) as const

test('the summary and its tone follow the usable space', () => {
  const calm = layout(snap(310_000, 222_000), {}, 100).summary
  expect(calm.percent).toBe('31%')
  expect(calm.free).toBe('645k free')
  expect(calm.tone).toBe('calm')
  expect(calm.hint).toBe(undefined)

  // 726k is 76% of the 955k before auto-compact, and 73% of the window.
  const amber = layout(snap(726_000, 638_000), {}, 100).summary
  expect(amber.tone).toBe('amber')
  expect(amber.percent).toBe('73%')

  // 869k is 91% of the usable space, and 87% of the window.
  const coral = layout(snap(869_000, 781_000), {}, 100).summary
  expect(coral.tone).toBe('coral')
  expect(coral.hint).toBe('/compact')
})

test('a fresh window shows the estimate, marked approximate', () => {
  const { summary } = layout(snap(undefined, 8_000), {}, 100)

  expect(summary.percent).toBe('≈ 10%')
  expect(summary.free).toBe('859k free')
})

test('the four largest rows keep the engine order; the rest are other', () => {
  const segments = pickSegments(snap(310_000, 222_000))

  expect(segments.map(segment => segment.name)).toEqual([
    'System prompt',
    'System tools',
    'MCP tools',
    'Messages',
    'other',
    'free',
    'buffer',
  ])
  expect(segments.find(segment => segment.name === 'other')?.tokens).toBe(12_000)
  expect(segments.find(segment => segment.name === 'free')?.tokens).toBe(645_000)
})

test('the bar always sums to the width, used as blocks and the rest a floor line', () => {
  for (const width of [1, 3, 7, 40, 99, 180]) {
    const { line } = layout(snap(310_000, 222_000), {}, width)
    const drawn = line.reduce((cells, run) => cells + run.text.length, 0)

    expect(drawn).toBe(width)
  }

  const { line } = layout(snap(310_000, 222_000), {}, 100)
  const light = line.filter(run => run.isDim)

  // Free and buffer are one light run: 645k + 45k of a 1M window.
  expect(light.length).toBe(1)
  expect(light[0]?.text).toBe('▁'.repeat(69))
  expect(line.filter(run => !run.isDim).every(run => /^▄+$/.test(run.text))).toBe(true)
  expect(allotCells([1, 1_000, 0], 10)).toEqual([1, 9, 0])
  expect(allotCells([], 10)).toEqual([])
})

test('a narrow legend drops its smallest rows to leave room for the summary', () => {
  const wide = layout(snap(310_000, 222_000), {}, 120).legend
  const narrow = layout(snap(310_000, 222_000), {}, 40).legend
  const none = layout(snap(310_000, 222_000), {}, 20).legend

  expect(wide.map(entry => entry.label)).toEqual([
    'system prompt',
    'system tools',
    'mcp tools',
    'messages',
    'other',
  ])
  expect(narrow.map(entry => entry.label)).toEqual(['messages'])
  expect(none).toEqual([])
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

test('two rows are drawn under the engine line', async ($, on) => {
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => ({ value: usage(310_000, 222_000) }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)

    return <Text>engine</Text>
  })

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const ui = await $.ui.mount(HINT(124))

  expect((await ui.find({ type: 'Text', text: /^engine$/ }))?.text).toBe('engine')
  expect((await ui.find({ type: 'Text', text: /^31%$/ }))?.props.bold).toBe(true)
  expect((await ui.find({ type: 'Text', text: /free$/ }))?.text).toBe(' · 645k free')
  expect((await ui.find({ type: 'Text', text: /^messages/ }))?.text).toBe('messages ')

  const line = await ui.findAll({ type: 'Text', text: /^[▄▁]+$/ })
  expect(line.reduce((cells, run) => cells + run.text.length, 0)).toBe(120)
  await ui.unmount()
})

test('with nothing measured, or off the terminal, the engine line stands alone', async ($, on) => {
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => ({ value: usage(310_000, 222_000) }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)

    return <Text>engine</Text>
  })

  // Before any session.start there is no snapshot.
  const before = await $.ui.mount(HINT(124))
  expect((await before.findAll({ type: 'Text' })).map(one => one.text)).toEqual([
    'engine',
  ])
  await before.unmount()

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const desktop = await $.ui.mount(HINT(124, 'desktop'))
  expect((await desktop.findAll({ type: 'Text' })).map(one => one.text)).toEqual([
    'engine',
  ])
  await desktop.unmount()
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
    const ui = await $.ui.mount(HINT(124))
    const text = (await ui.find({ type: 'Text', text: /%$/ }))?.text

    await ui.unmount()
    return text
  }

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  expect(await percent()).toBe('31%')

  // A tool call of the main loop: measured once the burst has settled.
  now = usage(420_000, 332_000)
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await $.tool.call({ tool: 'Bash', command: 'pwd' })
  expect(await percent()).toBe('31%')
  await clock.advance(200)
  expect(await percent()).toBe('42%')

  // A subagent's call fills its own window, not this one.
  now = usage(500_000, 412_000)
  await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'a1' })
  await clock.advance(200)
  expect(await percent()).toBe('42%')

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
  let writes = 0
  const clock = mock.clock(on)

  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => ({ value: now }))
  on('ui.status', () => ({ value: undefined }))
  on('state.set', (_, e, next) => {
    writes += 1
    return next(e)
  })
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)

    return <Text>engine</Text>
  })

  const percent = async (): Promise<string | undefined> => {
    const ui = await $.ui.mount(HINT(124))
    const text = (await ui.find({ type: 'Text', text: /%$/ }))?.text

    await ui.unmount()
    return text
  }

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  expect(await percent()).toBe('31%')

  // Nothing moved: polls come and go and nothing is written.
  const atStart = writes
  await clock.advance(15_000)
  expect(writes).toBe(atStart)

  // A rewind: no event, and the next poll has it.
  now = usage(120_000, 32_000)
  await clock.advance(4_000)
  expect(await percent()).toBe('31%')
  await clock.advance(1_000)
  expect(await percent()).toBe('12%')
  expect(writes > atStart).toBe(true)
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
  now = usage(420_000, 332_000)
  await clock.advance(30_000)
  expect(reads).toBe(1)
})
