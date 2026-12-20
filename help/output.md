# Output

## What Rogen prints

Diagnostics print as `file:line:col - severity: message (code)` on stderr, without `file - ` for one about the folder you ran in, and `rogen help <code>` explains each code; `check` prints them on stdout, since they are its result, and in a terminal closes with `No problems found.` or a count such as `Found 1 error and 2 warnings.`; `where` prints them under each file's line. An error stops the config from being written, while a warning doesn't, though it still names something to fix. A write that an error about a name stops still reports every warning, and `where` still places each file as routing reads it.

Plain lines, in pipes, CI and under an agent, put results on stdout, and warnings, errors, diagnostics and `--verbose` debug lines on stderr. `--color`, `NO_COLOR` and `FORCE_COLOR` decide only whether the output is colored, never its layout or its streams.

Rojo's commands print one line for each thing done instead of Rojo's progress lines: `Wrote default.project.json.` when the project file changed, then what Rojo did, such as `Built game.rbxl.` or `Wrote sourcemap.json.`. A line Rogen doesn't know shows as `Rojo: <line>` on the stream Rojo used, and `--verbose` shows the rest, Rojo's progress lines included. As in Rojo, `syncback` and a `sourcemap` printed without `-o` put these lines on stderr, and `fmt-project` prints nothing when it succeeds. `serve` prints `Serving Game at localhost:34872 · http://localhost:34872/` on stdout once Studio can connect, with the address as Rojo's banner shows it; a write that leaves the project file as it was shows only under `--verbose`.

Before it runs Rojo, Rogen asks it for its version, which a toolchain manager can hold up while it installs Rojo. Meanwhile a terminal shows `Waiting for Rojo…` with the toolchain manager's last line, and plain lines print it on stderr after three seconds, then the toolchain manager's lines. After a minute, Rogen gives up with `rojo.unusable`.

Under GitHub Actions, each diagnostic is also written to stderr as a workflow command, such as `::error file=src/Save.Server.luau,title=route.dotRoute::write "Save@server.luau", or "Save.server.luau" for a Script`, with one per file for a warning about several. A diagnostic's details, such as what Rojo printed, follow its message in the same annotation. `--json` writes none, and `--quiet` writes only the errors.

When a newer stable release is out, a person in a terminal gets one line on stderr after the command that names the update for how Rogen was installed: the pin in `rokit.toml`, `aftman.toml` or `foreman.toml` and the install command to run after it, an `npm i` command (`npm i -g` for a global install), or the release. `build --watch` and `serve` print it before their first build, and a prerelease also hears about later prereleases. The line names each version once, and the first run after an update says once `Rogen updated to <version> (from <version>). What's new: <link>`, with a note when the new major version has breaking changes. Neither shows under CI or an agent, in a pipe, with `--json` or `--quiet`, or for `--version` and `help`.

Rogen reads GitHub's list of releases in the background once a day and keeps it in the user's cache folder (`$XDG_CACHE_HOME`, `~/Library/Caches` or `%LOCALAPPDATA%`). The line comes from the last check, and a command that ends before the check does waits two seconds at most for it. `ROGEN_NO_UPDATE_CHECK=1` or `NO_UPDATE_NOTIFIER=1` turns off both the check and the line.

## Exit codes

- `0`: done, warnings included.
- `1`: the project has errors, such as an invalid config, a failed build or write, or a cancelled `init`. `check` also exits 1 on any diagnostic about what it checks.
- `2`: the command line is wrong: no command, an unknown command, option or name, options that can't go together, or a command that needs a terminal run without one. `rogen` alone prints the help on stderr and exits 2, as `rojo` does.
- `130` on Ctrl+C, `143` on SIGTERM and `129` on SIGHUP, after the command stops the Rojo it runs.

`--json` keeps the same codes. `rogen help <command>` lists a command's own cases, such as when `serve` exits 0 because its server stopped on its own.

## JSON

With `--json`, every command but `serve` prints one JSON document on one line of stdout, whatever the exit code, and nothing else: no line on stderr, not even `--verbose`'s debug lines, so run without `--json` to see those. `serve --json`, `write --watch --json`, `build --watch --json` and `sourcemap --watch --json` print one JSON object per line instead, what the server says included. Read these rather than parsing text.

`rogen help --json` lists the commands with their arguments, options and effects (`writesFiles`, `runsProcesses`, `opensBrowser`, `longRunning`), and the exit codes and error kinds. `rogen help <command> --json`, or `rogen <command> --help --json`, adds the description, the examples and `output`, the shape of the command's document, in a compact notation: `{a:string,b?:int}` is an object with an optional key, `[T]` an array, `A|B` either, `{*:T}` an object of any keys, and a capitalised name a shape written out under `shapes`. `rogen help <code> --json` prints `{ "code", "text", "url" }`, and `rogen help codes --json` lists every code with its `severity` and meaning, and `severities`, which holds both for a code that is an error in one case and a warning in another.

### Every command

- An entry about a config has `config`, the path of its `.rogen.json` relative to the folder you ran in, and no other name for it; a `skipped` path names its config the same way. Identity comes first and `diagnostics` last.
- The commands that write (`write`, `build`, `fmt-project`, `init`, `sourcemap`, `syncback` and `upload`) start their document with `changed`, true when the run wrote anything. Each file has an `outcome`: `wrote`, `unchanged`, `notWritten` (errors stopped the write, or it failed with `output.writeFailed`) or `wouldWrite` (a dry run).
- A command that fails before it has anything else to show, an `init` that hasn't begun included, prints `{ "diagnostics": [...] }` or `{ "error": { "kind", "message", "hint"? } }`, never both. `kind` is `usage` (exit 2), or `project`, `tool`, `io`, `cancelled` or `internal` (exit 1), and `hint` names the one next step when there is one.

### Diagnostics

Each diagnostic has `file`, `line` and `column` (when it has a position), `severity`, `code`, `message` and `url`, a link to the code's docs, which `rogen help <code>` prints offline. Match on `code`, which is stable. `file` is absolute, while a path a message names is relative to the folder you ran in, as the text writes it.

`fixes` says how to fix it, and Rogen never applies them:

- `[{ "rename": { "from", "to" } }]` when the fix is one rename, with one for every name it covers. After a rename, update the requires and imports that name the file.
- `[{ "replace": { "file", "line", "column", "from", "to" } }]` for an unknown config key or route target with a close match: the JSON text at that position and its replacement.
- `[{ "run": { "command", "cwd" } }]` when the fix is a command, as for a `serve` error or `check`'s `output.differs`.

A `rojo.commandFailed` diagnostic has `details`, the lines Rojo printed. A warning about several files has `related`, `[{ "file", "message" }]`, with every file, while the text stops at ten.

A diagnostic is about a file when its `file` is that file, its `related` names it, or its `file` is the meta file Rojo reads for it. For a path you name, `check` and `where` also count one about a folder the path lies in, or about the marker file that routes that folder, unless the diagnostic lists its files in `related`.

### Each command

- `write` and `build`: `configs`, one entry for each config, with `projectFile`, the project file it writes. A config that doesn't load is an entry too, with `projectFile` null and its errors in `diagnostics`. A config left unwritten because others failed or didn't load has `blockedBy`, their `config`.
  - `build` adds `rojo`, Rojo's build, where `outcome` is `built`, `failed` or `notRun`, `projectFile` is the project file Rojo ran on, and each line Rojo printed is in `messages` as `{ severity, message, details? }`. A path you gave to Rojo is absolute, and the `plugin` name of `build -p` is as you gave it.
  - `write` adds `agentRules`, the absolute paths of the agent files it brought up to this version (a Rogen block or the hook script), when there are any. It also gives `plainProjects`, the project files no config writes, which `write` leaves as they are, relative to the folder you ran in.
- `sourcemap`: `configs` as in `build`, and `rojo` as in `build` with `command` `sourcemap`, where `outcome` is `built` when the file was written. It needs `-o`, since a plain run prints the sourcemap itself.
- `upload`: `configs` as in `build`, and `rojo` as in `build` with `command` `upload`, where `outcome` is `uploaded` when Rojo exited without an error. The flags you gave are not in it.
- `syncback`: `configs` as in `build`, and `syncback`, with `config` (the config Rojo ran on), `input` (the absolute path of the place) and `outcome`: `wrote`, `wouldWrite` (a dry run), `unchanged` (the place changes no file), `failed` or `notRun`. `changes` lists the files and folders written and removed, as `--list` prints them, each with its `kind`, and `unplaced` lists the instances of the place no folder could take, each with its `reason`, leaving out, as Rojo does, a new instance in a service that no route reaches and the `tree` has no node for. A change to compiled code that it left out is a `syncback.compiledPath` warning in `diagnostics`.
- `where`: one entry per config and path.
  - The top-level `diagnostics` hold the errors of a config that didn't load, why a listing is empty and the warnings about the config's mounts; `notes` holds what the text prints about a config that lists no file, such as one with no routes. `stoppedBy` lists the errors about other files that stop the write, as in `check`: each answer is still routing's, but the project stays unbuilt until they are fixed.
  - `exists` says whether the path is there now or only placed as it would be once created. An entry's `diagnostics` are what a write would raise about that path.
  - `require` is the expression that reaches a placed module: a Luau module, or a `.json`, `.jsonc`, `.toml`, `.yaml` or `.yml` file that Rojo makes a ModuleScript. There is none for scripts, roblox-ts sources, or a file an error stops. A module under a Starter container has `requireNote` instead, which says where its clone is at runtime.
  - A placed file has `route`, the key that placed it, and `routeMatch`, how the key matched: `folder` for a routing folder (`server/`, or `Shop@server/` with its name kept), `marker` for an `@server` marker file, `suffix` for a key at the end of a file's name (`Combat@server.luau`, or `Main.server.luau`), `pattern` for a wildcard key and `fallback` for `*`. `hoisted` is true for a name that starts with `^`.
  - `status` `compiled` marks a file the tools write into the compiled path, with `from`, its source file, and the `instancePath` Rojo makes of it. `status` `blocked` marks a file an error about another file keeps out, with `by`, that file as `replaced` names its own, and the error's `code`.
  - An entry found from an instance path has `instance`, that path, and `line`, the line Studio named, if any. A source file found that way through a config with a `compiledPath` has `synced`, the compiled file Rojo reads, whose line numbers are the ones Studio prints.
- `check`: the diagnostics about the given paths, or about the whole project with none, each once. With paths, `stoppedBy` lists the errors that stop the write but are about none of the paths, since the check goes only as far as the write gets. Any of either exits 1.
- `serve`: one line per event, keyed by what it reports. A failed run ends with a failure document.
  - `agentRules` first, as in `write`, when it brought agent files up to this version.
  - `write` for each config on each write, shaped as a `build` `configs` entry.
  - `notice`, with `kind` and `config`, when a config is added, removed, broken or recovered. A `broken` one has `keptLastValid` when its last valid version is still written.
  - `serving` once Studio can connect: after the first write that succeeds, so a failed first write delays it while `serve` keeps watching. `reportsConnections` says whether `connected` and `disconnected` lines follow when a Studio plugin connects or leaves (Rojo 7.7 and later). It has `alreadyRunning` when another `rogen serve` already serves the project, on any port when no `--port` is given, or started its server first; this one then stops and exits 0. When both start at once, a `serving` line without `alreadyRunning` can come first.
  - `output` for each warning, error or unknown line the server prints; the rest of its output is dropped.
  - `restarted` when a server crashed while it served and Rogen started it again on the same address, with the crashed one's `code`. Press Connect in Studio's Rojo plugin.
  - `orphan` when a killed `rogen serve` left its server on the port and this one ended it to start its own, with the server's `pid`, the dead serve's `owner`, and `ended`, false with an `error` when it couldn't.
  - `refused` when a config added or edited while serving can't be served because its port is taken. The server it already has, if any, goes on.
  - `stopped` when a server stops, with a `reason`: `exited` (on its own, with `code` and `signal`), `crashed` (again right after a restart, so Rogen gives up and exits 1), `removed` or `moved` (its config was deleted, or moved to another address), `restarted` (its config dropped an ignored path, which Rojo forgets only on a restart; a `serving` line follows, and you press Connect in Studio again), or `shutdown` (serve was asked to stop, the last line of a clean run).
- `write --watch`: `write`, `notice` and `agentRules` lines as in `serve`.
- `fmt-project`: one entry per file; exit 1 when any failed.
- `plugin`: `action`, `outcome` (`done` or `failed`), Rojo's `messages` as in `build`, and a failure as `diagnostics` (`rojo.commandFailed`, or `rojo.unusable` when Rojo can't start) or `error`.
- `doc`: the address and the topics, or the text of one topic.
- `init`: the `files` it wrote (`appended` when it added to a file that was there), the `directories` it created (source paths that didn't exist), `decided` (each choice it made without asking, with the flag that changes it), its notes, its `warnings` (such as code no source path holds) and its `nextSteps`. `projects` holds the entry of each project file it wrote, shaped as in `build`. `init --dry-run --json` prints it without writing and without `projects`, with `dryRun` true, `changed` false and each file's `outcome` `wouldWrite`. An `init` that fails once it has begun prints the same document as far as it got, with `error` (`{ "kind", "message", "hint"? }`) in place of the notes and next steps. Every question has a flag, which `rogen help init` lists.

The docs page: https://rogen-roblox.vercel.app/docs/v2/output
