# Testing

## Automated checks

From the repository root:

```
claude plugin validate quota-pace
```

```
claude plugin test quota-pace
```

`bun test` does not work here: it cannot load `claude-code/testing`.

The tests run against a simulated engine, clock and store. They do not check what the band really
looks like on screen.

| Area | What is covered | File |
|---|---|---|
| States | the eight states, and their text and color | both |
| Bounds | rounded gap at +3 / +4 and -3 / -4, readings at 10 minutes, 100% used | `pace.test.ts` |
| Merging | latest window, same window within 60 s, missing, unreadable or absurd reset time | `pace.test.ts` |
| Dating | only a response with `usage`, or a later quota measure, dates a reading | `register.test.tsx` |
| Store | invalid value, failed read, failed write, and recovery | `register.test.tsx` |
| Rendering | terminal and desktop, narrow widths, surveys, other mods' lines | `register.test.tsx` |
| Timer | time, age and countdown move every minute without a new reading | `register.test.tsx` |

## Manual checks

Run these in real sessions before a release, on both the desktop app and the CLI. Note the Claude Code
version and the platform.

1. Restart, then open a new session: the mod loads and the band says `waiting`, or shows a stored
   reading.
2. After a Claude response, both lines appear. The columns, bars and `│` markers line up.
3. The gap matches a calculation by hand to within 1 point, using the %, the reset time and the clock
   at the same moment (formula in [docs/DESIGN.md](docs/DESIGN.md#pace)).
4. A second session shows the same reading within 60 seconds.
5. After 10 minutes without a response, a green line turns gray and shows its age. A red gap stays red
   as long as it is above +3.
6. After a reset, the line says `reset` and shows no figures.
7. In a narrow terminal, the gap stays visible.
