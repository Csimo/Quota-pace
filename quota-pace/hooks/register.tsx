// Quota-pace: the Session and Week quotas above the prompt, with their pace.
//
//   turn.complete (with usage) ─┐
//   session.measure ────────────┴─> dated reading ─> merge ─> $.store ─┐
//                                                      └─> $.state <───┴─ session.start, minute
//                                                            └─> AbovePrompt band
//
// Only the first two events date a reading. Rendering reads nothing but `$.state`.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, SessionRateLimit } from 'claude-code'

import type { QuotaKind, Reading, View } from '../types'
import { KINDS, QUOTAS, merge, pace, parseReading } from './pace'
import type { Pace } from './pace'

const NOTHING: View = {
  now: 0,
  readings: { five_hour: null, seven_day: null },
  isShareDown: false,
}

const view = atom({ plugin: 'quota-pace', key: 'view' } as const, NOTHING)

const TICK_MS = 60_000
const CELLS = 10

/** The module's memory: starts from scratch on every reload. */
type Memory = {
  queue: Promise<void>
  hasMeasured: boolean
  /** The quotas whose last read, or last write, failed. */
  failedReads: Set<QuotaKind>
  failedWrites: Set<QuotaKind>
}

/**
 * Merges, per quota, what the session knows, what the store holds and the fresh
 * reading if there is one. Only a fresh reading is written to the store.
 */
async function sync($: EngineInterface, memory: Memory, limits: SessionRateLimit[]) {
  const now = await $.clock.now()
  const readings = { ...(await read($, view)).readings }

  for (const kind of KINDS) {
    const key = `reading:${kind}`
    const limit = limits.find(l => l.kind === kind)
    const fresh: Reading | null = limit
      ? { percentUsed: limit.percentUsed, resetsAt: limit.resetsAt, observedAt: now }
      : null
    let stored: Reading | null = null
    let isRead = false

    try {
      const value = await $.store.get(key)
      stored = parseReading(value)
      isRead = true
      if (value !== undefined && stored === null) memory.failedReads.add(kind)
      else memory.failedReads.delete(kind)
    } catch {
      memory.failedReads.add(kind)
    }

    const merged = merge(kind, [readings[kind], stored, fresh], now)
    readings[kind] = merged

    // Without a successful read, writing might erase a better reading.
    if (fresh && isRead) {
      try {
        await $.store.set(key, merged)
        // An invalid value has just been replaced.
        memory.failedReads.delete(kind)
        memory.failedWrites.delete(kind)
      } catch {
        memory.failedWrites.add(kind)
      }
    }
  }

  const isShareDown = memory.failedReads.size + memory.failedWrites.size > 0
  await update($, view, () => ({ now, readings, isShareDown }))
}

/** One `sync` at a time: two interleaved merges would lose a reading. */
function publish($: EngineInterface, memory: Memory, limits: SessionRateLimit[]) {
  const run = memory.queue.then(() => sync($, memory, limits))
  memory.queue = run.catch(() => {})

  return run
}

function formatDuration(ms: number) {
  const minutes = Math.max(0, Math.floor(ms / 60_000))
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor((minutes % 1440) / 60)
  if (days > 0) return `${days}d ${hours}h`
  if (hours > 0) return `${hours}h ${String(minutes % 60).padStart(2, '0')}m`
  return `${minutes}m`
}

/**
 * Ten cells: thick line for the % used, thin line for the rest, `│` after the
 * share of time elapsed. Both are rounded down: the thick line only goes past the
 * marker if usage is ahead of elapsed time.
 */
function bar(used: number, elapsed: number | null) {
  const cellsFor = (percent: number) =>
    Math.min(CELLS, Math.floor((percent * CELLS) / 100 + 1e-9))
  const cells = '━'.repeat(cellsFor(used)) + '─'.repeat(CELLS - cellsFor(used))
  if (elapsed === null) return `${cells} `
  const mark = cellsFor(elapsed)

  return `${cells.slice(0, mark)}│${cells.slice(mark)}`
}

/**
 * What a line that is too wide gives up, in this order. The verdict stays, and an
 * old reading keeps its age, shortened: color must not be the only cue.
 */
const SHRINK = ['bar', 'reset', 'used', 'ageWords', 'exhaustedReset'] as const
type Step = (typeof SHRINK)[number]

/** Column widths: label, verdict ("-100 pts") and % ("100%"). */
const LABEL_WIDTH = 9
const VERDICT_WIDTH = 8
const USED_WIDTH = 4
/** The space between two columns. */
const GAP = '   '

/** A piece of a line: the verdict stands out in bold, secondary parts are muted. */
type Part = { text: string; role: 'plain' | 'verdict' | 'muted' }

/** Strips trailing blanks: an empty last column takes no room. */
function trimLine(parts: Part[]): Part[] {
  const kept = [...parts]
  while (kept.length > 1 && kept[kept.length - 1]!.text.trim() === '') kept.pop()
  const last = kept.pop()!

  return [...kept, { ...last, text: last.text.trimEnd() }]
}

/**
 * Label, verdict (the gap, or "used up"), bar, %, countdown and age. The verdict
 * comes before the bar: a screen reader reads it before the bar's characters.
 */
function line(kind: QuotaKind, state: Pace, applied: readonly Step[]): Part[] {
  const keep = (step: Step) => !applied.includes(step)
  const isExhausted = state.state === 'exhausted'
  let verdict = ''
  if (isExhausted) verdict = 'used up'
  else if (state.gap !== null) {
    verdict = `${state.gap < 0 ? '-' : '+'}${Math.abs(state.gap)} pts`
  }

  const parts: Part[] = []
  const add = (role: Part['role'], text: string) => parts.push({ role, text })

  add('plain', QUOTAS[kind].label.padEnd(LABEL_WIDTH))
  if (state.state === 'waiting') add('plain', 'waiting')
  if (state.state === 'reset') add('plain', 'reset')
  if (state.used !== null) {
    // When narrow, a % without a verdict takes over the empty column to stay visible.
    if (verdict !== '' || keep('used')) {
      add('plain', ' '.repeat(Math.max(0, VERDICT_WIDTH - verdict.length)))
    }
    if (verdict !== '') add('verdict', verdict)
    if (keep('bar')) add('plain', `${GAP}${bar(state.used, state.elapsed)}`)
    // Without a verdict, the % is the only information: neither dropped nor muted.
    if (verdict === '' || keep('used')) {
      const used = isExhausted ? '' : `${Math.round(state.used)}%`
      add(verdict === '' ? 'plain' : 'muted', `  ${used.padStart(USED_WIDTH)}`)
    }
  }
  if (state.resetInMs !== null && keep(isExhausted ? 'exhaustedReset' : 'reset')) {
    add('muted', `${GAP}resets in ${formatDuration(state.resetInMs)}`)
  }
  if (state.ageMs !== null) {
    const age = formatDuration(state.ageMs)
    add('muted', `${GAP}${keep('ageWords') ? 'updated ' : ''}${age} ago`)
  }

  return trimLine(parts)
}

/** Only the verdict is colored; an old reading grays the whole line. */
const COLORS = {
  alert: { row: undefined, verdict: 'error' },
  good: { row: undefined, verdict: 'success' },
  neutral: { row: undefined, verdict: undefined },
  old: { row: 'inactive', verdict: 'inactive' },
}

const widthOf = (parts: Part[]) => parts.reduce((sum, part) => sum + part.text.length, 0)

/** Both lines, with the same parts dropped so they stay aligned. */
function bandLines(current: View, columns: number) {
  const states = KINDS.map(kind => ({
    kind,
    state: pace(kind, current.readings[kind], current.now),
  }))
  let lines: Part[][] = []
  for (let count = 0; count <= SHRINK.length; count += 1) {
    lines = states.map(s => line(s.kind, s.state, SHRINK.slice(0, count)))
    if (lines.every(l => widthOf(l) <= columns)) break
  }

  return states.map((s, index) => ({ parts: lines[index]!, colors: COLORS[s.state.tone] }))
}

export const register: Register = on => {
  const memory: Memory = {
    queue: Promise.resolve(),
    hasMeasured: false,
    failedReads: new Set(),
    failedWrites: new Set(),
  }

  on('session.start', async ($, e, next) => {
    await publish($, memory, [])
    $.clock.every(TICK_MS, () => void publish($, memory, []))

    return next(e)
  })

  on('session.measure', async ($, e, next) => {
    // The first measure after a (re)load also announces old figures.
    const isFirstMeasure = !memory.hasMeasured
    memory.hasMeasured = true
    if (!isFirstMeasure && e.changed.includes('rateLimits')) {
      await publish($, memory, e.rateLimits)
    }

    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    // `usage` proves that a real request has just been made.
    if (e.usage) {
      const { rateLimits } = await $.session.usage()
      await publish($, memory, rateLimits)
    }

    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)

    const current = await read($, view)
    const { Box, Text } = $.ui.resolve(e)

    return (
      <Box flexDirection="column">
        {bandLines(current, e.props.bodyColumns).map(({ parts, colors }) => (
          // `mono`: without it, desktop aligns neither the columns nor the marker.
          <Text color={colors.row} mono wrap="truncate-end">
            {parts.map(({ text, role }) => {
              if (role === 'plain') return text
              if (role === 'verdict') {
                return (
                  <Text color={colors.verdict} mono bold>
                    {text}
                  </Text>
                )
              }

              // A line that is already gray is not dimmed a second time.
              return (
                <Text color={colors.row} dimColor={colors.row === undefined} mono>
                  {text}
                </Text>
              )
            })}
          </Text>
        ))}
        {current.isShareDown && (
          <Text color="warning" mono>
            sharing unavailable
          </Text>
        )}
        {await next(e)}
      </Box>
    )
  })
}
