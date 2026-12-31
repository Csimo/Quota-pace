# Design

## Problem

Claude Code quotas are given as a percentage used. That number alone does not say whether you are going
too fast: 60% is fine the day before a reset and worrying the day after one. quota-pace compares it with
the share of the window that has elapsed and shows the difference.

Principles:

1. A verdict, not statistics. One glance says whether each quota is being used too fast.
2. Official data only, from the Claude Code mod API. No token is read, and nothing is estimated from
   logs.
3. Linear pace. The window is spread evenly, nights and weekends included.
4. No misleading figures. When the data is old or missing, the band says so.

## Data

Quotas come from `$.session.usage().rateLimits`. Each entry has a `kind` (`five_hour` or `seven_day`),
a `percentUsed` and an optional `resetsAt`. The list is empty outside a subscription and before the
first response of a session.

The API does not give the length of a window: 5 hours and 7 days are inferred from the names. The
observed reset times were consistent with this, but the 7-day length was never seen from start to end.

## Display

The mod renders on `AbovePrompt`:

```
Session   -15 pts   ━━━─│──────   30%   resets in 2h 45m
Week      +20 pts   ━━━━│━━────   60%   resets in 4d 4h
```

- Order: label, gap, bar, % used, countdown, age. The gap comes before the bar so that a screen reader
  reads it before the bar's characters.
- The gap always has a sign, so color is not the only cue. It is bold, and it is the only colored part.
- The bar has ten cells: `━` for % used, `─` for the rest. `│` marks the time elapsed. Both are rounded
  down, so the thick line passes the marker only when usage is ahead of time.
- The % used and the countdown are dimmed. Without a gap, the % is the main information and is not.
- When a survey is showing, the band gives way to it. Lines from other mods are kept.

When either line is too wide, both drop the same parts, so they stay aligned. The order is:

1. the bar
2. the countdown
3. the % used, unless there is no gap to show
4. the word `updated` (`updated 11m ago` becomes `11m ago`)
5. the countdown of a quota that is used up

## Pace

```
elapsed = (1 - (resetsAt - now) / duration) × 100
gap     = round(% used - elapsed)
```

`elapsed` is kept between 0 and 100. The color depends on the rounded gap, the same number that is
displayed, so `+3` is always neutral and `+4` always red.

A reading has a **valid deadline** if `resetsAt` can be parsed and is no later than one window plus one
minute after the reading was taken. This is judged from the time of the reading, not the current time,
so an absurd deadline never becomes valid later.

The first matching row applies. "Old" means taken more than 10 minutes ago, and every old reading shows
its age.

| # | Condition | Display |
|---|---|---|
| 1 | no reading | `waiting` |
| 2 | valid deadline, already passed | `reset` in gray, no figures |
| 3 | no valid deadline | at 100% or more, `used up` in red without a countdown; otherwise the % alone, gray if old |
| 4 | 100% used or more | `used up` in red, with the countdown |
| 5 | gap above +3 | red |
| 6 | old reading | gray |
| 7 | gap below -3 | green |
| 8 | otherwise | neutral |

Row 5 comes before row 6 on purpose. An old reading above +3 is still a justified warning, assuming the
% used does not go down within a window. An old green is only false reassurance, so it turns gray. As
time passes the gap shrinks, and an old red ends up gray too.

## Freshness

Each reading carries `observedAt`, the time it was taken. Only two events set it:

- `turn.complete` with `usage`, which proves that a real request was just made
- `session.measure` when `changed` contains `rateLimits`, except for the first measure after the mod
  loads, because that one also announces old figures

Starting a session or reading the store never dates a reading.

Every minute, a timer reads the store again and moves the clock forward. The gap, age and countdown stay
current between two responses.

## Sharing between sessions

```
turn.complete (with usage) ─┐
session.measure ────────────┴─> dated reading ─> merge ─> $.store ─┐
                                                   └─> $.state <───┴─ session.start, every minute
                                                         └─> AbovePrompt band
```

`$.store` is a file shared by all sessions. It holds one value per quota, `reading:five_hour` and
`reading:seven_day`. To write, a session reads the stored value, merges its new reading and writes the
result. If two sessions write at the same moment, one update can be lost until the next response.
Rendering reads only `$.state`.

For each quota, the merge keeps the first of these that exists:

1. Among readings with a valid deadline still in the future, the one from the latest window. Deadlines
   less than 60 seconds apart count as the same window, and there the most recent reading wins, even if
   its % is lower.
2. Among readings without a valid deadline, the most recent one. It must be younger than the quota's
   duration and newer than any reset that has already passed.
3. The latest expired reading, displayed as `reset`.
4. Nothing, displayed as `waiting`.

If the store holds an invalid value, or a read or write fails, the band keeps the session's own reading
and shows `sharing unavailable` until the store works again. After a failed read, nothing is written,
because that could erase a better reading.

## Limits

- A weekly cap that applies to a single model may not be visible.
- After an account change, the previous reading stays until its reset, unless the store file is deleted.
- The local clock is assumed to be right.
- Usage from outside Claude Code appears only after the next response.
- There are no forecasts, such as "used up on Thursday" or "back to green in 1 hour".
