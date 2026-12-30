import { expect, mock, test } from 'claude-code/testing'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const NOW = Date.parse('2026-11-26T12:00:00Z')
const iso = (ms: number) => new Date(ms).toISOString()

type On = Parameters<Parameters<typeof test>[1]>[1]
type Engine = Parameters<Parameters<typeof test>[1]>[0]

const props = (bodyColumns = 100, hasSurvey = false) => ({
  hasSurvey,
  isWorking: false,
  maxRows: 12,
  bodyColumns,
  scroll: { offset: 0, bodyRows: 11 },
  view: {},
})

/** The world under the mod: clock, in-memory store that can fail, chosen quotas. */
function world(on: On, entries: Record<string, unknown> = {}) {
  const clock = mock.clock(on, { now: NOW })
  const store = new Map(Object.entries(entries))
  const fails = { get: false, set: false }
  const five = { kind: 'five_hour', percentUsed: 30, resetsAt: iso(NOW + 2.75 * HOUR) }
  const week = { kind: 'seven_day', percentUsed: 60, resetsAt: iso(NOW + 4.2 * DAY) }
  const quotas = { rateLimits: [five, week] }

  on('store.get', (_, e) =>
    fails.get ? { deny: 'read denied' } : { value: store.get(e.key) },
  )
  on('store.set', (_, e) => {
    if (fails.set) return { deny: 'write denied' }
    store.set(e.key, JSON.parse(JSON.stringify(e.value)))
    return { value: undefined }
  })
  on('session.usage', () => ({
    value: { startedAt: NOW, context: { windowSize: 200_000 }, ...quotas },
  }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('ui.render', { component: 'AbovePrompt' }, ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>other mod</Text>
  })

  return { clock, store, fails, five, week, quotas }
}

const start = ($: Engine) =>
  $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

const turn = ($: Engine, hasUsage = true) =>
  $.turn.complete({
    answer: 'ok',
    durationMs: 10,
    isAborted: false,
    turnId: 't1',
    reason: 'answer',
    ...(hasUsage && {
      usage: {
        model: 'm',
        input_tokens: 1,
        output_tokens: 1,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
      },
    }),
  })

type Unit = 'context' | 'rateLimits' | 'cost'

const measure = ($: Engine, w: ReturnType<typeof world>, changed: Unit[]) =>
  $.session.measure({ context: { windowSize: 200_000 }, ...w.quotas, changed })

/** The band's texts, as a screen `columns` wide receives them. */
async function band($: Engine, columns = 100, surface: 'terminal' | 'desktop' = 'desktop') {
  const ui = await $.ui.mount({
    plugin: 'quota-pace',
    component: 'AbovePrompt',
    requestId: 'above-prompt',
    surface,
    props: props(columns),
  })
  const texts = await ui.findAll({ type: 'Text' })
  await ui.unmount()

  // The verdict and muted parts are Texts inside the line: their text is already in it.
  return texts
    .filter(t => !t.props.bold && t.props.dimColor === undefined)
    .map(t => ({ text: t.text, color: t.props.color }))
}

/** Every Text in the band, nested ones included, with its props. */
async function allTexts($: Engine) {
  const ui = await $.ui.mount({
    plugin: 'quota-pace',
    component: 'AbovePrompt',
    requestId: 'above-prompt',
    surface: 'desktop',
    props: props(),
  })
  const texts = await ui.findAll({ type: 'Text' })
  await ui.unmount()

  return texts
}

const lines = async ($: Engine, columns?: number) =>
  (await band($, columns)).map(t => t.text)

test('no reading: waiting, and other mods’ lines stay', async ($, on) => {
  world(on)
  await start($)
  expect(await lines($)).toEqual(['Session  waiting', 'Week     waiting', 'other mod'])
})

test('after a response: both lines, on terminal and desktop', async ($, on) => {
  const { store } = world(on)
  await start($)
  await turn($)

  for (const surface of ['terminal', 'desktop'] as const) {
    expect(await band($, 100, surface)).toEqual([
      { text: 'Session   -15 pts   ━━━─│──────   30%   resets in 2h 45m', color: undefined },
      { text: 'Week      +20 pts   ━━━━│━━────   60%   resets in 4d 4h', color: undefined },
      { text: 'other mod', color: undefined },
    ])
  }
  expect(store.get('reading:five_hour')).toMatchObject({ percentUsed: 30, observedAt: NOW })
  expect(store.get('reading:seven_day')).toMatchObject({ percentUsed: 60, observedAt: NOW })
})

test('a survey takes over the band', async ($, on) => {
  world(on)
  const ui = await $.ui.mount({
    plugin: 'quota-pace',
    component: 'AbovePrompt',
    requestId: 'above-prompt',
    surface: 'terminal',
    props: props(100, true),
  })
  expect((await ui.findAll({ type: 'Text' })).map(t => t.text)).toEqual(['other mod'])
})

test('the bar at its ends', async ($, on) => {
  const w = world(on)
  w.five.percentUsed = 0
  w.five.resetsAt = iso(NOW + 5 * HOUR)
  w.week.percentUsed = 104
  w.week.resetsAt = iso(NOW + MINUTE)
  await start($)
  await turn($)

  const [five, week] = await lines($)
  expect(five).toBe('Session    +0 pts   │──────────    0%   resets in 5h 00m')
  // "used up" fills the verdict column: the bar and the countdown stay aligned.
  expect(week).toBe('Week      used up   ━━━━━━━━━│━         resets in 1m')
  expect(week!.indexOf('━')).toBe(five!.indexOf('│'))
  expect(week!.indexOf('resets')).toBe(five!.indexOf('resets'))
})

test('only the verdict is bold, and the whole band is monospaced', async ($, on) => {
  world(on)
  await start($)
  await turn($)
  const texts = await allTexts($)

  expect(texts.filter(t => t.props.bold).map(t => [t.text, t.props.color])).toEqual([
    ['-15 pts', 'success'],
    ['+20 pts', 'error'],
  ])
  // The % and the countdown are muted; the bar keeps the normal color.
  expect(texts.filter(t => t.props.dimColor).map(t => t.text.trim())).toEqual([
    '30%',
    'resets in 2h 45m',
    '60%',
    'resets in 4d 4h',
  ])
  expect(texts.filter(t => t.text !== 'other mod').every(t => t.props.mono)).toBe(true)
})

test('old reading: the gray line is not dimmed a second time', async ($, on) => {
  const { clock } = world(on)
  await start($)
  await turn($)
  await clock.advance(11 * MINUTE)
  const texts = await allTexts($)

  // The Session line, green before, turns gray; Week is still provably red.
  expect(texts.filter(t => t.props.bold).map(t => [t.text, t.props.color])).toEqual([
    ['-19 pts', 'inactive'],
    ['+20 pts', 'error'],
  ])
  const ages = texts.filter(t => t.props.dimColor !== undefined && t.text.includes('updated'))
  expect(ages.map(t => [t.props.color, t.props.dimColor])).toEqual([
    ['inactive', false],
    [undefined, true],
  ])
})

test('no reset time: the % is the only information, in the foreground', async ($, on) => {
  const w = world(on)
  w.five.resetsAt = 'unknown'
  await start($)
  await turn($)

  expect((await lines($))[0]).toBe(`Session${' '.repeat(13)}━━━───────    30%`)
  const dimmed = (await allTexts($)).filter(t => t.props.dimColor)
  expect(dimmed.some(t => t.text.includes('30%'))).toBe(false)
  // When narrow, it takes over the empty verdict column instead of being truncated.
  expect((await lines($, 20))[0]).toBe(`Session${' '.repeat(5)}30%`)
})

test('when narrow: bar, countdown, %, then the short age', async ($, on) => {
  const { clock } = world(on)
  await start($)
  await turn($)
  await clock.advance(11 * MINUTE)

  const week = async (columns: number) => (await lines($, columns))[1]
  expect(await week(100)).toBe(
    'Week      +20 pts   ━━━━│━━────   60%   resets in 4d 4h   updated 11m ago',
  )
  expect(await week(60)).toBe('Week      +20 pts   60%   resets in 4d 4h   updated 11m ago')
  expect(await week(45)).toBe('Week      +20 pts   60%   updated 11m ago')
  expect(await week(35)).toBe('Week      +20 pts   updated 11m ago')
  // An old reading says so in text at any width: color is never the only cue.
  expect(await week(30)).toBe('Week      +20 pts   11m ago')
  expect((await lines($, 20))[0]).toBe('Session   -19 pts   11m ago')
})

test('when narrow, "used up" gives up its countdown last', async ($, on) => {
  const w = world(on)
  w.five.percentUsed = 100
  await start($)
  await turn($)

  const five = async (columns: number) => (await lines($, columns))[0]
  expect(await five(42)).toBe('Session   used up         resets in 2h 45m')
  expect(await five(36)).toBe('Session   used up   resets in 2h 45m')
  expect(await five(35)).toBe('Session   used up')
})

test('only turn.complete with usage, or a later quota measure, dates a reading', async ($, on) => {
  const w = world(on)
  await start($)
  await turn($, false)
  await measure($, w, ['rateLimits', 'context', 'cost'])
  await measure($, w, ['cost', 'context'])
  expect([...w.store.keys()]).toEqual([])

  await w.clock.advance(5_000)
  await measure($, w, ['rateLimits'])
  expect(w.store.get('reading:five_hour')).toMatchObject({ observedAt: NOW + 5_000 })
  expect((await lines($))[0]).toContain('30%')
})

test('startup picks up the store without dating it', async ($, on) => {
  const reading = {
    percentUsed: 30,
    resetsAt: iso(NOW + 2.75 * HOUR),
    observedAt: NOW - 25 * MINUTE,
  }
  const { store } = world(on, { 'reading:five_hour': reading })
  await start($)

  expect((await band($))[0]).toEqual({
    text: 'Session   -15 pts   ━━━─│──────   30%   resets in 2h 45m   updated 25m ago',
    color: 'inactive',
  })
  expect(store.get('reading:five_hour')).toEqual(reading)
})

test('every minute: time advances and the store is read again', async ($, on) => {
  const { clock, store, five } = world(on)
  await start($)
  await turn($)
  await clock.advance(11 * MINUTE)
  expect((await lines($))[0]).toMatch(/-19 pts .* resets in 2h 34m {3}updated 11m ago$/)

  // Another session publishes a more recent reading.
  store.set('reading:five_hour', { ...five, percentUsed: 80, observedAt: clock.now() })
  await clock.advance(MINUTE)
  expect((await lines($))[0]).toMatch(/\+31 pts .* 80% {3}resets in 2h 33m$/)
})

test('after the reset: reset, no figures', async ($, on) => {
  const { clock } = world(on)
  await start($)
  await turn($)
  await clock.advance(3 * HOUR)
  expect((await band($))[0]).toEqual({
    text: 'Session  reset   updated 3h 00m ago',
    color: 'inactive',
  })
})

test('invalid store: the session’s reading, a notice, then repair', async ($, on) => {
  const { store } = world(on, { 'reading:five_hour': 'broken' })
  await start($)
  expect(await lines($)).toContain('sharing unavailable')

  await turn($)
  expect(await lines($)).not.toContain('sharing unavailable')
  expect(store.get('reading:five_hour')).toMatchObject({ percentUsed: 30 })
})

test('failed read: nothing is written, then the notice goes away', async ($, on) => {
  const { clock, store, fails } = world(on)
  await start($)
  fails.get = true
  await turn($)
  const shown = await lines($)
  expect(shown[0]).toContain('30%')
  expect(shown).toContain('sharing unavailable')
  expect([...store.keys()]).toEqual([])

  fails.get = false
  await clock.advance(MINUTE)
  expect(await lines($)).not.toContain('sharing unavailable')
})

test('failed write: the notice stays until a write succeeds', async ($, on) => {
  const { clock, fails } = world(on)
  await start($)
  fails.set = true
  await turn($)
  await clock.advance(MINUTE)
  const shown = await lines($)
  expect(shown[0]).toContain('30%')
  expect(shown).toContain('sharing unavailable')

  fails.set = false
  await turn($)
  expect(await lines($)).not.toContain('sharing unavailable')
})
