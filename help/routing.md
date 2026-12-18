# Routing

Rogen reads the folder and file names under each config's `sourcePaths` and writes the Rojo project file. Folders decide where code runs, so the disk path is not the instance path.

## Routes

`routes` maps a route key to a target, `Service` or `Service/Folder/...`. Only declared keys route, and nothing is built in.

Route with folders. Give each feature a folder for each place its code runs, named after the config's route keys, and put every file inside one of them:

  src/Inventory/server/InventoryService.luau   -> ServerScriptService/Inventory/InventoryService
  src/Inventory/client/InventoryController.luau -> StarterPlayer/StarterPlayerScripts/Inventory/InventoryController
  src/Inventory/shared/InventoryTypes.luau     -> ReplicatedStorage/Shared/Inventory/InventoryTypes

A key routes a file in four ways, and a key with a wildcard routes by [pattern](#patterns):

- Routing folder: `server/` (the key's name) sends everything inside to the key's target and leaves no folder.
- Suffix: `Combat@server.luau` routes one file, and `@server` comes off the name. `Matchmaking@server/` routes a folder and keeps its name; a bare `@server/` routes and leaves no folder. `@` never changes the script class, so `Combat@server.luau` is a ModuleScript in ServerScriptService.
- Marker file: an empty `@server` routes its directory and everything below, and the directory keeps its name. A dot-file like `.server` routes nothing and is an error.
- Rojo's `.server` and `.client` at the end of a script name set its class (Script, LocalScript), and also route when a key of that name is declared. A sync rule does the same when its `suffix` spells the class its `use` gives, such as `.server.lang` with `serverScript`; with a `compiledPath`, so does any script rule that reads the extension. No other key routes through a dot, and nothing but a script does: `config.server.json` would be named `config.server`, so it is an error, as `main.Server.luau` is; write `config@server.json` and `Main.server.luau`. Another key after a dot is a name of its own, so `Types.shared.luau` is a module named `Types.shared`.

A name that only contains a key, such as `combat-server` or `CombatServer`, doesn't route by it. Such a file goes to a pattern route its name matches, then to `*`, or is unrouted in a config without `*`; `rogen where` says `route * (fallback)`.

## Patterns

A key with a wildcard, such as `*.tsx`, `*Controller` or `*[Ss]ervice`, is a pattern on a file's name or the name of the instance it makes. It uses Rojo's glob syntax for one name: `*`, `?`, `[Ss]` and `{a,b}`, but no `**` or `/`. It routes only a file that no folder, `@` suffix, marker or `.server`/`.client` routes, and it keeps the name: `ShopController.luau` stays `ShopController`. It never matches a folder or an init script, which is its folder, so `InputController/init.luau` routes with the rest of its folder; name the folder `InputController@client/` to route it. A key without a `*`, such as `[Ss]erver`, is still a pattern, so it never routes a `server/` folder, and Rogen warns about one. The pattern with more characters that aren't `*` wins (`*.story.tsx` over `*.tsx`; `?` and a `[Ss]` set count one, each `{a,b}` word on its own); a tie between different targets is an error. Patterns match letter case exactly and never a path.

## Letter case

Matching is exact: key `server` matches `server/`, not `Server/` or `SERVER/`. A folder spelled in another case is an error, unless a route above it or a marker in it already routes its files, since its name then places nothing. Only Rojo's lower-case `.server` and `.client` route a key of that name in any case. An `@` that nearly spells a route (`Save@sever.luau`, `save@Server.luau` under `server`, or a marker `@Server`) is an error naming the closest key, since an `@` only means a route; other `@` names, such as packages, stay silent. A server-named folder in any case under a route that reaches clients warns that its code ships to them.

## The outermost route wins

The outermost route is the first one found walking down from the source path, and it wins. Every route after it is ignored whole: a nested `server/` folder is an ordinary folder that keeps its name. A nested `@key` naming another route is an error (`server/Util@client.luau`), and one restating the outermost route is fine. So `shared/server/Datastore.luau` stays in ReplicatedStorage; never put server code under `shared/`. Rogen warns when that ships server modules to clients (a `shared/server/@shared` marker says the folder is meant to), and when a Script or LocalScript lands where it never runs.

A file no route matches goes to the `*` route, which `init` writes. In a config without `*`, such a file is left out, with a warning that names the routing folders of its feature to move it into.

## Instance paths

A file's instance path is its route's target, then its folders without the routing folder, then its name as Rojo reads it (`Save.server.luau` is `Save`). A name that starts with `^` (`^Animate.client.luau`, or a folder `^hud/`) lands directly at the target instead, dropping every folder in between; quote it in a shell. `^init.luau` is an error, since an init script is its folder: put the `^` on the folder instead (`^hud/init.luau`).

## Requires and imports

- `shared/` code runs on the server and on clients, so it can't require anything in `server/`: the client can't see ServerScriptService.
- Luau: require by instance path (`ReplicatedStorage.Shared.Inventory.InventoryTypes`). `rogen where <file>` prints the exact expression under the file's line, with names that aren't identifiers written as indexes, and `--json` has it in `require`. For scripts, and under the Starter containers, whose contents are cloned at runtime, it says why there is none; for roblox-ts sources it prints nothing. String requires resolve against the instance tree, so `./` only reaches files routed into the same folder.
- roblox-ts: import by relative file path; `rbxtsc` resolves it through the project file, so run `rogen write` before compiling.
- If the repo states import boundaries, keep them. A crossed boundary means the code is in the wrong place: move it, don't add an exception.

`rogen where <path>` prints where a file lands and why, before or after it exists. After the route it names how the key matched, in parentheses: `folder` for a routing folder (`server/`, or `Mid@server/`), `marker` for an `@server` file, `suffix` for a key at the end of a file's name (`Combat@server.luau` and `Main.server.luau` both), `pattern` for a wildcard key and `fallback` for `*`. Given an instance as Studio prints it (`ServerScriptService.Inventory.Save:12`), it prints the file behind it.

The docs page: https://rogen-roblox.vercel.app/docs/v2/routing
