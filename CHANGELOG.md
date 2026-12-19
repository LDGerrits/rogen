# Changelog

All notable changes to Rogen are listed here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

## [2.0.0] - 2026-12-18

The core of 2.0 against 1.4.4. The beta and release candidate entries below list every step on the way, and [Migrating from v1](https://rogen-roblox.vercel.app/docs/v2/migrating-from-v1) says what replaces each 1.x key.

### Added

- `default.rogen.json`, a Rojo project file with three keys of Rogen's own: `routes`, `sourcePaths` and `compiledPath`. Rogen writes `default.project.json` from it.
- Routes by folder (`server/`), by name (`save@server.luau`), by file-name pattern (`*Controller`) or by marker file, and `*` for the files no other route covers.
- Rojo's commands through Rogen, such as `serve`, `build`, `upload` and `syncback`. They write the project file first, and `serve` keeps it current as you work. `rogen upload` takes Rojo 7.8.0's flags, and older Rojo keeps working.
- `rogen syncback` puts what you change in Studio back in the files that route it, all or nothing.
- `rogen check` reports each problem with a code and its fix, and `rogen where` says where a file lands in the game and how to require it. Both warn about a `tree` mount that doesn't exist.
- `rogen init` starts a Luau or roblox-ts project, adopts a Rojo project, or migrates a Rogen 1 project. It pins Rojo 7.8.0 and opens with the Rogen logo in a terminal.
- Rules for coding agents in `AGENTS.md`, a hook that checks what an agent changed, and `--json` on every command.

### Changed

- **Breaking:** A new config. Every command stops while a v1 `.rogen.json` is in the folder; `rogen init` migrates it.
- **Breaking:** Only the routes you declare exist, the outermost one wins, and each matches only its exact spelling. Prefixes and suffixes such as `server_Combat.luau` no longer route, and a file no route covers is left out with a warning.
- **Breaking:** Rogen needs Rojo 7.5.0 or newer, and Node 20.12 or newer.
- **Breaking:** `rogen build -o` builds a place, as Rojo's does, and command names are lower case only.

### Removed

- **Breaking:** `rogen watch`. Use `rogen serve`, or `rogen write --watch`.
- **Breaking:** The 1.x keys and flags, the `.structure`, `.sync`, `.verbatim` and `.unwrap` marker files, and several places from one config. Each place has a config of its own.

### Fixed

- The update notice names the right command for how Rogen was installed: `npx`, `pnpm dlx`, `bunx` or `yarn dlx` with the new version for a one-off run, pnpm, Yarn or Bun for their global installs, and for a project install the package manager it uses (by `packageManager`, else its lockfile), with the dev flag when the package that lists Rogen has it as a dev dependency. It used to say `npm i` for all of these, which under npx would have added Rogen to the project.
- Rojo now stops when Rogen is killed. Before, `rogen serve` run through Rokit left Rojo running on its port after Ctrl+C, because Rokit kills Rogen at once.
- `rogen init` in a Wally package leaves `*.project.json` out of `.gitignore`. Wally leaves out what `.gitignore` lists, so the published package had no project file.
- `rogen init` stops over places in subfolders, such as `places/lobby/default.project.json`, and says to run it in each. Before, it mounted each place inside the new one.
- When Studio deletes or renames a linked folder, `rogen syncback` removes the link, as Rojo does, instead of emptying the folder it points at. It also refuses a script with no name, and refuses deleting a `tree` node with no `$path`, as Rojo does.
- A Rogen 1 project is told to run `rogen init`, also once Rogen 1 has built it. Before, `write`, `build` and `serve` read the built `default.project.json` as a plain Rojo project.
- A project in another config's source paths that would put a DataModel inside the game gets a warning (`scan.nestedDataModel`) instead of advice to write it, and `rogen init` refuses to create one there. `rogen init` also refuses a project file Rojo can't parse instead of replacing it.
- An `Int64` beyond 2^53 keeps its exact value, as in Rojo, and a property of `1e400` is an error. Before, the first was rounded and the second written as `null`.
- `rogen write --watch` starts with the configs that load and picks up the others once they're fixed. Watch and serve no longer stop when a `.json` copy of a `.jsonc` config appears, or print an empty header when only a folder changes.
- A failed Rojo run is reported against the `.rogen.json`, not the project file Rogen wrote, and Rojo's reason reaches the `details` of `rogen serve --json` and the GitHub Actions annotation.
- `rogen check` given an instance path checks the file behind it instead of passing, and `rogen where` given one lists the files of that name before it suggests a folder for a new file. `where` is also much faster on large projects.
- Agent setup: `rogen init --agent-hook` sets up the coding agent that runs it, `init` under an agent or in a pipe suggests `rogen serve --json` in the background, `init --dry-run` shows the routes and the project it lifts, `--json` included, `write` removes a second Rogen block from `AGENTS.md`, and the hook checks the whole project after a turn that only deleted files.
- Diagnostics name their real cause: `route.unrouted` lists the route keys and spots a routing folder that nearly spells one, `tree.nodeClash` names the routing folder it leaves out, and `tree.runContextTarget` and `tree.mountClash` give their fix under each file.
- The update check never holds a command more than two seconds, even when DNS doesn't answer, and shows no notice under Azure, Jenkins, TeamCity or Bamboo.
- Smaller fixes to messages and help: a misspelled config name or `--no-` flag gets a better suggestion, commands and ports in messages can be pasted as they are, and the help examples run as written.

## [2.0.0-rc.3] - 2026-12-07

### Changed

- **Breaking:** a few `--json` fields are renamed, so the same thing has the same name in every command, such as `projectFile` and `message`. Only scripts that read `--json` output are affected.
- The Luau starter names its features in PascalCase, like the instances they become (`src/Greeter`).
- `rogen where` and `rogen check` find the config that reads a file, shared and compiled code included, and `rogen where ServerScriptService.X:12` gives the file and line Studio named.
- `rogen syncback` makes all of its changes or none, and is much faster on large places.
- `rogen init` checks that an existing Rojo project keeps its place before it writes, and pins Rojo whenever a tool manager is installed.
- Rogen needs Node 20.12 or newer.

### Fixed

- Many `rogen syncback` fixes: renames keep every side, and files Rojo doesn't sync, such as notes, are never deleted.
- `serve` and the watch modes no longer lose files when Rojo restarts, and write again when a place's tsconfig changes.
- A roblox-ts place no longer ships empty scripts for files its tsconfig excludes.
- Many `rogen init`, `where` and agent setup fixes.
- Many diagnostic fixes.

## [2.0.0-rc.2] - 2026-11-23

### Changed

- The roblox-ts starter follows TypeScript naming, with kebab-case files in lowercase folders such as `src/greeter/shared/greeting.ts`. The Luau starter follows `rojo init`, with lowercase folders, PascalCase files and `ReplicatedStorage/Shared`.
- `rogen init` is simpler: shorter next steps and warnings, the sample Baseplate and lighting in the config's `tree` instead of a `place` folder, and a first place named `lobby` with `--places`.

## [2.0.0-rc.1] - 2026-11-22

### Added

- Pattern routes: a key such as `*Controller` or `*.tsx` routes files by their name, so code named for its role needs no `@` on each file.

### Changed

- **Breaking:** a folder, `@` name or marker file routes only when spelled exactly as its key. A near miss, such as `server/` or `Save@Sever.luau` under a `Server` route, is an error rather than code sent to `*`. `rogen init` renames such folders for you.
- **Breaking:** an init script's route routes only the script, so `init@Server.luau` and `init@Client.luau` give each side its own.
- **Breaking:** two files that make one instance, such as `Types.lua` beside `Types.luau`, are an error, and so is a `.Server` or `.Client` that Rojo doesn't read, such as in `Main.Server.luau`.
- **Breaking:** command names are lower case only, as in Rojo.
- `rogen init` mounts only the package folders that are installed, so a missing one stops `serve` instead of failing in Studio. Its `.gitignore` also covers built places, `node_modules` and package folders.
- `rogen init --places` for roblox-ts uses the Luau layout and works with TypeScript 6.
- `rogen where` fails only on an error about what you asked. `rogen check` stays the gate.
- The agent rules are much shorter, and `rogen write` and `rogen serve` keep them up to date. The agent hook works on Windows and in git worktrees.

### Fixed

- `rogen init` keeps every file of an existing Rojo project where Rojo put it, and migrates more v1 projects.
- Many `rogen syncback` fixes: renames keep the project's layout, nothing is removed for an instance it can't place, and large places sync back in seconds.
- `serve` and `--watch` no longer lose a folder after you fix an error that stopped the write.
- `rogen where` is much faster on large projects.
- `--json` prints only its document, even when Rogen crashes.
- Many diagnostic fixes.

## [2.0.0-beta.4] - 2026-11-10

### Added

- With a `compiledPath`, sync rules can read scripts of any language that compiles to Luau.
- Warnings when a sync rule and a script's name disagree on its class, and when a source path holds no file Rojo reads.

### Changed

- **Breaking:** `emitLegacyScripts: false` works as it does in Rojo. Rogen no longer keeps routed client scripts LocalScripts, and warns about the ones in `StarterPlayerScripts` or `StarterCharacterScripts`, where they run twice.
- A failed or stopped `rogen init` puts the folder back as it was.
- A second Ctrl+C stops every process Rogen started at once.

### Fixed

- Many `rogen syncback` fixes, such as for two runs at once, case-only renames and files saved while it runs.
- Many `serve` and `--watch` fixes for files and configs that change while they start.
- Ctrl+C on any command stops Rojo too and exits with 130.
- On Windows, Rogen waits for a project file another program holds instead of failing.
- Routing by `.server` and `.client` works for a sync rule on any extension.
- Fewer false warnings about files the tree mounts.

## [2.0.0-beta.3] - 2026-11-01

### Changed

- `rogen init` asks fewer questions, and shows the plan's warnings before you accept.
- `rogen write --watch` with no project follows every config of the folder.
- `--json` prints nothing on stderr, and a burst of file changes is named only under `--verbose`.

### Fixed

- Many `rogen init` fixes, such as for Rojo's template layout and roblox-ts projects.
- Many `rogen where` and `rogen check` fixes.
- `serve` and `--watch` keep going when Rojo crashes on deleted folders.
- `--watch` no longer misses a folder that comes back or becomes readable.
- The command line is read as Rojo reads it, `--` and repeated options included.

## [2.0.0-beta.2] - 2026-10-31

### Added

- `rogen init` migrates a Rogen 1 project.
- `rogen syncback` works on a project with a `compiledPath`.
- `rogen fmt-project` keeps comments.

### Changed

- **Breaking:** `rogen init` drops the flags for what is one line in the config, and writes a `*` route by default.
- **Breaking:** Rojo failures use the `rojo.*` codes in every command.
- Output is shorter and closer to Rojo's.
- `--watch` runs Rojo's own watch, and Ctrl+C exits with 130.

### Fixed

- Many `rogen syncback` fixes.
- Behaviour that differed from Rojo, such as empty folders and values Rojo can't read.
- File names with control characters are escaped in output.

## [2.0.0-beta.1] - 2026-10-26

### Added

- `default.rogen.json`, a Rojo project file with Rogen's keys `routes`, `sourcePaths` and `compiledPath`. Rogen writes `default.project.json` from it.
- Routing by folder (`Server/`), by name (`Save@Server.luau`) or by marker file (`@Server`).
- The `*` fallback route, for files that no other route covers.
- Rojo's commands through Rogen: `serve`, `build`, `upload`, `sourcemap`, `syncback`, `fmt-project` and `plugin`. They take Rojo's flags and write the project file first.
- In a folder with a plain `default.project.json` and no config, Rojo's commands run on that file as Rojo would.
- `rogen write`, which writes the project file, and with `--watch` writes it on every change.
- `rogen check`, which reports each problem with a code and its fix.
- `rogen where`, which prints where a file lands in the game and how to require it.
- `rogen help`, which prints a command's flags or what a diagnostic code means, and `rogen doc`, which opens the docs or prints a topic offline.
- `rogen init` adds Rogen's rules for coding agents to `AGENTS.md`, and can add a hook that checks the files an agent changed before it ends its turn.
- `--json` on every command, for one JSON document instead of text.
- A new docs site at [rogen-roblox.vercel.app](https://rogen-roblox.vercel.app).

### Changed

- **Breaking:** Rogen needs Rojo 7.5.0 or newer.
- **Breaking:** The outermost route wins. In 1.x the deepest rule won.
- **Breaking:** Only `@` routes a name. Prefixes and suffixes such as `server_Combat.luau` and `Combat_Server.luau` no longer route, and Rojo's `.server` and `.client` keep their meaning.
- **Breaking:** Only the routes you declare exist. A file that no route covers is left out with a warning, instead of going to `ReplicatedStorage`.
- **Breaking:** A `^` file goes to the root of its route's target, not of the service.
- **Breaking:** `rogen build -o` builds a place, as Rojo's does.
- **Breaking:** Every command stops with `legacy.config` while a v1 `.rogen.json` is in the folder. See [Migrating from v1](https://rogen-roblox.vercel.app/docs/v2/migrating-from-v1) to move a project.

### Removed

- **Breaking:** The 1.x config keys and flags. `source` is now `sourcePaths`, `aliases` and the built-in keywords are now `routes`, a mode's `build` is now `compiledPath`, and `project` is now the config's `tree`. `casing`, `unwrap`, `verbatim`, tags and modes are gone; [Migrating from v1](https://rogen-roblox.vercel.app/docs/v2/migrating-from-v1) says what replaces each.
- **Breaking:** The `.structure`, `.sync`, `.verbatim` and `.unwrap` marker files.
- **Breaking:** Several places from one config. Each place has a config of its own.
- **Breaking:** `rogen watch` and `-w`. Use `rogen write --watch`, or `rogen serve`, which writes the project file on every change.

## [1.4.4] - 2026-08-20

### Fixed

- Custom aliases for nested services (`StarterCharacterScripts` or `StarterPlayerScripts`) generate the correct nodes in the project file again. This broke in 1.4.2.

## [1.4.3] - 2026-08-15

### Fixed

- Folders with a version in their name, such as `sleitnick_signal@2.0.3`, were taken for data files and removed from the build. Rogen now only takes the data file extensions that Rojo and Argon support.

## [1.4.2] - 2026-08-10

### Added

- A log line for the first run, even when nothing changed.

### Changed

- Generated entries use Rojo's optional path form (`{ "optional": path }`), so deleting a file or folder during `rojo serve` no longer crashes Rojo.
- Watching polls for changes on Windows, so editors such as VS Code no longer show "folder in use" prompts.
- Generated folders set `$ignoreUnknownInstances: false`.
- The project file is written atomically, so a watcher never reads a half-written file.
- A better project tree when you use `globIgnorePaths`.

### Fixed

- `*.d.ts` files were not ignored. This broke in 1.4.0.
- Undefined service containers went out of sync.
- In Luau projects, the watcher fired in the middle of a deletion and rebuilt deleted paths as empty stubs. Placeholder stubs are now made only for compiled projects (TypeScript or Darklua).

## [1.4.1] - 2026-08-01

### Changed

- An unmapped data file no longer stops the build. Rogen leaves it out of the tree, finishes the build, and warns you to use `globIgnorePaths` or to wrap it in a folder.

### Fixed

- Folder collapsing overwrote a parent node's own `$path`. Rogen now skips folder collapsing on nodes with a `$path`.

## [1.4.0] - 2026-07-31

### Added

- Tags, which leave files out of a build, such as tests and mock data. Define tags in your config and apply them to files or folders.
- The `unwrap` config option, which removes the global wrapper folders.
- The `globIgnorePaths` config option, which ignores files by pattern.
- The `casing` config option, which sets folder names to `"camelCase"` or `"PascalCase"` (contributed by @bo-rges).
- Invisible folders: a folder name in parentheses, like `(inventory)`, keeps its files together on disk but leaves the folder out of Roblox Studio.
- File hoisting: a `^` at the start of a file name places it at the root of a service.
- The `.structure`, `.sync`, `.verbatim` and `.unwrap` marker files, which change how Rogen reads a folder.
- The plus sign (`+`) as a routing delimiter in file names, beside dots, hyphens and underscores.
- Support for data files such as `.json` and `.yml`.
- Full support for Argon.
- Warnings for colliding file paths, and for an old configuration, saying what to change.
- The `watch` and `init` commands. The `-w`, `--watch`, `-i` and `--init` flags still work.
- The `-v` and `--version` flags.
- The npm package: `npm i @ldgerrits/rogen`.
- A [documentation website](https://rogen-playfully.vercel.app).

### Changed

- **Breaking:** Paths in the config are resolved from the `.rogen.json` file, not from your terminal's folder, so Rogen runs from any folder. Paths given as flags still use your terminal's folder.
- **Breaking:** The `project` config option replaces `template` for the base tree.
- **Breaking:** The `verbatim` config option replaces `keepRouteNames`.
- **Breaking:** The `-t` flag activates tags. It no longer sets the template.
- **Breaking:** The `-p` and `--project` flags set the project file, which `-t` used to do.
- A file name that is exactly a routing keyword is now its name, not a routing affix.
- The generated Rojo tree crashes Rojo far less when you delete files or folders.
- Clearer log messages.

## [1.3.1] - 2026-06-30

### Changed

- Rogen's code moved to TypeScript. Nothing changes in how you use it.

## [1.3.0] - 2026-06-27

### Added

- Marker files: an empty `.server`, `.client` or `.shared` file routes the folder it is in, and the folder keeps its name.
- Routing prefixes: a keyword can start a file name as well as end it, as in `server.data.ts` or `serverData.ts`.

### Changed

- **Breaking:** A file's prefix or suffix overrides its folder and its marker file. Before, the folder won.
- **Breaking:** `keepSuffixes` and `-k, --keepSuffixes` are renamed to `keepRouteNames` and `-k, --keepRouteNames`.

## [1.2.2] - 2026-06-15

### Fixed

- Watching on Linux, which now uses chokidar instead of `fs.watch`.

## [1.2.1] - 2026-06-01

### Fixed

- A bug in watching introduced in 1.2.0.

## [1.2.0] - 2026-06-01

### Added

- Several sources: `source` takes a list of folders, and `-s` can be given more than once. Folders with the same route merge, and when two sources hold the same file, the one listed last wins.

## [1.1.1] - 2026-05-22

### Added

- The `-i` and `--init` flags, which write a default `.rogen.json`.
- The `aliases` config option, which routes your own keywords or folders to a service, such as `"Controller": "ReplicatedStorage"`, and can override the default routing.
- The `keepSuffixes` config option and the `-k` flag, which keep routing suffixes in script names.

## [1.1.0] - 2026-05-21

### Changed

- Rogen reads `.rogen.json`, or else the first `*.rogen.json` in the folder.

### Fixed

- The `-h` and `-b` flags, which the help listed but Rogen didn't read.
- The built-in config Rogen uses when there is no `.rogen.json`.

## [1.0.2] - 2026-05-20

### Changed

- Compiled files that are not there yet get an empty placeholder right away, so Rojo doesn't fail and the compiler has the tree it needs. Before, Rogen waited up to 5 seconds and then dropped them.

## [1.0.1] - 2026-05-19

### Added

- The `-w` and `--watch` flags, which regenerate the project file when your files change, so you no longer need chokidar-cli.
- The `--help` flag.

### Changed

- Rogen waits for compiled output, such as roblox-ts's, before it writes the project file.

## [1.0.0] - 2026-05-19

### Added

- Routing files to Roblox services by folder name (`server`, `client`, `shared` or a service name) or by file-name suffix, and generating the Rojo project file from them.
- Support for Luau, roblox-ts and Darklua.

[unreleased]: https://github.com/LDGerrits/rogen/compare/v2.0.0...HEAD
[2.0.0]: https://github.com/LDGerrits/rogen/compare/v2.0.0-rc.3...v2.0.0
[2.0.0-rc.3]: https://github.com/LDGerrits/rogen/compare/v2.0.0-rc.2...v2.0.0-rc.3
[2.0.0-rc.2]: https://github.com/LDGerrits/rogen/compare/v2.0.0-rc.1...v2.0.0-rc.2
[2.0.0-rc.1]: https://github.com/LDGerrits/rogen/compare/v2.0.0-beta.4...v2.0.0-rc.1
[2.0.0-beta.4]: https://github.com/LDGerrits/rogen/compare/v2.0.0-beta.3...v2.0.0-beta.4
[2.0.0-beta.3]: https://github.com/LDGerrits/rogen/compare/v2.0.0-beta.2...v2.0.0-beta.3
[2.0.0-beta.2]: https://github.com/LDGerrits/rogen/compare/v2.0.0-beta.1...v2.0.0-beta.2
[2.0.0-beta.1]: https://github.com/LDGerrits/rogen/compare/v1.4.4...v2.0.0-beta.1
[1.4.4]: https://github.com/LDGerrits/rogen/compare/v1.4.3...v1.4.4
[1.4.3]: https://github.com/LDGerrits/rogen/compare/v1.4.2...v1.4.3
[1.4.2]: https://github.com/LDGerrits/rogen/compare/v1.4.1...v1.4.2
[1.4.1]: https://github.com/LDGerrits/rogen/compare/v1.4.0...v1.4.1
[1.4.0]: https://github.com/LDGerrits/rogen/compare/v1.3.1...v1.4.0
[1.3.1]: https://github.com/LDGerrits/rogen/compare/v1.3.0...v1.3.1
[1.3.0]: https://github.com/LDGerrits/rogen/compare/v1.2.2...v1.3.0
[1.2.2]: https://github.com/LDGerrits/rogen/compare/v1.2.1...v1.2.2
[1.2.1]: https://github.com/LDGerrits/rogen/compare/v1.2.0...v1.2.1
[1.2.0]: https://github.com/LDGerrits/rogen/compare/v1.1.1...v1.2.0
[1.1.1]: https://github.com/LDGerrits/rogen/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/LDGerrits/rogen/compare/v1.0.2...v1.1.0
[1.0.2]: https://github.com/LDGerrits/rogen/compare/v1.0.1...v1.0.2
[1.0.1]: https://github.com/LDGerrits/rogen/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/LDGerrits/rogen/releases/tag/v1.0.0
