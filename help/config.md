# Configs

## Files

A folder's config is `default.rogen.json` (or `default.rogen.jsonc`), parsed as JSONC. It takes a Rojo project file's keys plus Rogen's three: `sourcePaths` (default `["src"]` when `routes` exist), `routes` and `compiledPath`. Rojo's keys (`name`, `tree`, `servePort`, `servePlaceIds`, `emitLegacyScripts`, `globIgnorePaths` and the rest) pass through to the project file Rogen writes beside the config, `default.project.json`. A key that is neither Rojo's nor Rogen's is an error. `X.rogen.json` writes `X.project.json`, so a second output (`dist`, `release`) is a second complete file that repeats `name`, `routes` and `tree`. Every path is relative to its file, and no file reads another.

`write`, `check` and `where` given no argument read every config of the current folder. A command that runs Rojo (`build`, `serve`, `sourcemap` and the rest) reads only the default of the current folder and looks nowhere else, as `rojo` does. A folder argument means its default, a path means that file, and a bare name `X` means `X.rogen.json` here. With no config, a `default.project.json` is read as a config whose output is itself: Rogen runs its commands on a plain Rojo project and writes nothing to it. A command that runs Rojo writes only the project file of the config it names, and `write` the project file of each config it reads, so `default.project.json` is as fresh as its last `rogen write`. Write again after adding a feature folder, and after a clone, before the editor or a compiler needs it.

## Keys

- `tree` is the instance tree Rogen merges its generated nodes into, as in any Rojo project file. It holds what names can't express: the DataModel name, package mounts and `$properties`. The tree wins a clash. A `$path` into a source path is Rojo's: Rogen skips that folder, so mount vendored code there to sync it as it is. With `routes`, the tree's root must be a DataModel; without them any root is valid and the file is written as it is.
- Without `routes`, nothing is routed and no source path is scanned, and `sourcePaths` is an error. Rogen warns when `src` holds files the tree doesn't mount.
- Several `sourcePaths` merge into one tree, and the later one wins a clash. Paths are relative to the folder of the config.
- `globIgnorePaths` lists globs, relative to the folder, that Rojo ignores and Rogen keeps out of routing, such as `**/*.spec.luau`. A mount of `tree` whose folder or file a glob names, or covers with `/**` (`DevPackages/**`), is left out of the project file; a glob that ignores only some of its files leaves the mount.
- `emitLegacyScripts: false` passes through and means what it means in Rojo: every client script is a Script with RunContext Client. Roblox copies `StarterPlayerScripts` and `StarterCharacterScripts` to each player, and such a Script runs both in the original and in the copy, so Rogen warns about a client script a route puts there (`tree.runContextTarget`). Route client scripts to `ReplicatedStorage` instead. A script whose meta sets `RunContext` is left alone.
- `compiledPath` is the compiler's output (`out` for roblox-ts, `dist` for Darklua), where emitted `$path`s point. It repeats the layout of the source paths under their common folder, so `["src/common", "src/game"]` with `out/game` reads `out/game/common` and `out/game/game`. Set the compiler's `rootDir` to that common folder (`src` here), since TypeScript 6 and later no longer work it out. It may not overlap a source path.
- A place has its own complete config: its own `name`, `sourcePaths` in full and `routes`. It is a `lobby.rogen.json` at the root (`["src/common", "src/lobby"]`), and in roblox-ts a `tsconfig.lobby.json` beside it compiles the same folders into `out/lobby`. Shared code is a plain folder, with no config. A place is served by naming it, as `rogen serve lobby`; `servePort`, `servePlaceIds`, `blockedPlaceIds`, `placeId` and `gameId` are ordinary keys in every file, and Rogen writes no port. A second place served at once takes `--port`. A bare command at a root that holds only places is an error that names them and asks you to name one.
- `syncRules` is Rojo's list of rules that turn a file name into an instance, tried before Rojo's own. Rogen reads files by it and writes it to each project file, moved with the files it takes. With a `compiledPath`, a script rule on an extension other than `.lua` and `.luau` names a compiled language: the project file points at the `.luau` file the compiler writes, and Rojo reads the class from that name. Only the rule's `pattern` counts for those files, since its `use` and `suffix` say nothing about the `.luau` file. The pattern should name the extension, as `*.lang` does: a broader one such as `src/**/*` also takes the `.luau` file, so Rojo reads that file by the rule and not by its name. A tool that copies such files unchanged into the `compiledPath` is not supported.
- A config with Rogen 1 keys (`source`, `aliases` or a mode) is a `legacy.config` error, which says to run `rogen init` to migrate it.

## Names

The project file carries `name` only when the config sets one; Rojo names the project after its folder otherwise. A file other than `default` must set `name`, since Rojo can't read its project file without one.

## Ownership

- `rogen write` overwrites the project file of each config it writes, and so does every command that writes one: put changes in the `.rogen.json`. `init` lists `*.project.json` in the `.gitignore`, with a `!` line for each project file that no config writes, or asks you to add it where it leaves the file alone, as with `--skip-git`; `!name.project.json` keeps one.
- The `compiledPath` is compiler output: edit the sources in the source paths.

The docs page: https://rogen-roblox.vercel.app/docs/v2/config
