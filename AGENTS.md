# Rogen

Rogen is a superset of Rojo: it writes `*.project.json` from `*.rogen.json`, then runs Rojo's commands. Wherever Rojo already has a behavior, match it, and check what Rojo does before you change it.

Run `npm run check:changed` while you work and before you push. It lints, type-checks and runs the unit and end-to-end tests your changes reach, while CI runs every check on the pull request. When a lint rule or test fails, its message says what to do. [CONTRIBUTING.md](CONTRIBUTING.md) covers setup and where each kind of test belongs.

What the checks can't catch:

- A command only parses flags and prints. Rules go in `src/domain`, and a command that reports, such as `where` or `check`, asks the same code the write runs, so the two can't disagree.
- A failure the user can cause returns a `Result`, and its message says what is wrong and what to do.
- When you change printed output on purpose, `npm run test:e2e:update` rewrites the transcripts. Read its summary, and don't edit `expected.txt` by hand.
- Run Prettier only on the files you changed.
- A change users will notice gets a line under "Unreleased" in `CHANGELOG.md`.
