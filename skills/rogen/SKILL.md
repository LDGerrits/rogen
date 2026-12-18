---
name: rogen
description: Set up Rogen, which places Roblox code by its folder and file names and generates the Rojo project file. Use to start a Roblox project, move a Rojo project onto Rogen, reorganize code into feature folders, or when a repo has a *.rogen.json and its AGENTS.md or CLAUDE.md has no Rogen section.
---

# Setting up Rogen

Rogen's [agent rules](agent-rules.md) belong in the repo's `AGENTS.md`, where every session reads them. This skill gets a repo there. Read the rules before you change any code.

## Start a project, or move a Rojo project onto Rogen

1. Run `rogen init --dry-run --json` in the project folder, or `rogen init <folder> --dry-run --json` for a new one. It writes nothing.
2. Read `decided`, `notes` and `warnings`. Each `decided` entry names the flag that changes it: `{"question": "sample", "value": true, "flag": "--no-sample"}` means init writes the Greeter sample, and `--no-sample` leaves it out. `notes` say what init leaves alone and how it read the folder, and `warnings` name code that Rogen would place nowhere. Settle each warning with the user before you run `init`. Ask the user about each choice the repo doesn't settle: Luau or roblox-ts, one place or several, and the hook that checks changed files when an agent's turn ends (`--agent-hook`).
3. Run `rogen init` with those flags. It writes the `*.rogen.json` and adds the agent rules to `AGENTS.md`.
4. Do what its `nextSteps` say, then run `rogen check` and fix what it prints.

`init` lifts the tree of an existing `default.project.json` into `default.rogen.json`, or, with none there, each place's project file, such as `lobby.project.json` into `lobby.rogen.json`. From then on changes go in the configs. To start a new tree instead, move those project files away first. When the lift would put a file elsewhere in the game, `init` stops with `init.liftDiffers` and writes nothing: show the user what it prints.

Beside a Rogen 1 config (a `.rogen.json` with `source`, `aliases` or a mode), `init` migrates it instead: `moves` in the dry run lists each file it renames, the v1 config to `.rogen.json.v1` first. Commit before you run it, so `git diff` shows the renames. It never lifts the `default.project.json` that v1 generated.

## Add the agent rules to a repo that has Rogen

Run `rogen init --agent-rules` in the folder of the `*.rogen.json`. It adds the rules to `AGENTS.md`, imports them into a `CLAUDE.md` or `GEMINI.md` that is there, and changes no config. Ask the user whether to add the hook too (`--agent-hook`). `rogen write` keeps the rules current after that.

## Reorganize into feature folders

A project moved from Rojo has one folder for the server and one for clients (`src/server`, `src/client`). Grouping it by feature changes instance paths, so agree the feature names with the user first, then for each feature:

1. `git mv` its files into `src/<feature>/<route key>/`, spelled exactly as the key: `src/server/Shop.luau` → `src/Shop/server/Shop.luau` with a `server` key.
2. Run `rogen where src/<feature> --json` and change every require of a moved module to its `require`, `script.Parent` requires included. A moved file's own `script.Parent.X` requires of files that stayed behind break too. Where `require` is `null`, don't invent one: for a module under a Starter container, `requireNote` says where its clone is at runtime.
3. Run `rogen check src/<feature>` and fix what it prints.
