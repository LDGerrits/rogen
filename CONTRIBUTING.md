# Contributing

Found a bug or have an idea? Open an issue. For a bug, say what you ran, what you expected and what happened, with your `.rogen.json` and folder layout. For an idea, say what problem it solves.

## Setup

You need Node.js 22.18 or newer, since the scripts run TypeScript directly, and [Rokit](https://github.com/rojo-rbx/rokit) for the Rojo that `rokit.toml` pins. Without Rokit, the tests that check output against Rojo are skipped.

```bash
git clone https://github.com/LDGerrits/rogen.git
cd rogen
npm install
rokit install
```

To try your change on a Roblox project, bundle the CLI and run it there:

```bash
npm run bundle
node <path to rogen>/dist/bundle.cjs serve
```

## Making a change

1. Fork the repository and branch from `main`.
2. Make the change with its tests. While you work, `npm run check:changed` lints and type-checks, and runs the unit and end-to-end tests that your branch's changes reach, with full coverage of the source files you changed.
3. Open the pull request. CI runs every check: the linter, the type checks, the unit tests with coverage and all end-to-end tests against Rojo. `npm run check` runs the same locally.
4. If users will notice the change, add a line under "Unreleased" in `CHANGELOG.md`. Leave the version alone.

## Where tests go

- `src/domain` tests own the rules and their edge cases.
- `src/commands` tests check that a command is wired up and prints what it should. Build them with `commandHarness`.
- `e2e/cases` show that a real Rojo accepts the output, one case per behaviour a user sees. `e2e/README.md` explains the format.

Unit tests must cover every line and branch of `src`. If no input can reach a branch, delete it rather than test it.

## Good to know

- When you change printed output on purpose, `npm run test:e2e:update` rewrites the end-to-end transcripts and sums up what changed. Read that summary rather than every diff, and never edit `expected.txt` by hand.
- The help texts and agent rules are generated from `help/*.md` and the docs, so edit those, not the generated files. If a test says the service list is out of date, run `npm run generate:services` and commit the result.
- After adding a dependency, `npm run test:packed` checks that the packed package still works outside the repository.
- Run Prettier only on the files you changed.
