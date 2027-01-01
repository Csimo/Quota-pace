<h1>
  <img src="docs/logo-readme.svg" alt="Quota-pace" width="400">
</h1>

A Claude Code mod that shows your session (5-hour) and weekly quotas above the prompt, and tells you
whether you are using them faster than time is passing.

<img src="docs/quota-pace.gif" width="800"
  alt="The same 60% used is 20 points too fast with 40% of the week gone, and 20 points to spare with 80% gone. Quota-pace shows that gap above the prompt and updates it after every Claude response.">

```
Session   -15 pts   ━━━─│──────   30%   resets in 2h 45m
Week      +20 pts   ━━━━│━━────   60%   resets in 4d 4h
```

Here the session quota is 15 points behind the clock, so there is room to spare. The weekly quota is
20 points ahead of it: at this rate it runs out before it resets.

## Reading the band

From left to right: gap, bar, % used, countdown to the reset.

- **Gap**: % used minus % of the window elapsed, in points (`pts`). Positive means you are going too
  fast. It is the only colored part.
- **Bar**: ten cells. The thick line is the % used, and `│` marks the time elapsed.

| Display | Meaning |
|---|---|
| red gap | more than 3 points ahead of the clock |
| green gap | more than 3 points behind the clock |
| gap in the normal color | within 3 points either way |
| red `used up` | the quota is at 100% |
| `%` alone, no gap | the quota has no usable reset time |
| gray line, `updated 11m ago` | the reading is more than 10 minutes old; a gap still above +3 stays red |
| `reset` | the window has ended and there is no newer reading |
| `waiting` | no reading yet: Claude has not responded, or you are not on a subscription plan |
| `sharing unavailable` | the store shared between sessions is failing; the band uses this session's own readings |

The % used changes with each Claude response. Every minute, the band also moves the clock forward and
picks up readings from your other sessions. When space is tight, the band drops the bar, then the
countdown, then the % used, and keeps the gap.

## Install

In a Claude Code session in the terminal, type:

```
/plugin install quota-pace --marketplace Csimo/Quota-pace
```

Answer `y` to add the marketplace, choose a scope, then open a new session. The band says `waiting`
until Claude's first response.

## Uninstall

```
/plugin uninstall quota-pace
```

To remove the marketplace too:

```
/plugin marketplace remove quota-pace
```

## Tested versions

| | Version | Platform |
|---|---|---|
| Claude desktop app (Code tab) | 2.1.330 | Windows 10 |
| Claude Code CLI | 2.1.289 | Windows 10 |

macOS, Linux and other Windows versions have not been tested. If you try one, an issue saying what
worked is welcome.

## Privacy

- The mod gets its figures from Claude Code's own mod API. It reads no token or credential and sends
  nothing over the network.
- It stores three values per quota, in a `quota-pace_*.json` file under `~/.claude/plugins/store/`:
  the % used, the reset time and the time of the reading. That file is how your sessions share
  readings.

## Limits

- It needs a Claude subscription plan: without one, Claude Code reports no quotas.
- A weekly cap that applies to a single model may not be visible.
- Usage from outside Claude Code shows up only after the next Claude response.
- After you switch accounts, the previous account's reading stays until it resets. To clear it, delete
  the mod's store file (see [Privacy](#privacy)).
- The API does not give the length of the windows. The mod infers 5 hours and 7 days from their names.
- The pace is linear: nights and weekends count like any other time.

## Development

To run the mod from a clone without installing it, set `CLAUDE_CODE_PLUGIN_DIRS` to the path of the
[quota-pace/](quota-pace/) folder, in the `env` block of `~/.claude/settings.json`. The running mod is
then that folder, so a `git pull` or a branch change modifies it.

- [docs/DESIGN.md](docs/DESIGN.md): how the pace, freshness and sharing work
- [TESTING.md](TESTING.md): automated and manual checks
- [CONTRIBUTING.md](CONTRIBUTING.md): how to propose a change
- [CHANGELOG.md](CHANGELOG.md): what changed in each version

## License

[MIT](LICENSE)
