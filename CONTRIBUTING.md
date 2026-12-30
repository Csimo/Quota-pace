# Contributing

Issues and pull requests are welcome.

## Before you open a pull request

1. Run both checks from the repository root:

   ```
   claude plugin validate quota-pace
   ```

   ```
   claude plugin test quota-pace
   ```

2. Add or update a test for any change in behavior.
3. If the display changes, run the relevant manual checks in [TESTING.md](TESTING.md). Say which Claude
   Code version and platform you used.

## What fits

- Bug fixes.
- Reports and fixes for macOS, Linux and other Windows versions.
- Compatibility with newer Claude Code versions.
- Clearer wording or better accessibility.

Please open an issue before you start on a new feature. The band is meant to stay at two lines and give
a verdict, not statistics. These are out of scope:

- reading tokens or credentials, or calling the network
- estimating usage from log files
- usage forecasts

## Code layout

- `quota-pace/hooks/pace.ts`: pace computation and merging, pure functions without access to `$`
- `quota-pace/hooks/register.tsx`: dating, sharing, timer and band
- [docs/DESIGN.md](docs/DESIGN.md): the rules behind both
