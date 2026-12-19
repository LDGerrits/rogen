<p align="center">
	<a href="https://rogen-roblox.vercel.app">
		<picture>
			<source media="(prefers-color-scheme: dark)" srcset="docs/public/icon.png" />
			<img src="docs/public/icon-dark.png" alt="Rogen logo" width="160" />
		</picture>
	</a>
</p>
<h1 align="center">Rogen</h1>
<p align="center">
	<strong>Organize your game by feature.</strong>
</p>
<p align="center">
	A Rojo superset that keeps each feature's client and server code side by side. Rogen generates the Rojo project file from your file system, and sends each file to the right place in Studio.
</p>
<p align="center">
	<a href="https://www.npmjs.com/package/@ldgerrits/rogen"><img alt="Release candidate" src="https://img.shields.io/npm/v/@ldgerrits/rogen/next?style=flat-square&label=rc" /></a>
	<a href="https://rogen-roblox.vercel.app/docs/v2"><img alt="Documentation" src="https://img.shields.io/badge/docs-website-blueviolet?style=flat-square" /></a>
	<a href="https://github.com/LDGerrits/rogen/actions/workflows/test.yml"><img alt="Test coverage" src="https://img.shields.io/endpoint?style=flat-square&url=https%3A%2F%2Fraw.githubusercontent.com%2FLDGerrits%2Frogen%2Fbadges%2Fcoverage.json" /></a>
	<a href="https://discord.gg/Qm3JNyEc32"><img alt="Discord" src="https://img.shields.io/badge/discord-chat-5865F2?style=flat-square&logo=discord&logoColor=white" /></a>
	<a href="https://github.com/LDGerrits/rogen/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/LDGerrits/rogen?style=flat-square&logo=github" /></a>
	<a href="https://luau.org"><img alt="Luau" src="https://img.shields.io/badge/Luau-00A2FF?style=flat-square&logo=luau&logoColor=white" /></a>
	<a href="https://roblox-ts.com"><img alt="roblox-ts" src="https://img.shields.io/badge/roblox--ts-3178C6?style=flat-square&logo=typescript&logoColor=white" /></a>
</p>

<p align="center">
	<picture>
		<source media="(prefers-color-scheme: dark)" srcset="docs/public/readme/routing-dark.png" />
		<img src="docs/public/readme/routing-light.png" alt="VS Code with an Inventory feature and rogen serve in its terminal, beside the Roblox Studio Explorer with each file where Rogen sent it" width="840" />
	</picture>
</p>

## Why Rogen?

- **Organize by feature** — Everything a feature needs sits in one folder, from server to client, so you read, change and review it in one place.
- **Better multi-place workflow** — One shared folder for every place, and any place can override a file of it.
- **Still Rojo** — The same commands and flags, the same Studio plugin and the same CI. Rogen writes a Rojo project file, so the tools that read it keep working.

## How it works

`default.rogen.json` is a Rojo project file with `routes`. It names a place in Studio for each route, and code that no route names goes to `*`. Its `tree` holds what folder names can't say, such as your packages:

<!-- prettier-ignore -->
```json
{
  "name": "my-game",
  "routes": {
    "server": "ServerScriptService",
    "client": "StarterPlayer/StarterPlayerScripts",
    "shared": "ReplicatedStorage/Shared",
    "*": "ReplicatedStorage/Shared"
  },
  "tree": {
    "$className": "DataModel",
    "ReplicatedStorage": {
      "Packages": { "$path": "Packages" }
    }
  }
}
```

Keep a feature's code in one folder. Split it into `client/`, `server/` and `shared/`, or [route single files by name](https://rogen-roblox.vercel.app/docs/v2/routing), as `@server` does. `rogen serve` writes `default.project.json` and starts Rojo, with the same flags as `rojo serve`. Press Connect in the Rojo plugin, and every script lands in its service, in a folder named after its feature.

## Made for coding agents

- **One feature, one folder** — An agent finds everything a feature needs in one folder, so it spends its context on your task, not on searching.
- **Several agents at once** — Give each agent its own feature. They never edit the same project file, and a [lint rule](https://rogen-roblox.vercel.app/docs/v2/linting) stops one from reaching into another's feature.
- **Rules in AGENTS.md** — `rogen init` adds a few rules to `AGENTS.md`, so an agent knows how to check its own changes.

See [Working with agents](https://rogen-roblox.vercel.app/docs/v2/agents) to set them up.

## Installation

```bash
rokit init   # only in a folder with no rokit.toml
rokit add ldgerrits/rogen@2.0.0-rc.3
rogen init
```

`rogen init` pins Rojo in `rokit.toml` and tells you to run `rokit install` to fetch it. New to Rojo? Also run `rogen plugin install` to add its Studio plugin. Prefer npm? Run `npm i @ldgerrits/rogen@next` and use `npx rogen`.

## Usage

```bash
rogen serve                # Serve with Rojo and update the project file on changes
rogen build -o game.rbxl   # Update the project file, then build a place with Rojo
rogen check                # Print warnings and errors, and exit 1 on any
```

`sourcemap`, `upload`, `syncback` and `plugin` take Rojo's flags too. See the [command reference](https://rogen-roblox.vercel.app/docs/v2/commands) for every command.

## FAQ

#### Can I use Argon or another sync tool?

Yes. `rogen write --watch` keeps `default.project.json` up to date as you work, so any tool that reads Rojo project files can serve it. [Other Tools](https://rogen-roblox.vercel.app/docs/v2/other-tools) covers Argon and the other tools around Rojo.

#### Do I have to move my files?

No. In a Rojo project, `rogen init` turns `default.project.json` into `default.rogen.json` and moves no files. Every script lands where Rojo put it, and you can move code into feature folders one feature at a time. See [Coming from Rojo](https://rogen-roblox.vercel.app/docs/v2/coming-from-rojo).

#### Does it work with roblox-ts?

Yes. `rogen init --language roblox-ts` sets it up. Rogen routes by the files in `src`, and Rojo syncs the compiled files in `out`.

## Contributing

Read the [contributing guide](CONTRIBUTING.md) before you open a pull request. You can also star the repo or [sponsor its development](https://github.com/sponsors/LDGerrits).

## License

Rogen is [MIT licensed](LICENSE.md).
