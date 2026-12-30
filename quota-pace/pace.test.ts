import { describe, expect, test } from 'claude-code/testing'

import { merge, pace, parseReading } from './hooks/pace'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const NOW = Date.parse('2026-11-26T12:00:00Z')
const iso = (ms: number) => new Date(ms).toISOString()

/** A session (5 h) reading whose window is half elapsed at `NOW`. */
const half = (percentUsed: number, ageMs = 0) => ({
  percentUsed,
  resetsAt: iso(NOW + 2.5 * HOUR),
  observedAt: NOW - ageMs,
})

const five = (reading: ReturnType<typeof half> | null, now = NOW) =>
  pace('five_hour', reading, now)

describe('pace: the eight states', () => {
  test('1. no reading: waiting', () => {
    expect(five(null).state).toBe('waiting')
  })

  test('2. reset has passed: reset, no figures, with its age if old', () => {
    const reading = { percentUsed: 100, resetsAt: iso(NOW), observedAt: NOW - MINUTE }
    expect(five(reading)).toEqual({
      state: 'reset',
      tone: 'old',
      used: null,
      elapsed: null,
      gap: null,
      resetInMs: null,
      ageMs: null,
    })
    expect(five({ ...reading, observedAt: NOW - HOUR }).ageMs).toBe(HOUR)
  })

  test('3. no valid deadline: % alone, gray if old', () => {
    for (const resetsAt of [undefined, 'tomorrow', iso(NOW + 72 * HOUR)]) {
      const result = five({ percentUsed: 40, resetsAt: resetsAt!, observedAt: NOW })
      expect(result).toMatchObject({ state: 'undated', tone: 'neutral', used: 40, gap: null })
    }
    const old = five({ percentUsed: 40, resetsAt: 'tomorrow', observedAt: NOW - HOUR })
    expect(old).toMatchObject({ state: 'undated', tone: 'old', ageMs: HOUR })
  })

  test('3b. no valid deadline at 100%: used up in red, no countdown', () => {
    const result = five({ percentUsed: 100, resetsAt: 'tomorrow', observedAt: NOW - HOUR })
    expect(result).toMatchObject({
      state: 'exhausted',
      tone: 'alert',
      resetInMs: null,
      ageMs: HOUR,
    })
  })

  test('4. at 100%: used up, with a countdown, even when old', () => {
    expect(five(half(100))).toMatchObject({
      state: 'exhausted',
      tone: 'alert',
      resetInMs: 2.5 * HOUR,
      ageMs: null,
    })
    expect(five(half(104, HOUR))).toMatchObject({ state: 'exhausted', ageMs: HOUR })
    expect(five(half(99.9)).state).toBe('fast')
  })

  test('5. displayed gap > +3: red, even when old', () => {
    expect(five(half(54))).toMatchObject({ state: 'fast', tone: 'alert', gap: 4 })
    expect(five(half(60, HOUR))).toMatchObject({ state: 'fast', tone: 'alert', ageMs: HOUR })
  })

  test('6. older than 10 min: gray with its age', () => {
    expect(five(half(30, 10 * MINUTE))).toMatchObject({ state: 'slow', ageMs: null })
    expect(five(half(30, 10 * MINUTE + 1))).toMatchObject({ state: 'stale', tone: 'old' })
    expect(five(half(50, HOUR))).toMatchObject({ state: 'stale', gap: 0, ageMs: HOUR })
  })

  test('7 and 8. the ±3 bounds apply to the rounded gap', () => {
    const cases = [
      [53, 3, 'steady'],
      [53.4, 3, 'steady'],
      [53.6, 4, 'fast'],
      [54, 4, 'fast'],
      [47, -3, 'steady'],
      [46.6, -3, 'steady'],
      [46.4, -4, 'slow'],
      [46, -4, 'slow'],
    ] as const
    for (const [used, gap, state] of cases) {
      expect(five(half(used)), `${used}%`).toMatchObject({ gap, state })
    }
    expect(five(half(30)).tone).toBe('good')
    expect(five(half(50)).tone).toBe('neutral')
  })

  test('an old red turns gray once elapsed time catches up with the recorded %', () => {
    const reading = half(60)
    expect(five(reading, NOW + 15 * MINUTE)).toMatchObject({ state: 'fast', gap: 5 })
    // Half an hour later: 60% elapsed, the gap drops to 0.
    expect(five(reading, NOW + 30 * MINUTE)).toMatchObject({ state: 'stale', gap: 0 })
  })

  test('a remainder barely longer than the window counts as 0% elapsed', () => {
    const result = five({
      percentUsed: 2,
      resetsAt: iso(NOW + 5 * HOUR + MINUTE),
      observedAt: NOW,
    })
    expect(result).toMatchObject({ elapsed: 0, gap: 2 })
  })

  test('the week is measured over seven days', () => {
    const reading = { percentUsed: 60, resetsAt: iso(NOW + 4 * DAY), observedAt: NOW }
    expect(pace('seven_day', reading, NOW)).toMatchObject({ gap: 17, state: 'fast' })
  })
})

describe('merge', () => {
  const at = (reset: number, percentUsed: number, observedAt = NOW) => ({
    percentUsed,
    resetsAt: iso(reset),
    observedAt,
  })
  const pick = (...candidates: Parameters<typeof merge>[1]) => merge('five_hour', candidates, NOW)

  test('nothing in, nothing out', () => {
    expect(pick(null, null)).toBeNull()
  })

  test('the latest window wins, even if observed earlier', () => {
    const later = at(NOW + 4 * HOUR, 5, NOW - 30 * MINUTE)
    expect(pick(at(NOW + HOUR, 90), later)).toBe(later)
  })

  test('same window (< 60 s): the most recent reading wins, even if lower', () => {
    const recent = at(NOW + HOUR, 20)
    const older = at(NOW + HOUR + 59_000, 80, NOW - MINUTE)
    expect(pick(older, recent)).toBe(recent)
    expect(pick(recent, older)).toBe(recent)
    const other = at(NOW + HOUR + 60_000, 80, NOW - MINUTE)
    expect(pick(other, recent)).toBe(other)
  })

  test('no valid deadline: never ahead of an active window', () => {
    const active = at(NOW + HOUR, 10, NOW - HOUR)
    for (const resetsAt of [undefined, 'tomorrow', iso(NOW + 72 * HOUR)]) {
      expect(pick({ percentUsed: 90, resetsAt, observedAt: NOW }, active)).toBe(active)
    }
  })

  test('an absurd deadline stays invalid when time catches up with it', () => {
    const seenAt = NOW - 67 * HOUR
    const aberrant = at(seenAt + 72 * HOUR, 90, seenAt)
    const valid = at(NOW + 2 * HOUR, 10, NOW - MINUTE)
    expect(pick(aberrant, valid)).toBe(valid)
    expect(pace('five_hour', aberrant, NOW).state).toBe('undated')
  })

  test('after a reset, a newer reading without a deadline wins', () => {
    const expired = at(NOW - HOUR, 80, NOW - 2 * HOUR)
    const after = { percentUsed: 3, observedAt: NOW - MINUTE }
    const before = { percentUsed: 70, observedAt: NOW - 90 * MINUTE }
    expect(pick(expired, after)).toBe(after)
    expect(pick(expired, before)).toBe(expired)
  })

  test('a reading without a deadline expires after the quota’s duration', () => {
    const reading = { percentUsed: 3, observedAt: NOW - 5 * HOUR }
    expect(pick(reading)).toBeNull()
    expect(merge('seven_day', [reading], NOW)).toBe(reading)
  })

  test('only expired windows: the latest one', () => {
    const later = at(NOW - MINUTE, 40, NOW - 2 * HOUR)
    expect(pick(at(NOW - 3 * HOUR, 90, NOW - 4 * HOUR), later)).toBe(later)
  })
})

test('an invalid store value is rejected', () => {
  const valid = { percentUsed: 1, observedAt: 2 }
  expect(parseReading(valid)).toEqual(valid)
  for (const value of [
    undefined,
    null,
    7,
    'x',
    {},
    { percentUsed: '1', observedAt: 2 },
    { percentUsed: -1, observedAt: 2 },
    { percentUsed: 1 },
    { percentUsed: 1, observedAt: 2, resetsAt: 3 },
  ]) {
    expect(parseReading(value), JSON.stringify(value) ?? 'undefined').toBeNull()
  }
})
