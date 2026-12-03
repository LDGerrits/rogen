# Changelog

All notable changes to Rogen are listed here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Changed

- `rogen init`'s Luau starter names its features in PascalCase, as the instances they become (`src/Greeter`, `src/lobby/Welcome`), so a require reads `ReplicatedStorage.Shared.Greeter.Greeting`. Route folders and keys stay lowercase, and roblox-ts keeps its lowercase names.
- `rogen where ServerScriptService.X:12` gives the file with the line for a Luau script, as `rogen where -` does, and names the compiled file the line is in for a script a config compiles; `--json` entries have `instance` and `line`. A compiled file that doesn't exist yet says so in a listing of the compiled folder too, and a mounted one in its answer. On a plain Rojo project, `where` and `check` say that nothing in the tree mounts a file instead of naming source paths, and `scan.unmountedSource` says to mount the folder or run `rogen init`.
- `rogen where` answers the paths and instances named beside a config through that config alone: `rogen where lobby src/common/Util.luau` answers for `lobby`. It used to answer for the nearest config and drop the file from `lobby`'s list.
- `rogen where` and `rogen check` answer shared code that no config at or above reads through the places beside it that do, so the agent hook checks it too, and answer a path that the default config beside them doesn't read, such as a compiled file, through the configs there that do. A file in a folder a config mounts through its tree, such as `Packages/`, is answered through that config, with its `require`. `skipped` entries in `--json` no longer carry `readers`.
- `rogen where <instance>` and `rogen where -` answer through the nearest configs that place the instance: those of the current folder or the nearest above, then the configs around it, such as `places/*` from the repo root or `places/arena` from `places/lobby`. They used to read only the current folder's default config, and failed at the root of a project of places. `rogen where -` writes a script a config compiles, such as roblox-ts output, as the compiled file whose line Studio counts, and names its source; `--json` has it as `synced`.
- `rogen where` and `rogen check` refuse a word that is neither a config here nor a file, such as a misspelt config name, with exit code 2. With no config here, the errors of other commands name the configs above or below instead of suggesting `rogen init`.
- `rogen init` checks a lift before it writes: it compares where each file of the lifted config would land with what `rojo sourcemap` reads from `default.project.json`, and stops with `init.liftDiffers`, writing nothing, when a file would land elsewhere. `--dry-run` shows the same error. Without Rojo installed, or when Rojo can't read the project, it notes that it didn't compare.
- `rogen syncback` keeps the old file of an instance it couldn't place, such as a script Studio moved below a module stored as one file, and warns (`syncback.unplaced`) with the instance and what to do. It never removes a README, an image or another file Rojo doesn't sync from a folder whose instance stays or moved without it. It used to remove such files and leave the code in no file.
- When a syncback can't undo a failed run, it keeps the removed files in `.rogen-syncback/removed-*`, named by their path in the project, and every later run, a `--dry-run` included, leaves them alone and warns that they are there until you delete them. A new `.gitignore` from `rogen init` ignores `/.rogen-syncback/`.
- `rogen serve`, `build --watch` and `sourcemap --watch` restart Rojo when the project file stops ignoring a path that still exists, since Rojo keeps the ignores it started with until it restarts. Serve prints why, and `stopped` lines in `--json` have the reason `restarted`.
- `rogen init` reads a project as roblox-ts by its code: TypeScript sources under the `tsconfig.json`'s `rootDir`, with a compiler installed or listed, or more TypeScript than Luau without one. A Luau project that has a `tsconfig.json`, TypeScript tooling or roblox-ts among its dev dependencies is lifted as Luau.
- Under `--json`, Ctrl+C or SIGTERM during `build`, `sourcemap`, `upload` or `plugin` prints a document with a `cancelled` error, and `rogen help --json` lists exit code `128+N`. `rogen help codes --json` gives each code's `severities`.
- The `rogen write ...` hints name the config from the folder you ran in, and their `run.cwd` is that folder.
- `rogen where` shows the `require` of a module inside a mounted folder (`require` or `requireNote` in `--json`).
- A config or meta file with a syntax error reports only the first error.
- `rogen syncback` applies its changes all or nothing. When a file can't be changed, such as one another program holds open on Windows or a folder without write permission, it undoes what it had done, names the file and exits 1, with nothing changed. It used to go on, leave both the old and the new copy of a renamed feature, and exit 0. If undoing fails too, it lists each file left changed and keeps the removed files in `.rogen-syncback`. Ctrl+C while it writes undoes what it had written.
- `rogen syncback --json` lists the folders in `changes`, as `--list` prints them, and a dry run says `wouldWrite` for a project file that doesn't exist yet.
- `rogen where --json` has `notes`, the reasons a config lists no file, and `requireNote` for a module under a Starter container, where the text names the module's runtime path.
- `rogen check` notes a path in a source path that nothing places, such as a typo, and lists it under `skipped` as `notFound` in `--json`.
- A config that isn't UTF-8, such as one Windows PowerShell wrote as UTF-16, gets one `config.unreadable` error instead of a syntax error for each character.
- `rogen init` writes each file through a staged copy, so a crash can't leave one empty, and refuses to start over beside a `.rogen.json.v1` that a stopped migration left (`legacy.migrationUnfinished`).
- In a folder of Rojo places with no `default.project.json`, `rogen init` says it lifts only `default.project.json` and that its new default place is none of them, and doesn't suggest serving it.
- `route.ignoredAt` suggests moving the file out of the route that governs it first, and says that dropping the `@` leaves it in that route. `route.dotRoute` renames a script such as `Main.Server.luau` to `Main@server.luau`, which stays a ModuleScript.
- Planning a syncback over many new or renamed files is far faster: 200 new modules take about a second instead of a minute and a half, and renaming a 400-file feature about two seconds instead of two minutes. Ctrl+C now stops a syncback while it plans.
- `rogen serve` and the watch modes start a little faster on large projects.
- `rogen build --watch` and `rogen sourcemap --watch` stop with exit code 1 when Rojo can't be found, as `rogen serve` does. They used to keep watching and repeat the error on every change.
- `rogen check` and `rogen where` fail with "not found" for a config file that doesn't exist, as `rogen build` does. A typo in a CI step used to pass with a note.
- `rogen check` notes an instance path that no file places, and lists it under `skipped` as `noFile` in `--json`. It used to check nothing and print nothing.
- `rogen check` warns about a config inside a source path whose project file isn't written yet (`scan.unwrittenNestedConfig`). Until it is, Rojo reads its folder as a plain folder, so a fresh clone builds another place than a machine that ran `rogen write` there.
- `rogen check` warns when the tree mounts an `X.project.json` that `X.rogen.json` writes and nothing has written yet (`output.mountedProjectMissing`), with the fix `rogen write X`. The build used to fail with Rojo's generic `$path` error.
- `rogen serve` refuses an `--address` that isn't an IP address, with exit code 2, as Rojo does. An address that doesn't answer is no longer reported as a port another process holds.
- A project argument that isn't a project exits with code 1 whether or not the path exists, as Rojo does.
- A flag given together with its `--no-` form, such as `rogen init --places --no-places`, is a usage error, as a repeated flag is.
- `rogen syncback --dry-run --json` reports a project file that is already current, and a syncback that changes nothing, as `unchanged` instead of `wouldWrite`.
- `rogen syncback` fails with `syncback.unwritableName` (exit code 1) for duplicate instance names, names no file can have and names too long for a file, and names the instance. A duplicate name inside a feature used to exit 2 with no code.
- A missing or empty `--input`, or one that isn't a place file, is reported as a problem with that file, not with `default.project.json`.
- `rogen init` refuses a v1 migration when `.rogen.json.v1` already exists (`legacy.setAsideTaken`), in a dry run too. The dry run used to promise a migration the real run couldn't do.
- `rogen init` warns when lifting `default.project.json` keeps fewer of its comments than the file had (`init.commentsDropped`).
- A lifted Darklua project gets a next step that says its default project now builds the unprocessed `src`, and to build releases with `rogen build dist`.
- Planning a syncback or a v1 migration over many moved or renamed files no longer takes quadratic time. Migrating 900 renamed files took over two minutes and now takes about a second.
- `rogen build --watch` and `rogen sourcemap --watch` check the project file against the Rojo that runs each time they write it, as `rogen serve` does. A project that Rojo can't read, such as one with `syncRules` before Rojo 7.5, stops the watch with exit code 1 before Rojo starts, as `rojo build --watch` exits. After Rojo started, it is reported and Rojo keeps running. They used to check only when Rojo started, and kept watching without Rojo.
- `rogen build --watch` and `rogen sourcemap --watch` stop with exit code 1 when their config can't be read before Rojo first starts, as `rogen serve` does and as `rojo build --watch` does with a project it can't read. Replacing `default.rogen.json` with a `default.rogen.jsonc` that writes the same project file no longer restarts Rojo, which reloads the file itself.
- `rogen check` with a path also gives the findings about the path's config itself, such as the compiled path's warnings, so `rogen check src` says what `rogen check` says about `src`.
- Installing Rogen from npm installs one package, plus `fsevents` on macOS as before. The bundle already held all of Rogen's code, but npm still installed its 22 dependencies beside it.

### Fixed

- `rogen syncback` renames a feature on every side at once, a feature whose module gains or loses a child, and a feature holding a folder script with an empty folder, and keeps a renamed feature in the source path it was in. These used to leave files out and remove the old ones, or stop with an error that said to delete code.
- When Studio renames a feature, `rogen syncback` warns (`syncback.unplaced`) that its JSON, TOML or YAML modules moved as they were, since Rojo can't sync a data module back: a change made to one in Studio has to be copied by hand.
- `rogen syncback` removes a folder Studio emptied, deletes an empty Folder Studio deleted, keeps a renamed file in its `(group)` folder with its `^` or route mark, removes the old file of a renamed child beside a file `globIgnorePaths` matches in one run, and writes a tag or attribute on a folder that holds only ignored files into that folder's `init.meta.json`.
- `rogen syncback` treats deleting an instance a project compiles as a `syncback.compiledPath` warning when the project file defines its node, gives `syncback.unwritableName` for two instances of one name under a script, and no longer lists a removal it doesn't do.
- Undoing a failed syncback works when the sources are on another file system than the project folder, no longer turns a symlinked source folder into a real one, and no longer reports a failed undo when a file sits where a folder goes. Ctrl+C during a syncback says that nothing was changed, a full disk gets its own hint, and on Windows a folder that can't be renamed by letter case fails and undoes the run.
- `rogen init` no longer changes the place of a lifted project whose mounted folder holds `.server` or `.client` scripts, or mounts the same source folder twice. A lift that would change where a file lands, such as one that mounts a folder a second time or holds folders named like Rogen's syntax (`^Name`, `(Name)`), stops with `init.liftDiffers` and writes nothing. It no longer routes code only another project file or an unmounted `src` holds, keeps the empty Folder of a routed folder with no instances, and leaves a package folder git tracks out of the new `.gitignore`.
- `rogen init` tells agent files apart by the file they lead to: it leaves a link to nothing alone, follows links that end at `AGENTS.md`, and gives a `CLAUDE.md` that is a copy of `AGENTS.md` its import.
- `serve` and the watch modes, after Rojo restarted, no longer keep a file renamed within a moment of the restart under its old name and stop writing. The ignore globs beside an init script are written in path order, so `rogen check` no longer reports `output.differs` after a watch session.
- A tree node on a route target with only attributes or children gets the Folder class even when no file lands there, so `rogen build` no longer fails on it. A folder with an `init.meta.json` `className` in two source paths no longer writes a mount Rojo refuses.
- `tree.instanceClash` no longer fires for an init script whose folder is reached through a routing folder, an invisible folder or another source path, and `scan.unmountedSource` no longer warns about a source path a config beside it routes, whether or not its project file is written.
- A folder where Rojo reads a meta file is `meta.unreadable`, and a config with both `.rogen.json` and `.rogen.jsonc` is `config.bothExtensions`, so `rogen check` catches what the build used to fail on.
- The Rojo hints say `rokit init` first in a folder with no `rokit.toml`, `init.fileExists` names a file that blocks create-roblox-ts, `init --json` warnings have absolute files, and `rogen write .rogen.json` explains that a config needs a name.
- `rogen syncback` no longer crashes when a file directly under the root folder of a project whose tree is a `$path`, such as a lifted library, is renamed, removed or moved.
- `rogen syncback` writes a Studio edit to a folder script stored as `init.lua` or `init.server.lua` into that file. It used to drop the edit.
- A syncback that edits the config's tree writes the project file from the edited config, so `rogen check` passes right after it.
- `rogen syncback` no longer warns (`syncback.leftBehind`) about a folder it removes in the same run, or one that no `*` or pattern route would make an instance.
- `rogen syncback` blames the place file when Rojo can't read it, such as an empty or corrupt one, and refuses an upper-case place extension, as Rojo does. `syncback.unwritableName` names the instance inside a feature, and a `.rogen-syncback` it can't make or clear is `syncback.workFolder`.
- On Windows and macOS, `rogen syncback` renames a feature folder that Studio renamed only in letter case. It writes a changed float in the config's tree as `3.0`, as `rogen fmt-project` does.
- `rogen init` names a mounted file as Rojo does, and keeps the class of a lifted `StarterPlayerScripts` that carries settings. Each of these built another place before.
- `rogen init` escapes the `.gitignore` lines for hand-written project files and names them in its next step, no longer lists a nested config's project file among them, no longer warns about TypeScript files at the root or says "Move it into undefined", says what `release.rogen.json` is, and doesn't take a compiler's `outDir` holding only Luau files as the source path.
- `rogen init`'s `init.commentsDropped` warning no longer tells a run that has already written to copy the comments first.
- `rogen build LOBBY` takes `lobby.rogen.json` where the file system ignores case, instead of calling it a copy of itself, and a `Default.rogen.json` beside a `Default.project.json` no longer builds the stale project file. `rogen where` and `rogen check` answer a path that the config spells in another case there, and `rogen check` warns about that spelling, since it fails on Linux.
- `rogen init`, `rogen write` and `rogen build lobby` say a config that is a folder can't be read (`config.unreadable`).
- `rogen check` warns when the tree mounts a folder whose `default.rogen.json` isn't written yet. It no longer warns for an `{ "optional": ... }` mount, a `.project.jsonc`, or a nested config that `globIgnorePaths` hides, and no longer reports files that another project file beside the config mounts as mounted by nothing.
- `rogen where` names what a config without routes mounts instead of saying it places no file, starts a file in the root mount at the project's name, as `rojo sourcemap` does, and prints no require beside an error about the file.
- A file or folder whose name isn't valid UTF-8 is left out and reported (`scan.portableName`) instead of becoming a `$path` Rojo skips, and a pipe or socket named like a meta file no longer hangs `write`, `check` and `where`. A path too long for the file system is `scan.unreadable`.
- When a pinned Rojo fails to run, the error says to run `rokit install`, and a cut-off `rokit.toml` is named with its line.
- A stray comma in a config is reported once, and a broken folder meta and a broken file meta are reported in one run.
- `rogen init` keeps a file's permissions when it replaces it.
- `rogen check` and `rogen where` note a path that doesn't exist once, however many configs sit in the folder.
- Stopping one `rogen serve` no longer removes the record of another serve of the same project on another address.
- On Windows, `rogen write` waits for a project file another program holds before reading it, as it does before replacing it, `init` writes its paths with `\`, and the `cd` hint quotes a folder name with `$` for PowerShell.
- The docs' steps for moving a Rojo project and adding a place run as written, and the v1 docs install Rogen 1.
- `rogen syncback` no longer removes a file it doesn't sync, such as a README, a `.luaurc`, an image or a file `globIgnorePaths` matches, from a folder it writes into, such as when Studio moves a feature to another side. When a folder is left holding only such files and the place no longer has its instance, it warns (`syncback.leftBehind`), since the next build would bring the instance back.
- `rogen syncback` no longer writes an attribute of an emptied feature side into a meta file that applies to nothing, which lost the attribute. It no longer refuses an attribute on one side because of another side Studio deleted in the same edit.
- Rojo's errors during `rogen syncback` name your project file, not Rogen's staging file.
- The `rogen syncback` summary counts the paths it lists, folders included. Its messages for a routed folder whose class changed, an instance named like an init script and a lock left by a crash say what happened and what to do.
- `rogen init` keeps a folder that the lifted project mounts inside another mounted folder in both places Rojo put it. It used to drop the first, without a warning.
- The `.gitignore` that `rogen init` writes no longer hides project files you wrote by hand, such as a package's `default.project.json` or a place project init leaves alone. It lists each with a `!` line.
- When `rogen init` is cancelled or times out while create-roblox-ts runs, it ends npm and everything npm started before it puts the folder back. Those processes used to write `package.json` and `node_modules` back afterwards.
- `rogen init --language roblox-ts` in a folder that create-roblox-ts would refuse says which files are in the way before it runs anything. It used to fail with "npm error code 1".
- With `CLAUDE.md` a symlink to `AGENTS.md`, `rogen init` adds Rogen's rules once and no self-import. An `AGENTS.md` with only the opening marker no longer counts as having the rules. Agent files that aren't UTF-8 are left alone, and init's undo copy of a file is byte for byte what it was.
- Ctrl+D at a `rogen init` prompt cancels it with exit code 1, as Ctrl+C does. It used to exit 0 with nothing written.
- `rogen init` says which v1 project files a config now writes and which stay as v1 left them.
- `rogen init` no longer warns that code mounted through a `$path` to another `.project.json` isn't placed.
- A Rogen 2 config with a stray `source` key is no longer called a Rogen 1 config, which `rogen init` would have replaced. It gets `config.unknownField`.
- A bare `.rogen.json` v1 config gets a diagnostic code (`legacy.config`), in text and in `--json`.
- A failed `rogen plugin install` or `uninstall` reports `rojo.commandFailed`, with `diagnostics` in `--json`.
- Identical configs report one error each, not one per pair.
- A config with a syntax error reports it once, not once per thing the parser expected.
- The warning about a project file that differs from its config no longer says its sources changed when the file was edited by hand.
- `rogen where` says why it lists nothing for a config without routes, names the project at the root of a project that mounts a folder, and colours and annotates its warnings as the other commands do.
- The taken-port error no longer suggests `servePort` when `--port` was given. Compiled-path errors write `.` and `..` instead of absolute paths.
- `rogen help --json` says that `init` runs processes, and a usage error from a non-interactive `rogen init` no longer prints "init failed." on stdout.
- When `rogen init` can't write a project file, it names the config that failed, such as `lobby.rogen.json` with `--places`, and not always `default.rogen.json`.
- `rogen syncback` writes the config's tree changes in the form `rogen fmt-project` prints, such as `$properties` before `$path` and `100.0` for a float, so `rogen fmt-project` has nothing to change in a config it just edited.
- The Rojo version checks, such as the one for Rojo 7.7.0 on Windows, now also run on a project file with comments or trailing commas, which they used to skip.
- The update notice now knows a release whose tag has a hyphen in its prerelease part, such as `v2.1.0-rc-1`. It used to skip that release.
- `rogen syncback` no longer lists a folder as removed when it writes a file into it again, such as `src/Shop` when you move a feature to another side in Studio. The folder was never removed, and Rojo's own syncback doesn't list such a folder either.
- When `rogen syncback` can't place a plugin script or a script in a language your sync rules read, it now says to make it a ModuleScript or move it where that script type runs, as it says for server and client scripts.
- In GitHub Actions, every diagnostic Rogen prints is also a workflow annotation. `rogen where`'s errors elsewhere, `rogen syncback`'s warnings, `rogen serve`'s failures, `rogen init`'s warnings and a failed write under `--watch` used to have none. `--json` still writes no annotations.
- `rogen check` colours its `warning:` and `error:` labels when colour is on, as the other commands do: in a colour terminal, or with `FORCE_COLOR` or `--color always`. Piped output without forced colour is unchanged.
- A folder such as `Net.client` whose files are routed only by their own `@` or by a marker file further down now gets the rename to `Net@client`. Rogen used to say another route governed it.
- A dot file named for a route, such as `.client`, inside a folder another route governs no longer gets a rename to `@client`, which would have done nothing there.
- A mistyped `@` under a route that already governs it, such as `server/Ui@clent/`, is reported as doing nothing there even when no file below it is routed, as it is when one is.
- `rogen init` now reads the spelling of a route key in a folder name that starts with `^` or sits in parentheses, such as `^Server/`, `(^Server)/` or `(Ui@client)/`, as the write reads them.
- A file whose `@` does nothing under a route that already governs it is now called a file in the message, not a folder, when it isn't routed itself.
- `rogen syncback` no longer moves a `$path` of the config's `tree` when you rename the folder that holds it, which left a project Rojo couldn't build.
- With several source paths, `rogen syncback` keeps a file you removed in Studio when another source path's file would take its place, and says so. It used to remove one file per run.
- `rogen syncback` warns about a new instance that `globIgnorePaths` matches instead of dropping it silently.
- `rogen syncback` no longer adds a `.gitkeep` to a folder whose files it kept.
- The error for a name `rogen syncback` can't write now also points at duplicate names and characters no file can have.
- A `tree` node with only `$properties` or children, such as `"shared": { "$properties": { ... } }`, now gets the Folder class when routed files land in it. Rogen used to write it without one, which Rojo refused to build. A node whose class Rojo knows from its name, such as `Workspace/Terrain`, is left as it is.
- A route whose target passes through `Workspace/Terrain` puts its files in the place's Terrain instead of a Folder named Terrain.
- When a folder holds several init files, Rogen now names the one Rojo reads, in Rojo's own order: a client init before a plugin init, and `init.plugin.lua` before `init.plugin.luau`. `rogen where` also names that file for a folder inside a mounted package.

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

[unreleased]: https://github.com/LDGerrits/rogen/compare/v2.0.0-rc.2...HEAD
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
