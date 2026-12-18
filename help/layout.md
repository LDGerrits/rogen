# Layout

## Folders and init scripts

- A `(Name)/` folder groups files on disk and is left out of the tree. `(server)/` is still a routing folder.
- A directory with an `init` script (`init.luau`, `init.server.luau`, roblox-ts's `index.ts`) is one instance: the script is the folder, and the other files in it are its children, each routed like any other file. An `init.csv` makes the folder a LocalizationTable the same way.
- A script beside a folder of its name (`Dup.luau` and `Dup/`) is one script, and the files in the folder are its children, as an init script and its folder are. Rojo itself would build them as two siblings of the same name.
- An init script's route (`init@server.luau`, or `init.server.luau` with a `server` key) routes only the script: it is the folder's instance on that side, and the folder's other files route by their own paths. `init@server.luau` beside `init@client.luau` gives each side its own. Rojo reads one init file per folder by its name (`init.luau`, then `init.server.luau`, then `init.client.luau`), so two of those only work spelled with `@`, as `init@client.client.luau`. To route a whole folder with its init script, name the folder for the route (`Store@server/`) or add a marker file.
- A folder split across routes becomes an instance in each. A plain init ModuleScript is the folder only where its own route puts it, which is `*` unless something routes it. On the other sides the folder is a plain Folder holding the files routed there, so the init script reaches them by their full path, not through `script`. Give a side its own init script with `@`, as `init@server.luau`.
- An init script in an invisible folder (`src/Shop/(input)/init.luau`) or in a routing folder inside a feature (`src/Shop/server/init.luau`) becomes the folder above it: `Shop`, and `ServerScriptService/Shop`. One straight in a source path, or in a routing folder straight in one, has no folder to become and is an error.

## Meta files

- A file's `.meta.json` is named after the name Rojo gives it, which drops `.server`, `.client` and `.plugin` and keeps `@` and `^`: `Save.server.luau` takes `Save.meta.json`, `TradeService@server.luau` takes `TradeService@server.meta.json`, and `^Animate.client.luau` takes `^Animate.meta.json`. A meta no file claims warns.
- A feature folder's `init.meta.json` (`{ "className": "Actor" }`) applies to every node the folder becomes. `className` in a folder with an init script is an error, since the script decides the class. The rest of its meta is the script's: the folder's other sides get only its `attributes` and `ignoreUnknownInstances`, not its `properties` or `id`. In a governing routing folder or an invisible folder it applies to nothing, and Rogen warns. A `Name@key` folder and a routing folder an outer route outranks are ordinary folders.

## Projects, data and links

- A folder holding a `default.project.json` is that project, as in Rojo: one instance named by the project's `name`, with only what its `tree` mounts. Rogen doesn't route the other files in it (`rogen where`: `in a nested project`). Another `X.project.json` is one instance named by its `name`. A `default.project.json` directly in a source path is placed on its own and warns.
- Data files and models route like scripts, with the route before the extension (`prices@shared.json`): `.json`, `.jsonc`, `.toml` and `.yaml` are ModuleScripts, `.txt` a StringValue, `.csv` a LocalizationTable, `.rbxm`, `.rbxmx` and `.model.json` their model. A folder with nothing that becomes an instance (empty, or only a `.gitkeep` or `README.md`) is an empty Folder, as in Rojo.
- `globIgnorePaths` globs are neither routed nor warned about; an ignored folder isn't read, and `rogen where` names the glob that matches. A `.rogen.json` in a source path is never synced.
- A symlink or junction inside a source path is read as the directory it points at, and keeps its own path in the output. A link that points at nothing, or back at a directory that holds it, is skipped with a warning.

The docs page: https://rogen-roblox.vercel.app/docs/v2/routing/files
