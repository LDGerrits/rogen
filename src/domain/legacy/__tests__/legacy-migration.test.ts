import { jest } from "@jest/globals";
import { exampleMessage } from "../../../__tests__/diagnostic-examples.js";
import path from "path";
import { MemoryFileSystemService } from "../../../platform/file-system/memory-file-system-service.js";
import { selectionOf } from "../../config/__tests__/mock-config-service.js";
import { MigratedProject } from "../../init/project-migration.js";
import {
	abs,
	configOf as resolvedOf,
	writeServiceOf,
} from "../../write/__tests__/fixtures.js";
import { LegacyMigration } from "../legacy-migration.js";

const ROOT = path.resolve("/repo");

describe("LegacyMigration", () => {
	let fs: MemoryFileSystemService;

	beforeEach(async () => {
		fs = new MemoryFileSystemService();
		await fs.createDirectory(ROOT);
	});

	const write = (file: string, content = "return {}") =>
		fs.writeFile(path.join(ROOT, file), content);

	const writeConfig = (config: object, file = ".rogen.json") =>
		write(file, JSON.stringify(config));

	const migrate = async (): Promise<MigratedProject> => {
		const found = (await new LegacyMigration().find(ROOT, fs)).unwrap();
		if (!found) throw new Error("found no v1 config");
		return found;
	};

	const configOf = async (fileName = "default.rogen.json") =>
		(await migrate()).configs.find((config) => config.fileName === fileName)
			?.config;

	const renamesOf = async () =>
		(await migrate()).moves.filter(
			({ from }) => !from.endsWith(".rogen.json")
		);

	const codesOf = async () =>
		(await migrate()).warnings.map(({ code }) => code);

	const move = (from: string, to: string) =>
		fs.rename(path.join(ROOT, from), path.join(ROOT, to));

	const landingsAfter = async (
		{ configs: [{ config }], moves }: MigratedProject,
		followed: () => Promise<void> = async () => {}
	): Promise<string[]> => {
		for (const { from, to } of moves) await move(from, to);
		await followed();
		const located = await writeServiceOf(fs).locate(
			selectionOf(
				resolvedOf({
					sourcePaths: config.sourcePaths!.map((each) => abs(each)),
					routes: config.routes,
				})
			)
		);
		return located
			.unwrap()
			.configs.flatMap(({ files }) =>
				files.flatMap((file) =>
					"instancePath" in file && file.instancePath
						? [file.instancePath.join("/")]
						: []
				)
			)
			.sort();
	};

	describe("find", () => {
		it("should find nothing in a folder without a v1 config", async () => {
			await write("default.rogen.json", '{ "sourcePaths": ["src"] }');

			expect((await new LegacyMigration().find(ROOT, fs)).unwrap()).toBe(
				undefined
			);
		});

		it("should set every v1 config aside, beside where it was", async () => {
			await writeConfig({ source: "src" });
			await writeConfig({ source: "lobby" }, "lobby.rogen.json");

			const found = await migrate();

			expect(found.from).toEqual([".rogen.json", "lobby.rogen.json"]);
			expect(found.moves.slice(0, 2)).toEqual([
				{ from: ".rogen.json", to: ".rogen.json.v1" },
				{ from: "lobby.rogen.json", to: "lobby.rogen.json.v1" },
			]);
		});

		it("should find nothing when the v1 config can't be read", async () => {
			await writeConfig({ source: "src" });
			jest.spyOn(fs, "readFile").mockRejectedValue(new Error("denied"));

			expect((await new LegacyMigration().find(ROOT, fs)).unwrap()).toBe(
				undefined
			);
		});

		it("should fail when the name it would set the v1 config aside under is taken", async () => {
			await writeConfig({ source: "src" });
			await write(".rogen.json.v1", "{}");

			const found = await new LegacyMigration().find(ROOT, fs);

			expect(found.isErr() && found.error).toMatchObject([
				{
					code: "legacy.setAsideTaken",
					message:
						".rogen.json.v1 is already here, and init never overwrites it. Move or remove .rogen.json.v1, then run 'rogen init' again.",
				},
			]);
		});

		it("should fail when the name it would set the v1 config aside under is a link to nothing", async () => {
			await writeConfig({ source: "src" });
			await fs.createSymbolicLink(
				path.join(ROOT, "gone"),
				path.join(ROOT, ".rogen.json.v1")
			);

			const found = await new LegacyMigration().find(ROOT, fs);

			expect(found.isErr() && found.error).toMatchObject([
				{ code: "legacy.setAsideTaken" },
			]);
		});

		describe("a migration that stopped early", () => {
			const unfinished = async () => {
				const found = await new LegacyMigration().find(ROOT, fs);
				return found.isErr() ? found.error : found.unwrap();
			};

			it("should refuse a set-aside v1 config with no v2 config beside it", async () => {
				await write(".rogen.json.v1", "{}");

				expect(await unfinished()).toMatchObject([
					{
						code: "legacy.migrationUnfinished",
						message: exampleMessage("legacy.migrationUnfinished"),
					},
				]);
			});

			it("should refuse it beside a v2 config that is empty, and name what to remove", async () => {
				await write("lobby.rogen.json.v1", "{}");
				await write("lobby.rogen.json", "");
				await write("default.rogen.jsonc", " \n");

				expect(await unfinished()).toMatchObject([
					{
						code: "legacy.migrationUnfinished",
						message:
							"default.rogen.jsonc and lobby.rogen.json are empty, and lobby.rogen.json.v1 is here, which a migration that stopped early leaves. Remove default.rogen.jsonc and lobby.rogen.json, move lobby.rogen.json.v1 back to lobby.rogen.json, and run 'rogen init' again to finish it.",
					},
				]);
			});

			it("should name the one empty config in the singular", async () => {
				await write(".rogen.json.v1", "{}");
				await write("default.rogen.json", "");

				expect(await unfinished()).toMatchObject([
					{
						message: expect.stringContaining(
							"default.rogen.json is empty, and .rogen.json.v1 is here"
						),
					},
				]);
			});

			it("should leave a finished migration alone, with its v2 config beside the copy", async () => {
				await write(".rogen.json.v1", "{}");
				await write("default.rogen.json", '{ "sourcePaths": ["src"] }');

				expect(await unfinished()).toBeUndefined();
			});

			it("should leave a v2 config alone that can't be read", async () => {
				await write(".rogen.json.v1", "{}");
				await write("default.rogen.json", "");
				jest.spyOn(fs, "readFile").mockRejectedValue(
					new Error("denied")
				);

				expect(await unfinished()).toBeUndefined();
			});

			it("should leave a copy alone whose v1 config is back", async () => {
				await write(".rogen.json.v1", "{}");
				await write(".rogen.json", "{}");

				expect(await unfinished()).toBeUndefined();
			});
		});

		it("should fail when the project file the config names can't be read", async () => {
			await writeConfig({ source: "src", project: "base.json" });

			const found = await new LegacyMigration().find(ROOT, fs);

			expect(found.isErr() && found.error).toMatchObject([
				{ code: "legacy.projectUnreadable" },
			]);
		});
	});

	describe("the config", () => {
		it("should take the source paths and the project, but not the project file v1 wrote", async () => {
			await write(
				"default.project.json",
				'{ "name": "old", "tree": { "ReplicatedStorage": { "$path": "src" } } }'
			);
			await writeConfig({
				source: ["src", "lib"],
				project: {
					name: "game",
					servePort: 34873,
					tree: {
						$className: "DataModel",
						ReplicatedStorage: { Packages: { $path: "Packages" } },
					},
				},
			});

			expect(await configOf()).toEqual({
				name: "game",
				servePort: 34873,
				sourcePaths: ["src", "lib"],
				routes: {
					Server: "ServerScriptService/server",
					Client: "StarterPlayer/StarterPlayerScripts/client",
					Shared: "ReplicatedStorage/shared",
					"*": "ReplicatedStorage/shared",
				},
				tree: {
					$className: "DataModel",
					ReplicatedStorage: { Packages: { $path: "Packages" } },
				},
			});
		});

		it("should read the project from the file the config names", async () => {
			await write(
				"base.project.json",
				'{ "name": "base", "tree": { "$className": "DataModel" } }'
			);
			await writeConfig({ source: "src", project: "base.project.json" });

			expect(await configOf()).toMatchObject({ name: "base" });
		});

		it("should make the project v1 made for a config without one", async () => {
			await write("wally.toml", "");
			await fs.createDirectory(path.join(ROOT, "Packages"));
			await writeConfig({ source: "src" });

			expect((await configOf())?.tree).toEqual({
				$className: "DataModel",
				ReplicatedStorage: { Packages: { $path: "Packages" } },
			});
		});

		it("should read the source from src when the config names none", async () => {
			await writeConfig({ aliases: {} });

			expect((await configOf())?.sourcePaths).toEqual(["src"]);
		});

		it("should mount the roblox-ts packages v1 mounted for a config without a project", async () => {
			await write("tsconfig.json", "{}");
			await fs.createDirectory(path.join(ROOT, "node_modules/@rbxts"));
			await writeConfig({ source: "src" });

			expect(await configOf()).toMatchObject({
				globIgnorePaths: ["**/package.json", "**/tsconfig.json"],
				tree: {
					$className: "DataModel",
					ReplicatedStorage: {
						rbxts_include: {
							$path: "include",
							node_modules: {
								$className: "Folder",
								"@rbxts": { $path: "node_modules/@rbxts" },
							},
						},
					},
				},
			});
		});

		it("should mount the pesde packages v1 mounted for a config without a project", async () => {
			await write("pesde.toml", "");
			await fs.createDirectory(path.join(ROOT, "roblox_packages"));
			await writeConfig({ source: "src" });

			expect((await configOf())?.tree).toEqual({
				$className: "DataModel",
				ReplicatedStorage: { Packages: { $path: "roblox_packages" } },
			});
		});

		it("should name the project roblox-game when its folder has no name", async () => {
			await fs.writeFile(
				path.resolve("/.rogen.json"),
				JSON.stringify({ source: "src" })
			);

			const found = (
				await new LegacyMigration().find(path.resolve("/"), fs)
			).unwrap();

			expect(found?.configs[0].config.name).toBe("roblox-game");
		});

		it("should note the routes that keep files where v1 put them", async () => {
			await writeConfig({ source: "src" });

			expect((await migrate()).notes).toContain(
				"The routes send each file where v1 did, such as Server files to ServerScriptService/server, so requires keep working."
			);
		});

		it("should note that 'rogen write' writes the project files v1 wrote", async () => {
			await write(".darklua.json", "{}");
			await write("default.project.json", "{}");
			await write("build.project.json", "{}");
			await writeConfig({ source: "src" });

			expect((await migrate()).notes).toContain(
				"v1 wrote default.project.json and build.project.json, which init doesn't lift: 'rogen write' writes them now."
			);
		});

		it("should name only the project files a config writes as written now", async () => {
			await write("default.project.json", "{}");
			await write("prod.project.json", "{}");
			await writeConfig({
				source: "src",
				tags: { dev: true },
				prod: {
					output: "prod.project.json",
					build: "src",
					tags: { dev: false },
				},
			});

			const { notes } = await migrate();

			expect(notes).toContain(
				"v1 wrote default.project.json, which init doesn't lift: 'rogen write' writes it now."
			);
			expect(notes.join("\n")).not.toContain("prod.project.json");
		});

		it("should keep the globs v1 wrote into its project file", async () => {
			await writeConfig({
				source: "src",
				globIgnorePaths: ["**/*.spec.luau"],
				luau: { globIgnorePaths: ["**/_drafts/**"] },
				project: { name: "x", globIgnorePaths: ["**/*.md"], tree: {} },
			});

			expect((await configOf())?.globIgnorePaths).toEqual([
				"**/*.md",
				"**/*.spec.luau",
				"**/_drafts/**",
			]);
		});
	});

	describe("routes", () => {
		it("should capitalise the wrapper folders with PascalCase", async () => {
			await writeConfig({ source: "src", casing: "PascalCase" });

			expect((await configOf())?.routes).toMatchObject({
				Server: "ServerScriptService/Server",
				"*": "ReplicatedStorage/Shared",
			});
		});

		it("should leave the wrapper folders out with unwrap", async () => {
			await writeConfig({ source: "src", unwrap: true });

			expect((await configOf())?.routes).toMatchObject({
				Server: "ServerScriptService",
				Client: "StarterPlayer/StarterPlayerScripts",
				"*": "ReplicatedStorage",
			});
		});

		it("should send client scripts to ReplicatedStorage without legacy scripts, as v1 did", async () => {
			await writeConfig({
				source: "src",
				project: { name: "x", emitLegacyScripts: false, tree: {} },
			});

			expect((await configOf())?.routes?.Client).toBe(
				"ReplicatedStorage/client"
			);
		});

		it("should route each alias, over a built-in word of the same name", async () => {
			await writeConfig({
				source: "src",
				aliases: {
					Controller: "StarterPlayerScripts",
					client: "ReplicatedFirst",
				},
			});

			expect((await configOf())?.routes).toEqual({
				Server: "ServerScriptService/server",
				client: "ReplicatedFirst/client",
				Shared: "ReplicatedStorage/shared",
				Controller: "StarterPlayer/StarterPlayerScripts/client",
				"*": "ReplicatedStorage/shared",
			});
		});

		it("should route a service only when the source folders use its name", async () => {
			await write("src/Boot/ReplicatedFirst/Loader.client.luau");
			await write("src/Net/Cache_ServerStorage.luau");
			await write("src/Ui/.StarterGui");
			await writeConfig({ source: "src" });

			expect((await configOf())?.routes).toEqual({
				Server: "ServerScriptService/server",
				Client: "StarterPlayer/StarterPlayerScripts/client",
				Shared: "ReplicatedStorage/shared",
				ReplicatedFirst: "ReplicatedFirst/client",
				ServerStorage: "ServerStorage/server",
				StarterGui: "StarterGui/client",
				"*": "ReplicatedStorage/shared",
			});
		});

		it("should warn about an alias that sends files to no service", async () => {
			await writeConfig({
				source: "src",
				aliases: { Hello: "src/Hello.luau" },
			});
			await write("src/Greeting_Hello.luau");

			expect((await configOf())?.routes).not.toHaveProperty("Hello");
			expect(await codesOf()).toEqual(["legacy.aliasKey"]);
			expect(await renamesOf()).toEqual([]);
		});

		it("should warn about an alias that can't be a route key", async () => {
			await writeConfig({
				source: "src",
				aliases: { "ui-kit": "StarterGui" },
			});

			expect((await configOf())?.routes).not.toHaveProperty("ui-kit");
			expect(await codesOf()).toEqual(["legacy.aliasKey"]);
		});
	});

	describe("modes", () => {
		it("should write a config for each mode that ran, named after its output", async () => {
			await write(".darklua.json", "{}");
			await writeConfig({ source: "src" });

			expect(
				(await migrate()).configs.map(({ fileName, config }) => [
					fileName,
					config.compiledPath,
				])
			).toEqual([
				["default.rogen.json", undefined],
				["build.rogen.json", "dist"],
			]);
		});

		it("should sync a roblox-ts project from where it compiles to", async () => {
			await write("tsconfig.json", "{}");
			await writeConfig({ source: "src" });

			expect(await configOf()).toMatchObject({
				sourcePaths: ["src"],
				compiledPath: "out",
			});
		});

		it("should write a custom mode's config, relative to where its output was", async () => {
			await writeConfig({
				source: ["src/core"],
				release: {
					output: "places/release.project.json",
					build: "dist",
				},
			});

			expect(await configOf("places/release.rogen.json")).toMatchObject({
				sourcePaths: ["../src/core"],
				compiledPath: "../dist",
			});
		});

		it("should sync from the folder of a mode's output when it is a source folder", async () => {
			await writeConfig({
				source: "lib",
				release: { output: "lib/release.project.json", build: "lib" },
			});

			expect(await configOf("lib/release.rogen.json")).toMatchObject({
				sourcePaths: ["."],
			});
			expect(
				(await configOf("lib/release.rogen.json"))?.compiledPath
			).toBeUndefined();
		});

		it("should write one config when two modes wrote one project file", async () => {
			await writeConfig({
				source: "src",
				other: { output: "default.project.json", build: "src" },
			});

			const found = await migrate();

			expect(found.configs).toHaveLength(1);
			expect(found.warnings.map(({ code }) => code)).toEqual([
				"legacy.outputClash",
			]);
		});
	});

	describe("modes that differ only in their tags", () => {
		it("should write one config for the modes that come out the same, and warn", async () => {
			await writeConfig({
				source: "src",
				"luau-dev": {
					output: "dev.project.json",
					build: "src",
					tags: { dev: true },
				},
				"luau-prod": {
					output: "prod.project.json",
					build: "src",
					tags: { dev: false },
				},
			});

			const found = await migrate();

			expect(found.configs.map(({ fileName }) => fileName)).toEqual([
				"default.rogen.json",
			]);
			expect(found.warnings.map(({ code }) => code)).toEqual([
				"legacy.tags",
				"legacy.outputClash",
				"legacy.outputClash",
			]);
			expect(found.warnings[1].message).toBe(
				"its luau-dev mode wrote dev.project.json, the same as default.rogen.json without v1's tags, so init writes no config for it, and it stays as v1 left it. Copy default.rogen.json to dev.rogen.json to write it again."
			);
		});
	});

	describe("renames", () => {
		beforeEach(() => writeConfig({ source: "src" }));

		it("should give v2's @ to each name v1 routed by a word", async () => {
			for (const name of [
				"Combat_Server.luau",
				"server-Hit.luau",
				"HudClient.luau",
				"clientInput.luau",
				"Types.shared.luau",
				"Config+server.json",
			])
				await write(`src/Combat/${name}`);

			expect(
				(await renamesOf()).map(({ from, to }) => [
					path.posix.basename(from),
					path.posix.basename(to),
				])
			).toEqual(
				expect.arrayContaining([
					["Combat_Server.luau", "Combat@Server.luau"],
					["Config+server.json", "Config@Server.json"],
					["HudClient.luau", "Hud@Client.luau"],
					["Types.shared.luau", "Types@Shared.luau"],
					["clientInput.luau", "Input@Client.luau"],
					["server-Hit.luau", "Hit@Server.luau"],
				])
			);
		});

		it("should spell a key as most folders do when they spell it three ways", async () => {
			await write("src/A/Server/Hit.luau");
			await write("src/B/server/Hit.luau");
			await write("src/C/server/Hit.luau");
			await write("src/D/SERVER/Hit.luau");

			const routes = Object.keys((await configOf())?.routes ?? {});

			expect(routes).toContain("server");
			expect(routes).not.toContain("Server");
			expect(routes).not.toContain("SERVER");
		});

		it("should spell each key as most of the routing folders do, since v2 matches keys exactly", async () => {
			await write("src/Combat/server/Hit.luau");
			await write("src/Ragdoll/server/Service.luau");
			await write("src/Hud/Client/Bar.luau");
			await write("src/Combat/Combat_Server.luau");

			expect(Object.keys((await configOf())?.routes ?? {})).toEqual(
				expect.arrayContaining(["server", "Client", "Shared"])
			);
			expect(
				(await renamesOf()).map(({ to }) => path.posix.basename(to))
			).toEqual(["Combat@server.luau"]);
		});

		it("should leave Rojo's script suffixes, which v2 routes by too", async () => {
			await write("src/Boot/Boot.server.luau");
			await write("src/Boot/Hud.client.lua");

			expect(await renamesOf()).toEqual([]);
		});

		it("should keep the word in the name with verbatim", async () => {
			await writeConfig({ source: "src", verbatim: true });
			await write("src/Combat/Combat_Server.luau");

			expect(await renamesOf()).toEqual([
				{
					from: "src/Combat/Combat_Server.luau",
					to: "src/Combat/Combat_Server@Server.luau",
				},
			]);
		});

		it("should keep the word in the names of a folder with a .verbatim marker", async () => {
			await write("src/Combat/.verbatim", "");
			await write("src/Combat/Combat_Server.luau");

			expect((await renamesOf())[0]?.to).toBe(
				"src/Combat/Combat_Server@Server.luau"
			);
		});

		it("should keep a ^ at the front of the name", async () => {
			await write("src/Admin/^Panel_Client.luau");

			expect((await renamesOf())[0]?.to).toBe(
				"src/Admin/^Panel@Client.luau"
			);
		});

		it("should turn a routing marker into v2's @ marker", async () => {
			await write("src/Anticheat/.server", "");

			expect(await renamesOf()).toEqual([
				{ from: "src/Anticheat/.server", to: "src/Anticheat/@Server" },
			]);
		});

		it("should move the meta file of a renamed script with it", async () => {
			await write("src/Combat/Combat_Server.luau");
			await write("src/Combat/Combat_Server.meta.json", "{}");

			expect(await renamesOf()).toContainEqual({
				from: "src/Combat/Combat_Server.meta.json",
				to: "src/Combat/Combat@Server.meta.json",
			});
		});

		it("should leave the files of an init folder or a .sync folder, which v1 never routed", async () => {
			await write("src/Shaker/init.luau");
			await write("src/Shaker/Spring_Server.luau");
			await write("src/Raw/.sync", "");
			await write("src/Raw/Raw_Server.luau");

			expect(await renamesOf()).toEqual([]);
		});

		it("should warn about a roblox-ts file instead of renaming it", async () => {
			await write("src/Combat/CombatServer.ts", "export {}");

			expect(await renamesOf()).toEqual([]);
			expect((await migrate()).warnings).toMatchObject([
				{
					code: "legacy.typeScriptName",
					resource: path.join(ROOT, "src/Combat/CombatServer.ts"),
				},
			]);
		});

		it("should warn instead of renaming when the new name is taken", async () => {
			await write("src/Combat/Combat_Server.luau");
			await write("src/Combat/Combat@Server.luau");

			expect(await renamesOf()).toEqual([]);
			expect(await codesOf()).toEqual(["legacy.renameClash"]);
			expect((await migrate()).warnings[0].message).toBe(
				exampleMessage("legacy.renameClash")
			);
		});

		it.each(["initServer", "init_Server"])(
			"should warn instead of making %s.luau, a module named init in v1, the script of its folder",
			async (stem) => {
				await write(`src/Shop/${stem}.luau`);
				await write("src/Shop/Prices.luau");

				expect(await renamesOf()).toEqual([]);
				expect((await migrate()).warnings).toMatchObject([
					{
						code: "legacy.renameClash",
						resource: path.join(ROOT, `src/Shop/${stem}.luau`),
						message:
							"v1 routed this file by a word in its name, and named its module init. In v2 init@Server.luau would be the script of its folder, so init leaves it: rename it to Setup@Server.luau, or another name, and update paths to it.",
					},
				]);
			}
		);

		it("should rename a shared file once, without a warning, when two configs route it alike", async () => {
			await writeConfig(
				{ source: "src", luau: { output: "lobby.project.json" } },
				"lobby.rogen.json"
			);
			await write("src/Combat/Combat_Server.luau");

			expect(await renamesOf()).toEqual([
				{
					from: "src/Combat/Combat_Server.luau",
					to: "src/Combat/Combat@Server.luau",
				},
			]);
			expect(await codesOf()).toEqual([]);
		});

		it("should warn when two configs route a shared file apart", async () => {
			await writeConfig({ source: "src" });
			await writeConfig(
				{
					source: "src",
					verbatim: true,
					luau: { output: "lobby.project.json" },
				},
				"lobby.rogen.json"
			);
			await write("src/Combat/Combat_Server.luau");

			expect(await renamesOf()).toHaveLength(1);
			expect(await codesOf()).toEqual(["legacy.renameClash"]);
		});
	});

	describe("two configs that share a source folder", () => {
		const place = (name: string, changes: object = {}) =>
			writeConfig(
				{
					source: ["src/core", `src/${name}`],
					luau: { output: `${name}.project.json` },
					...changes,
				},
				`${name}.rogen.json`
			);

		const keysOf = async (name: string) =>
			Object.keys((await configOf(`${name}.rogen.json`))?.routes ?? {});

		it("should spell a key alike in both when a file in it is routed by name", async () => {
			await place("lobby");
			await place("match");
			await write("src/core/Net/NetClient.luau");
			await write("src/lobby/Shop/server/Shop.luau");
			await write("src/match/Gun/client/Gun.luau");

			expect(await keysOf("lobby")).toEqual([
				"server",
				"client",
				"Shared",
				"*",
			]);
			expect(await keysOf("match")).toEqual([
				"Server",
				"client",
				"Shared",
				"*",
			]);
			expect(
				(await renamesOf()).filter(({ from }) =>
					from.startsWith("src/")
				)
			).toEqual([
				{
					from: "src/core/Net/NetClient.luau",
					to: "src/core/Net/Net@client.luau",
				},
			]);
			expect(await codesOf()).toEqual([]);
		});

		it("should spell a key as most folders of both do, counting a shared folder once", async () => {
			await place("lobby");
			await place("match");
			await write("src/core/Net/client/A.luau");
			await write("src/core/Hud/client/A.luau");
			for (const feature of ["A", "B", "C"])
				await write(`src/lobby/${feature}/Client/X.luau`);

			expect(await keysOf("lobby")).toContain("Client");
			expect(await keysOf("match")).toContain("Client");
		});

		it("should spell a key alike through a config that shares files with both", async () => {
			await place("lobby");
			await place("match", { source: ["src/arena"] });
			await place("hub", { source: ["src/core", "src/arena"] });
			await write("src/core/Net/NetClient.luau");
			await write("src/arena/Gun/GunClient.luau");
			await write("src/arena/Gun/client/Bar.luau");

			for (const name of ["lobby", "match", "hub"])
				expect(await keysOf(name)).toContain("client");
		});

		it("should spell an alias as the first config does when no folder uses it", async () => {
			await place("lobby", {
				aliases: { service: "ServerScriptService" },
			});
			await place("match", {
				aliases: { Service: "ServerScriptService" },
			});
			await write("src/core/Net_Service.luau");

			expect(await keysOf("lobby")).toContain("service");
			expect(await keysOf("match")).toContain("service");
			expect(await codesOf()).toEqual([]);
		});

		it("should leave each its own spelling when no shared file or folder needs the key", async () => {
			await place("lobby");
			await place("match");
			await write("src/core/Net/Boot.client.luau");
			await write("src/lobby/Shop/Client/Shop.luau");
			await write("src/match/Gun/client/Gun.luau");

			expect(await keysOf("lobby")).toContain("Client");
			expect(await keysOf("match")).toContain("client");
		});
	});

	describe("a folder with an init script, which v1 kept together", () => {
		beforeEach(() => writeConfig({ source: "src" }));

		const warningsOf = async () => (await migrate()).warnings;

		it("should rename it to its route when v2 would route a file in it elsewhere", async () => {
			await write("src/Shop/init.server.luau");
			await write("src/Shop/Prices.luau");
			await write("src/Comm/init.lua");
			await write("src/Comm/Client/init.lua");
			await write("src/Work/init.luau");
			await write("src/Work/Worker.server.luau");
			await write("src/Net/index.server.luau");
			await write("src/Net/Packet.luau");

			const { moves, notes, warnings } = await migrate();

			expect(moves).toEqual([
				{ from: ".rogen.json", to: ".rogen.json.v1" },
				{ from: "src/Comm", to: "src/Comm@Shared" },
				{ from: "src/Net", to: "src/Net@Server" },
				{ from: "src/Shop", to: "src/Shop@Server" },
				{ from: "src/Work", to: "src/Work@Shared" },
			]);
			expect(notes).toContain(
				"Renames 4 folders with an init script to v2's @ form, which keeps the files beside the script together."
			);
			expect(warnings).toEqual([]);
		});

		it("should rename it when a folder in it is a route to the same place, whose name v2 leaves out", async () => {
			await write("src/Comm/init.luau");
			await write("src/Comm/Shared/Types.luau");

			const migrated = await migrate();

			expect(migrated.moves).toContainEqual({
				from: "src/Comm",
				to: "src/Comm@Shared",
			});
			expect(migrated.warnings).toEqual([]);
			expect(await landingsAfter(migrated)).toEqual([
				"ReplicatedStorage/shared/Comm",
				"ReplicatedStorage/shared/Comm/Shared/Types",
			]);
		});

		it("should warn when it holds a folder in parentheses, whose name v2 leaves out", async () => {
			await write("src/Comm/init.luau");
			await write("src/Comm/(shared)/Types.luau");

			const migrated = await migrate();

			expect(migrated.moves).toContainEqual({
				from: "src/Comm",
				to: "src/Comm@Shared",
			});
			expect(migrated.warnings).toMatchObject([
				{
					code: "legacy.initFolder",
					resource: path.join(ROOT, "src/Comm@Shared"),
					message:
						"v1 kept this folder together in ReplicatedStorage/shared, since it holds init.luau, but v2 leaves (shared) out of the path of (shared)/Types.luau. To keep it whole, mount it with a $path node in the tree.",
				},
			]);
			expect(await landingsAfter(migrated)).toEqual([
				"ReplicatedStorage/shared/Comm",
				"ReplicatedStorage/shared/Comm/Types",
			]);
		});

		it("should warn when it holds a name with a ^, which v2 hoists", async () => {
			await write("src/Menu/init.client.luau");
			await write("src/Menu/^Hoist.luau");

			const migrated = await migrate();

			expect(migrated.warnings).toMatchObject([
				{
					code: "legacy.initFolder",
					resource: path.join(ROOT, "src/Menu@Client"),
					message: expect.stringContaining(
						"but v2 puts ^Hoist.luau directly in StarterPlayer/StarterPlayerScripts/client."
					),
				},
			]);
			expect(await landingsAfter(migrated)).toEqual([
				"StarterPlayer/StarterPlayerScripts/client/Hoist",
				"StarterPlayer/StarterPlayerScripts/client/Menu",
			]);
		});

		it.each([
			["src/Menu", "src/Menu"],
			["src/Shop/server/Hit", "src/Shop/server/Hit"],
			["src/^Up", "src/^Up"],
		])("should warn about such a name in %s", async (folder, resource) => {
			await write(`${folder}/init.luau`);
			await write(`${folder}/(ui)/Button.luau`);

			expect(await warningsOf()).toMatchObject([
				{
					code: "legacy.initFolder",
					resource: path.join(ROOT, resource),
					message: expect.stringMatching(
						/To keep it whole, mount it with a \$path node in the tree\.$/
					),
				},
			]);
		});

		it.each([
			["src/Comm", "A@Server.luau", "puts A@Server.luau in ServerScript"],
			["src/Comm", "X@Client/B.luau", "puts X@Client/B.luau in Starter"],
			[
				"src/Comm",
				"A@Shared.luau",
				"leaves @Shared out of the path of A",
			],
			[
				"src/Shop/server/Hit",
				"(B@Server)/C.luau",
				"leaves (B@Server) out",
			],
			["src/Shop/server/Hit", "A@Server.luau", "leaves @Server out of"],
		])(
			"should warn in %s about %s, whose @ is a route in v2",
			async (folder, file, change) => {
				await write(`${folder}/init.luau`);
				await write(`${folder}/Other@Tag.luau`);
				await write(`${folder}/${file}`);

				const { moves, warnings } = await migrate();

				expect(moves.filter(({ from }) => from === folder)).toEqual([]);
				expect(warnings).toMatchObject([
					{
						code: "legacy.initFolder",
						resource: path.join(ROOT, folder),
						message: expect.stringContaining(`but v2 ${change}`),
					},
				]);
				expect(warnings[0].message).toContain("mount it with");
			}
		);

		it("should show the file v2 puts in another service, and say to mount it, when it can't rename it", async () => {
			await write("src/Use.luau", 'require("./Menu")');
			await write("src/Menu/init.server.luau");
			await write("src/Menu/(ui)/server/Button.luau");
			await write("src/Menu/Prices.luau");

			expect((await warningsOf())[0].message).toContain(
				"but v2 puts Prices.luau in ReplicatedStorage/shared. To keep it whole, mount it with a $path node in the tree."
			);
		});

		it("should rename one in parentheses, whose init script is the folder above it", async () => {
			await write("src/Shop/(Hit)/init.server.luau");
			await write("src/Shop/(Hit)/Damage.luau");

			const migrated = await migrate();

			expect(migrated.moves).toContainEqual({
				from: "src/Shop/(Hit)",
				to: "src/Shop/(Hit@Server)",
			});
			expect(migrated.warnings).toEqual([]);
			expect(await landingsAfter(migrated)).toEqual([
				"ServerScriptService/server/Shop",
				"ServerScriptService/server/Shop/Damage",
			]);
		});

		it.each([
			["src/Shop/Buy/init.meta.json", '{ "className": "RemoteEvent" }'],
			["src/Shop/Config.jsonc", "{}"],
			["src/Shop/Page.html", ""],
		])(
			"should rename it when v2 would place %s elsewhere",
			async (...file) => {
				await writeConfig({
					source: "src",
					project: {
						name: "game",
						syncRules: [{ pattern: "*.html", use: "text" }],
						tree: { $className: "DataModel" },
					},
				});
				await write("src/Shop/init.server.luau");
				await write(...file);

				expect(await renamesOf()).toEqual([
					{ from: "src/Shop", to: "src/Shop@Server" },
				]);
			}
		);

		it("should rename it when v2 would place an empty folder in it elsewhere", async () => {
			await write("src/Shop/init.server.luau");
			await fs.createDirectory(path.join(ROOT, "src/Shop/Items"));
			await write("src/Use.luau", 'require("./Shop")');

			expect((await warningsOf())[0].message).toContain(
				"but v2 puts Items/ in ReplicatedStorage/shared. To keep it whole, rename it to Shop@Server,"
			);
		});

		it("should leave it when v2 places nothing in it by itself", async () => {
			await writeConfig({
				source: "src",
				globIgnorePaths: ["**/*.spec.luau"],
			});
			await write("src/Shop/init.server.luau");
			await write("src/Shop/README.md");
			await write("src/Shop/Shop.spec.luau");
			await write("src/Comm/init.luau");
			await write("src/Comm/Kit/default.project.json", "{}");
			await write("src/Comm/Kit/src/Main.server.luau");

			expect(await renamesOf()).toEqual([]);
			expect(await warningsOf()).toEqual([]);
		});

		it("should leave it when every file lands where v1 put it", async () => {
			await write("src/Shaker/init.luau");
			await write("src/Shaker/init.meta.json", "{}");
			await write("src/Shaker/Spring_Server.luau");
			await write("src/Shaker/Lighting/Sun.luau");
			await write("src/Boot/init.server.luau");
			await write("src/Boot/README.server");
			await write("src/Combat/server/Hit/init.luau");
			await write("src/Combat/server/Hit/Client/Effect.luau");
			await write("src/Pets/init.luau");
			await write("src/Pets/init.server.luau");

			expect(await renamesOf()).toEqual([]);
			expect(await warningsOf()).toEqual([]);
		});

		it("should leave what it can't name or v1 read by another rule", async () => {
			await writeConfig({
				source: ["src", "lib"],
				tags: { dev: true },
			});
			for (const folder of [
				"lib",
				"src/(Shop)",
				"src/Shop@Shared",
				"src/dev/Shop",
				"src/Free",
			])
				for (const file of ["init.luau", "Worker.server.luau"])
					await write(`${folder}/${file}`);
			await write("src/Free/.structure", "");
			await write("src/Tool/init.dev.luau");
			await write("src/Tool/Worker.server.luau");

			expect(await renamesOf()).toEqual([]);
			expect(await codesOf()).not.toContain("legacy.initFolder");
		});

		it("should warn about one whose route is outranked by a folder around it", async () => {
			await write("src/Combat/server/Hit/init.client.luau");

			expect(await warningsOf()).toMatchObject([
				{
					code: "legacy.outrankedRoute",
					resource: path.join(ROOT, "src/Combat/server/Hit"),
					message: exampleMessage(
						"legacy.outrankedRoute",
						"v1 put this folder"
					),
				},
			]);
		});

		it.each([
			["src/Combat/server/Hit", "src/Combat/Hit@Client", "Combat/Hit"],
			[
				"src/(core)/server/Sub/Hit",
				"src/(core)/Sub/Hit@Client",
				"Sub/Hit",
			],
			["src/Combat/server", "src/Combat/@Client", "Combat"],
			["src/Combat/server/Shared", "src/Combat/@Client", "Combat"],
			["src/Combat/server/(Hit)", "src/Combat/@Client", "Combat"],
			["src/server/Shared", "src/shared@Client", "shared"],
		])(
			"should say to move %s to %s, which puts it where v1 did",
			async (folder, to, instance) => {
				await write(`${folder}/init.client.luau`);
				await write(`${folder}/Damage.luau`);

				const migrated = await migrate();

				expect(migrated.warnings[0].message).toMatch(
					`, move it to ${to}.`
				);
				const within = `StarterPlayer/StarterPlayerScripts/client/${instance}`;
				expect(
					await landingsAfter(migrated, () => move(folder, to))
				).toEqual([within, `${within}/Damage`]);
			}
		);

		it("should add a route for the word in the init script's name to move it to", async () => {
			await write("src/server/Hit/init.ReplicatedFirst.luau");

			const { configs, warnings } = await migrate();

			expect(warnings[0].message).toContain(
				"move it to src/Hit@ReplicatedFirst."
			);
			expect(configs[0].config.routes).toHaveProperty("ReplicatedFirst");
		});

		it("should say to change its own marker when that outranks its init script", async () => {
			await write("src/Shop/.client", "");
			await write("src/Shop/init.server.luau");
			await write("src/Shop/Prices.luau");

			const migrated = await migrate();

			expect(migrated.warnings).toMatchObject([
				{
					code: "legacy.outrankedRoute",
					resource: path.join(ROOT, "src/Shop"),
					message: expect.stringMatching(
						/To keep it in ServerScriptService\/server, rename its @Client marker to @Server\.$/
					),
				},
			]);
			expect(
				await landingsAfter(migrated, () =>
					move("src/Shop/@Client", "src/Shop/@Server")
				)
			).toEqual([
				"ServerScriptService/server/Shop",
				"ServerScriptService/server/Shop/Prices",
			]);
		});

		it("should say to move it beside a folder whose marker routes it", async () => {
			await write("src/Shop/.client", "");
			await write("src/Shop/Hit/init.server.luau");
			await write("src/Shop/Hit/Damage.luau");

			const migrated = await migrate();

			expect(migrated.warnings[0].message).toContain(
				"move it to src/Shop@Server/Hit."
			);
			expect(
				await landingsAfter(migrated, async () => {
					await fs.createDirectory(
						path.join(ROOT, "src/Shop@Server")
					);
					await move("src/Shop/Hit", "src/Shop@Server/Hit");
				})
			).toEqual([
				"ServerScriptService/server/Shop/Hit",
				"ServerScriptService/server/Shop/Hit/Damage",
			]);
		});

		it("should say to mount it when a marker at the top of the source path routes it", async () => {
			await write("src/.client", "");
			await write("src/Hit/init.server.luau");

			expect((await warningsOf())[0].message).toMatch(
				/To keep it in ServerScriptService\/server, mount it with a \$path node in the tree\.$/
			);
		});

		describe("when a rename could break a path", () => {
			beforeEach(async () => {
				await write("src/Shop/init.server.luau");
				await write("src/Shop/Prices.luau");
			});

			const expectWarning = async () => {
				expect(
					(await renamesOf()).filter(({ to }) => to.includes("Shop@"))
				).toEqual([]);
				expect(await warningsOf()).toMatchObject([
					{
						code: "legacy.initFolder",
						resource: path.join(ROOT, "src/Shop"),
						message: exampleMessage(
							"legacy.initFolder",
							"Shop@Server"
						),
					},
				]);
			};

			it.each([
				["src/Use.luau", 'require("./Shop/Prices")'],
				["src/Packages/Use.luau", 'require("../Shop/Prices")'],
				["tests/run.luau", 'require("../src/shop")'],
				[".luaurc", '{ "aliases": { "shop": "src/Shop" } }'],
				["test.project.json", '{ "tree": { "$path": "src/Shop" } }'],
			])(
				"should warn when %s names a path through it",
				async (...file) => {
					await write(...file);

					await expectWarning();
				}
			);

			it("should warn when a file in a source path outside the project names it", async () => {
				await write(".rogen.json", "{}");
				await writeConfig(
					{
						source: "../src",
						luau: {
							output: "default.project.json",
							build: "../src",
						},
					},
					"game/.rogen.json"
				);
				await write("src/Use.luau", 'require("./Shop/Prices")');

				const found = await new LegacyMigration().find(
					path.join(ROOT, "game"),
					fs
				);

				const { moves, warnings } = found.unwrap()!;
				expect(moves).toEqual([
					{ from: ".rogen.json", to: ".rogen.json.v1" },
				]);
				expect(warnings).toMatchObject([{ code: "legacy.initFolder" }]);
			});

			it.each(["default.project.json", "../base.project.json"])(
				"should warn when the project the config takes from %s mounts a folder in it",
				async (project) => {
					await writeConfig({
						source: "src",
						project,
						luau: { output: "game.project.json", build: "src" },
					});
					await write(
						project,
						'{ "tree": { "Assets": { "$path": "src/Shop/Assets" } } }'
					);

					await expectWarning();
				}
			);

			it("should warn when a glob of the config names it", async () => {
				await writeConfig({
					source: "src",
					globIgnorePaths: ["src/Shop/**/*.spec.luau"],
				});

				await expectWarning();
			});

			it("should warn when the project is compiled", async () => {
				await write(".darklua.json", "{}");

				await expectWarning();
			});

			it("should warn when the new name is taken", async () => {
				await write("src/Shop@Server/Old.luau");

				await expectWarning();
			});

			it("should rename it when only what a tool made names it", async () => {
				await write("default.project.json", '{ "$path": "src/Shop" }');
				await write("sourcemap.json", '{ "filePaths": ["src/Shop"] }');
				await write("Packages/_Index/a.luau", 'require("a/Shop")');
				await write(
					"src/Other.luau",
					'require("./ShopKeeper/Shop2/A")'
				);

				expect(await renamesOf()).toEqual([
					{ from: "src/Shop", to: "src/Shop@Server" },
				]);
			});
		});

		it("should warn about a TypeScript one", async () => {
			await write("src/shop/index.server.ts", "export {}");
			await write("src/shop/prices.ts", "export {}");

			expect(await renamesOf()).toEqual([]);
			expect(await codesOf()).toEqual(["legacy.initFolder"]);
		});

		it("should say what a file loses that v2 keeps in the same place", async () => {
			await write("src/Use.luau", 'require("./Comm")');
			await write("src/Comm/init.luau");
			await write("src/Comm/Shared/Types.luau");

			expect((await warningsOf())[0].message).toContain(
				"but v2 leaves Shared out of the path of Shared/Types.luau."
			);
		});

		it("should warn when no route goes where v1 put it", async () => {
			await writeConfig({
				source: "src",
				aliases: { shared: "ServerStorage" },
			});
			await write("src/Comm/init.luau");
			await write("src/Comm/Worker.server.luau");

			expect(await renamesOf()).toEqual([]);
			expect((await warningsOf())[0].message).toContain(
				"To keep it whole, add a route to ReplicatedStorage/shared, rename the folder to Comm@<key> with the key of that route,"
			);
		});

		it("should rename a shared one once, in the spelling both configs take", async () => {
			await writeConfig(
				{
					source: ["src/core", "src/lobby"],
					luau: { output: "lobby.project.json" },
				},
				"lobby.rogen.json"
			);
			await writeConfig(
				{
					source: ["src/core"],
					luau: { output: "match.project.json" },
				},
				"match.rogen.json"
			);
			await fs.delete(path.join(ROOT, ".rogen.json"));
			await write("src/core/Shop/init.server.luau");
			await write("src/core/Shop/Prices.luau");
			await write("src/lobby/Boot/server/Boot.luau");

			expect(
				(await renamesOf()).filter(({ from }) => from.startsWith("src"))
			).toEqual([{ from: "src/core/Shop", to: "src/core/Shop@server" }]);
			expect(
				Object.keys((await configOf("match.rogen.json"))?.routes ?? {})
			).toContain("server");
		});

		it("should warn when a folder around it already routes it in another config", async () => {
			await writeConfig(
				{
					source: ["src/server"],
					luau: { output: "lobby.project.json" },
				},
				"lobby.rogen.json"
			);
			await write("src/server/Shop/init.server.luau");
			await write("src/server/Shop/Prices.luau");

			expect(
				(await renamesOf()).filter(({ from }) => from.startsWith("src"))
			).toEqual([]);
			expect(await codesOf()).toEqual(["legacy.initFolder"]);
		});
	});

	describe("a routing folder inside another route to the same place", () => {
		beforeEach(() =>
			writeConfig({
				source: "src",
				aliases: { Services: "ServerScriptService" },
			})
		);

		it("should warn that v2 keeps the inner folder in the path", async () => {
			await write("src/Shop/server/Services/Shop.luau");
			await write("src/Shop/server/Services/Prices.luau");
			await write("src/Pets/.server", "");
			await write("src/Pets/server/Pets.luau");

			const { warnings } = await migrate();

			expect(warnings).toMatchObject([
				{
					code: "legacy.outrankedRoute",
					resource: path.join(ROOT, "src/Pets/server"),
				},
				{
					code: "legacy.outrankedRoute",
					resource: path.join(ROOT, "src/Shop/server/Services"),
					message: exampleMessage(
						"legacy.outrankedRoute",
						"(Services)"
					),
				},
			]);
		});

		it("should say to move the files up when the inner folder holds an init script", async () => {
			await write("src/Shop/server/Services/init.luau");

			expect((await migrate()).warnings[0].message).toContain(
				"To leave it out, move its files up into the folder that holds it."
			);
		});

		it("should say what v1 named such a folder with an init script when no feature folder is above it", async () => {
			await write("src/server/Services/init.luau");
			await write("src/server/Services/Shop.luau");

			const migrated = await migrate();

			expect(migrated.warnings).toMatchObject([
				{
					code: "legacy.outrankedRoute",
					resource: path.join(ROOT, "src/server/Services"),
					message: exampleMessage(
						"legacy.outrankedRoute",
						"v1 named this folder"
					),
				},
			]);
			expect(
				await landingsAfter(migrated, () =>
					move("src/server/Services", "src/server/services")
				)
			).toEqual([
				"ServerScriptService/server/services",
				"ServerScriptService/server/services/Shop",
			]);
		});

		it("should not warn about one that v1 and v2 name alike", async () => {
			await write("src/server/services/init.luau");

			expect(await codesOf()).toEqual([]);
		});

		it("should not warn about a folder that v2 leaves out too", async () => {
			await write("src/Shop/server/(Services)/Shop.luau");
			await write("src/Shop/server/Services/^Hoisted.luau");

			expect(await codesOf()).toEqual([]);
		});
	});

	describe("what it can't carry over", () => {
		it("should warn about tags and the files they pick", async () => {
			await writeConfig({ source: "src", tags: { dev: false } });
			await write("src/Debug/Cheats_dev.luau");
			await write("src/dev/Tool_Server.luau");

			const [warning, ...others] = (await migrate()).warnings;

			expect(others).toEqual([]);
			expect(warning.code).toBe("legacy.tags");
			expect(warning.message).toContain(
				"src/Debug/Cheats_dev.luau and src/dev/Tool_Server.luau"
			);
			expect(await renamesOf()).toEqual([]);
		});

		it("should take every file in a folder with a tag's marker file as tagged", async () => {
			await writeConfig({ source: "src", tags: { dev: false } });
			await write("src/Debug/.dev", "");
			await write("src/Debug/Tool_Server.luau");

			const [warning] = (await migrate()).warnings;

			expect(warning.message).toContain("(src/Debug/Tool_Server.luau)");
			expect(await renamesOf()).toEqual([]);
		});

		it("should warn about a mode's tags, naming no tag or file", async () => {
			await writeConfig({ source: "src", luau: { tags: { dev: true } } });

			expect((await migrate()).warnings).toMatchObject([
				{
					code: "legacy.tags",
					message:
						"v1's tags aren't carried over. Move each tag's files into a folder, and list it last in \"sourcePaths\".",
				},
			]);
		});

		it("should route a service files go to with no wrapper of their own, into the shared wrapper", async () => {
			await writeConfig({ source: "src" });
			await write("src/Map/Workspace/Spawn.luau");

			expect((await configOf())?.routes?.Workspace).toBe(
				"Workspace/shared"
			);
		});

		it("should warn about v1's markers that change how a folder is read", async () => {
			await writeConfig({ source: "src" });
			for (const marker of ["structure", "unwrap", "sync"])
				await write(`src/${marker}/.${marker}`, "");

			expect(await codesOf()).toEqual([
				"legacy.marker",
				"legacy.marker",
				"legacy.marker",
			]);
		});

		it("should not route the names in a .structure folder", async () => {
			await writeConfig({ source: "src" });
			await write("src/Lib/.structure", "");
			await write("src/Lib/Signal_Server.luau");

			expect(await renamesOf()).toEqual([]);
		});

		it("should leave a file whose name routes it elsewhere than the folder around it, and warn", async () => {
			await writeConfig({ source: "src" });
			await write("src/Shop/client/Shop_Server.luau");

			const migrated = await migrate();

			expect(await renamesOf()).toEqual([]);
			expect(migrated.warnings).toMatchObject([
				{ code: "legacy.outrankedRoute" },
			]);
		});

		it("should drop the word of a file whose folder routes it to the same service already", async () => {
			await writeConfig({
				source: "src",
				aliases: { Service: "ServerScriptService" },
			});
			await write("src/Shop/server/ShopService.luau");

			expect(
				(await renamesOf()).map(({ from, to }) => [from, to])
			).toEqual([
				[
					"src/Shop/server/ShopService.luau",
					"src/Shop/server/Shop.luau",
				],
			]);
		});

		it("should warn about a file that v1 placed by its deepest routing word", async () => {
			await writeConfig({ source: "src" });
			await write("src/Boot/ReplicatedFirst/Loader.client.luau");
			await write("src/Server/Shared/Types.luau");
			await write("src/Server/Data.luau");

			const { warnings } = await migrate();

			expect(warnings[1].message).toBe(
				exampleMessage("legacy.outrankedRoute", "v1 put this file")
			);
			expect(warnings).toMatchObject([
				{
					code: "legacy.outrankedRoute",
					resource: path.join(
						ROOT,
						"src/Boot/ReplicatedFirst/Loader.client.luau"
					),
				},
				{
					code: "legacy.outrankedRoute",
					resource: path.join(ROOT, "src/Server/Shared/Types.luau"),
				},
			]);
		});
	});
});
