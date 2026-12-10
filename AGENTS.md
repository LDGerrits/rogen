# Rogen

Rogen is a superset of Rojo: it writes `*.project.json` from `*.rogen.json`, then runs Rojo's commands. Wherever Rojo has a behaviour, match it, and check what Rojo does before you change one.

While you work, run `npm run test:changed`; before you open a pull request, `npm run check`. A failing lint rule or test says what to do. [CONTRIBUTING.md](CONTRIBUTING.md) covers setup and where each kind of test belongs.

What the checks can't catch:

- A command only parses flags and prints. A rule goes in `src/domain`, and a command that reports (`where`, `check`) asks the same code the write runs, so the two can't disagree.
- A failure the user can cause returns a `Result`, and its message says what is wrong and what to do.
- When you change printed output on purpose, `npm run test:e2e:update` rewrites the transcripts. Read its summary, and don't edit `expected.txt` by hand.
- Run Prettier only on the files you changed.
- A change users will notice gets a line under "Unreleased" in `CHANGELOG.md`.
