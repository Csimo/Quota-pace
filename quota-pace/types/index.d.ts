export type QuotaKind = 'five_hour' | 'seven_day'

/** A quota reading, dated by a real response. */
export type Reading = { percentUsed: number; resetsAt?: string; observedAt: number }

export type Readings = Record<QuotaKind, Reading | null>

/** Everything the band draws: rendering reads nothing else. */
export type View = { now: number; readings: Readings; isShareDown: boolean }

declare module 'claude-code' {
  interface PluginState {
    'quota-pace': { view: View }
  }
}
