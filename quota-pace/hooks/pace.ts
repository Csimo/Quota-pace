// Pace computation and merging of readings. No access to `$`: everything is pure.
// Rules: docs/DESIGN.md.
import type { QuotaKind, Reading } from '../types'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

export const KINDS: readonly QuotaKind[] = ['five_hour', 'seven_day']

/** The API does not give a window's duration: it comes from the name. */
export const QUOTAS: Record<QuotaKind, { label: string; durationMs: number }> = {
  five_hour: { label: 'Session', durationMs: 5 * HOUR },
  seven_day: { label: 'Week', durationMs: 7 * 24 * HOUR },
}

/** Past this age, a reading shows its age. */
const STALE_MS = 10 * MINUTE
/** Displayed gap, in points, up to which the verdict stays neutral. */
const NEUTRAL_POINTS = 3
/** Slack accepted beyond a window's duration. */
const GRACE_MS = MINUTE
/** Two `resetsAt` closer than this refer to the same window. */
const SAME_WINDOW_MS = MINUTE

export type PaceState =
  | 'waiting'
  | 'reset'
  | 'undated'
  | 'exhausted'
  | 'fast'
  | 'stale'
  | 'slow'
  | 'steady'

export type Pace = {
  state: PaceState
  tone: 'alert' | 'good' | 'neutral' | 'old'
  /** % used; `null` when it must not be shown. */
  used: number | null
  /** % of the window elapsed; `null` without a valid deadline. */
  elapsed: number | null
  /** Rounded gap: the one displayed, which also decides the color. */
  gap: number | null
  resetInMs: number | null
  /** Age of the reading, only if it is old. */
  ageMs: number | null
}

/** A store value: the reading it holds, or `null` if it is invalid. */
export function parseReading(value: unknown): Reading | null {
  if (typeof value !== 'object' || value === null) return null
  const { percentUsed, resetsAt, observedAt } = value as Record<string, unknown>
  if (typeof percentUsed !== 'number' || !Number.isFinite(percentUsed) || percentUsed < 0) {
    return null
  }
  if (typeof observedAt !== 'number' || !Number.isFinite(observedAt)) return null
  if (resetsAt !== undefined && typeof resetsAt !== 'string') return null

  return { percentUsed, resetsAt, observedAt }
}

/**
 * A reading's deadline, only if it was credible when the reading was taken: an
 * absurd deadline therefore never becomes valid as time passes.
 */
function deadline(kind: QuotaKind, reading: Reading): number | null {
  const resetsAt = Date.parse(reading.resetsAt ?? '')
  const longest = QUOTAS[kind].durationMs + GRACE_MS
  if (Number.isNaN(resetsAt) || resetsAt - reading.observedAt > longest) return null

  return resetsAt
}

type Dated = { reading: Reading; reset: number }

function newest(readings: Reading[]): Reading {
  return readings.reduce((best, next) => (next.observedAt > best.observedAt ? next : best))
}

/** The most recent reading of the latest window. */
function latestWindow(dated: Dated[]): Reading {
  const latest = Math.max(...dated.map(d => d.reset))

  return newest(dated.filter(d => latest - d.reset < SAME_WINDOW_MS).map(d => d.reading))
}

/** The reading to keep for a quota, among the known ones. */
export function merge(
  kind: QuotaKind,
  candidates: (Reading | null)[],
  now: number,
): Reading | null {
  const dated: Dated[] = []
  const undated: Reading[] = []
  for (const reading of candidates) {
    if (!reading) continue
    const reset = deadline(kind, reading)
    if (reset === null) undated.push(reading)
    else dated.push({ reading, reset })
  }

  const active = dated.filter(d => d.reset > now)
  if (active.length > 0) return latestWindow(active)

  // No active window left: every known reset has passed.
  const lastReset = Math.max(-Infinity, ...dated.map(d => d.reset))
  const current = undated.filter(
    r => now - r.observedAt < QUOTAS[kind].durationMs && r.observedAt > lastReset,
  )
  if (current.length > 0) return newest(current)

  return dated.length > 0 ? latestWindow(dated) : null
}

const BLANK = { used: null, elapsed: null, gap: null, resetInMs: null, ageMs: null }

/** The state to display for a quota: the first that applies in the design's table. */
export function pace(kind: QuotaKind, reading: Reading | null, now: number): Pace {
  if (!reading) return { ...BLANK, state: 'waiting', tone: 'neutral' }

  const age = now - reading.observedAt
  const ageMs = age > STALE_MS ? age : null
  const used = reading.percentUsed
  const reset = deadline(kind, reading)

  if (reset !== null && reset <= now) return { ...BLANK, state: 'reset', tone: 'old', ageMs }

  if (reset === null) {
    if (used >= 100) return { ...BLANK, state: 'exhausted', tone: 'alert', used, ageMs }
    const tone = ageMs === null ? 'neutral' : 'old'

    return { ...BLANK, state: 'undated', tone, used, ageMs }
  }

  const remaining = (reset - now) / QUOTAS[kind].durationMs
  const elapsed = Math.min(100, Math.max(0, (1 - remaining) * 100))
  const gap = Math.round(used - elapsed)
  const known = { used, elapsed, gap, resetInMs: reset - now, ageMs }

  if (used >= 100) return { ...known, state: 'exhausted', tone: 'alert' }
  if (gap > NEUTRAL_POINTS) return { ...known, state: 'fast', tone: 'alert' }
  if (ageMs !== null) return { ...known, state: 'stale', tone: 'old' }
  if (gap < -NEUTRAL_POINTS) return { ...known, state: 'slow', tone: 'good' }

  return { ...known, state: 'steady', tone: 'neutral' }
}
