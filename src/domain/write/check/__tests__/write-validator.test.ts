import { toPosix } from "../../../../base/path.js";
import { DiagnosticSeverity } from "../../../../platform/diagnostics/diagnostic.js";
import { FileType } from "../../../../platform/file-system/file-system-service.js";
import { Listing } from "../../../../platform/file-system/index-service.js";
import { MemoryFileSystemService } from "../../../../platform/file-system/memory-file-system-service.js";
import { ResolvedConfigSpec } from "../../../config/__tests__/mock-config-service.js";
import { WriteValidator } from "../write-validator.js";
import { TreeAssembler } from "../../tree-assembler.js";
import {
	abs,
	prepareAndPlace,
	configOf,
	configOf as baseConfigOf,
	indexOf,
	pipelineOf,
	preparedOf,
	placeFiles,
	syncTools,
	writeFiles,
} from "../../__tests__/fixtures.js";
import { exampleMessage } from "../../../../__tests__/diagnostic-examples.js";
import { metaReaderOf } from "../../__tests__/write-of.js";

describe("WriteValidator", () => {
	describe("validate", () => {
		let fs: MemoryFileSystemService;

		beforeEach(() => {
			fs = new MemoryFileSystemService();
		});

		it("should report rules in a fixed order, whatever order the problems arose in", async () => {
			await writeFiles(fs, "src/Orphan.meta.json", "src/Stray.luau");
			const config = baseConfigOf({
				sourcePaths: [abs("src"), abs("missing")],
				routes: { server: "ServerScriptService" },
			});
			const index = await indexOf(fs, config.sourcePaths);
			const placement = placeFiles(index, config, syncTools).unwrap();
			const meta = (await metaReaderOf(fs).read(placement)).unwrap();
			const assembled = new TreeAssembler(placement, meta)
				.assemble()
				.unwrap();

			const warnings = new WriteValidator(assembled, abs()).validate();

			expect(warnings.map(({ code }) => code)).toEqual([
				"scan.missingSourcePath",
				"meta.unclaimed",
				"route.unrouted",
			]);
		});

		it("should report nothing for a write that raises no problems", async () => {
			await writeFiles(fs, "src/Fine.luau");
			const config = baseConfigOf();
			const index = await indexOf(fs, config.sourcePaths);
			const placement = placeFiles(index, config, syncTools).unwrap();
			const meta = (await metaReaderOf(fs).read(placement)).unwrap();
			const assembled = new TreeAssembler(placement, meta)
				.assemble()
				.unwrap();

			expect(new WriteValidator(assembled, abs()).validate()).toEqual([]);
		});
	});
});

describe("WriteValidator rules", () => {
	const at = (...segments: string[]) => toPosix(abs(...segments));
	const ROUTES = {
		ReplicatedFirst: "ReplicatedFirst",
		server: "ServerScriptService",
		client: "StarterPlayer/StarterPlayerScripts",
		"*": "ReplicatedStorage/shared",
	};

	describe("rules", () => {
		let fs: MemoryFileSystemService;

		const write = (...paths: string[]) => writeFiles(fs, ...paths);

		const route = async (
			overrides: ResolvedConfigSpec = {},
			sourcePaths: readonly string[] = [abs("src")]
		) =>
			(
				await prepareAndPlace(
					fs,
					configOf({
						routes: ROUTES,
						sourcePaths: [...sourcePaths],
						...overrides,
					})
				)
			).map(({ placement, projectFile, findings: { warnings } }) => ({
				routed: placement.routed,
				leftOut: placement.leftOut,
				globIgnorePaths: projectFile.globIgnorePaths,
				unrouted: placement.leftOut
					.withStatus("unrouted")
					.map(([source]) => source),
				warnings,
			}));

		beforeEach(() => {
			fs = new MemoryFileSystemService();
		});

		describe("a project file in a source path", () => {
			const nested = async (...files: string[]) => {
				await write(...files);
				return (await route())
					.unwrap()
					.warnings.filter(
						({ code }) => code === "scan.nestedProject"
					);
			};

			it("should warn for a default.project.json in a source path itself, naming the instance it becomes", async () => {
				const warnings = await nested(
					"src/default.project.json",
					"src/Other.project.json"
				);

				expect(warnings).toMatchObject([
					{
						severity: DiagnosticSeverity.Warning,
						resource: at("src", "default.project.json"),
						message:
							"a source path never becomes an instance, so this project becomes ReplicatedStorage/shared/default on its own. Move it into a folder.",
					},
				]);
			});

			it("should leave a project whose root is a DataModel to scan.nestedDataModel", async () => {
				await write("src/A.luau");
				await fs.writeFile(
					abs("src/default.project.json"),
					'{ "name": "pkg", "tree": { "$className": "DataModel" } }'
				);

				const { warnings } = (await route()).unwrap();

				expect(warnings).toMatchObject([
					{
						code: "scan.nestedDataModel",
						message:
							"this project's root is a DataModel, so ReplicatedStorage/shared/pkg becomes a DataModel inside the game. Move the project and its config out of the source paths.",
					},
				]);
			});

			it("should not warn for a default.project.json in a folder, which becomes that folder", async () => {
				expect(await nested("src/sub/default.project.json")).toEqual(
					[]
				);
			});

			it("should not warn for a project file that is outside the source paths", async () => {
				expect(
					await nested("src/A.luau", "default.project.json")
				).toEqual([]);
			});
		});

		describe("a project with a DataModel root in a source path", () => {
			const dataModels = async (project: string) => {
				await write("src/pkg/src/P.luau");
				await fs.writeFile(
					abs("src/pkg/default.project.json"),
					project
				);
				return (await route())
					.unwrap()
					.warnings.filter(
						({ code }) => code === "scan.nestedDataModel"
					);
			};

			it("should warn that the folder becomes a DataModel in the game", async () => {
				expect(
					await dataModels(
						'{ "name": "pkg", "tree": { "$className": "DataModel" } }'
					)
				).toMatchObject([
					{
						severity: DiagnosticSeverity.Warning,
						resource: at("src", "pkg", "default.project.json"),
						message:
							"this project's root is a DataModel, so ReplicatedStorage/shared/pkg becomes a DataModel inside the game. Move the project and its config out of the source paths.",
					},
				]);
			});

			it("should warn for a named project file too, which Rojo mounts as well", async () => {
				await write("src/pkg/src/P.luau");
				await fs.writeFile(
					abs("src/pkg/lib.project.json"),
					'{ "name": "lib", "tree": { "$className": "DataModel" } }'
				);

				expect(
					(await route())
						.unwrap()
						.warnings.filter(
							({ code }) => code === "scan.nestedDataModel"
						)
				).toMatchObject([
					{
						resource: at("src", "pkg", "lib.project.json"),
						message:
							"this project's root is a DataModel, so ReplicatedStorage/shared/pkg/lib becomes a DataModel inside the game. Move the project and its config out of the source paths.",
					},
				]);
			});

			it("should warn for a named project file directly in the source path", async () => {
				await write("src/A.luau");
				await fs.writeFile(
					abs("src/lib.project.json"),
					'{ "name": "lib", "tree": { "$className": "DataModel" } }'
				);

				expect(
					(await route())
						.unwrap()
						.warnings.filter(
							({ code }) => code === "scan.nestedDataModel"
						)
				).toMatchObject([
					{
						resource: at("src", "lib.project.json"),
						message:
							"this project's root is a DataModel, so ReplicatedStorage/shared/lib becomes a DataModel inside the game. Move the project and its config out of the source paths.",
					},
				]);
			});

			it("should not warn for a project that is unreadable or whose tree is no object", async () => {
				expect(await dataModels('{ "tree": 3 }')).toEqual([]);
				expect(await dataModels("{")).toEqual([]);
			});

			it("should warn for a project with no tree, which Rojo reads as a DataModel", async () => {
				expect(await dataModels('{ "name": "pkg" }')).toHaveLength(1);
			});

			it("should not warn for a project whose root is a folder", async () => {
				expect(
					await dataModels(
						'{ "name": "pkg", "tree": { "$className": "Folder" } }'
					)
				).toEqual([]);
			});
		});

		describe("a config in a source path", () => {
			const unwritten = async (...files: string[]) => {
				await write(...files);
				return (await route())
					.unwrap()
					.warnings.filter(
						({ code }) => code === "scan.unwrittenNestedConfig"
					);
			};

			it("should warn that Rojo reads its folder as a plain folder until the project file exists, and give the write", async () => {
				const warnings = await unwritten(
					"src/pkg/default.rogen.json",
					"src/pkg/src/P.luau"
				);

				expect(warnings).toMatchObject([
					{
						severity: DiagnosticSeverity.Warning,
						resource: at("src", "pkg", "default.rogen.json"),
						message:
							"Rojo reads the folder of this config as a plain folder until its default.project.json exists, so a build here has another shape once someone runs 'rogen write src/pkg'. Run it now, or move the config out of the source paths.",
						fixes: [
							{
								run: {
									command: "rogen write src/pkg",
									cwd: abs(),
								},
							},
						],
					},
				]);
			});

			it("should give the write of the folder itself as . for a config beside the one it checks", async () => {
				await write("default.rogen.jsonc", "A.luau");

				const warnings = (await route({}, [abs()]))
					.unwrap()
					.warnings.filter(
						({ code }) => code === "scan.unwrittenNestedConfig"
					);

				expect(warnings).toMatchObject([
					{
						resource: at("default.rogen.jsonc"),
						fixes: [{ run: { command: "rogen write ." } }],
					},
				]);
			});

			it("should only say to move a config that writes a DataModel, with no write to run", async () => {
				await write("src/pkg/src/P.luau");
				await fs.writeFile(
					abs("src/pkg/default.rogen.json"),
					'{ "routes": { "*": "ReplicatedStorage" } }'
				);

				const warnings = (await route())
					.unwrap()
					.warnings.filter(
						({ code }) => code === "scan.unwrittenNestedConfig"
					);

				expect(warnings).toMatchObject([
					{
						resource: at("src", "pkg", "default.rogen.json"),
						message:
							"this config writes a project whose root is a DataModel, which would nest a DataModel inside this game. Move the config out of the source paths.",
					},
				]);
				expect(warnings[0].fixes).toBeUndefined();
			});

			it("should not warn once the folder has its project file", async () => {
				expect(
					await unwritten(
						"src/pkg/default.rogen.jsonc",
						"src/pkg/default.project.json"
					)
				).toEqual([]);
			});

			it("should not warn for a config in a folder that globIgnorePaths hides, where writing it changes nothing", async () => {
				await write("src/pkg/default.rogen.json", "src/pkg/src/P.luau");

				expect(
					(await route({ ignored: [toPosix(abs("src/pkg/**"))] }))
						.unwrap()
						.warnings.filter(
							({ code }) => code === "scan.unwrittenNestedConfig"
						)
				).toEqual([]);
			});

			it("should not warn for a named config that writes no DataModel, which Rojo never reads as a folder's project", async () => {
				expect(await unwritten("src/pkg/lobby.rogen.json")).toEqual([]);
			});

			it("should only say to move a named config that writes a DataModel", async () => {
				await write("src/pkg/src/P.luau");
				await fs.writeFile(
					abs("src/pkg/lobby.rogen.json"),
					'{ "routes": { "*": "ReplicatedStorage" } }'
				);

				const warnings = (await route())
					.unwrap()
					.warnings.filter(
						({ code }) => code === "scan.unwrittenNestedConfig"
					);

				expect(warnings).toMatchObject([
					{
						resource: at("src", "pkg", "lobby.rogen.json"),
						message:
							"this config writes a project whose root is a DataModel, which would nest a DataModel inside this game. Move the config out of the source paths.",
					},
				]);
			});

			it("should leave a named config whose project file exists to the warning about that file", async () => {
				await write("src/pkg/src/P.luau", "src/pkg/lobby.project.json");
				await fs.writeFile(
					abs("src/pkg/lobby.rogen.json"),
					'{ "routes": { "*": "ReplicatedStorage" } }'
				);

				expect(
					(await route())
						.unwrap()
						.warnings.filter(
							({ code }) => code === "scan.unwrittenNestedConfig"
						)
				).toEqual([]);
			});
		});

		describe("a file whose extension is not in lowercase", () => {
			const advice = async (file: string) => {
				await write(file);
				return (await route())
					.unwrap()
					.warnings.filter(
						({ code }) => code === "scan.extensionCase"
					);
			};

			it("should give the name Rojo reads, with the @ key spelled as the route", async () => {
				expect(await advice("src/Q@Server.LUAU")).toMatchObject([
					{
						message:
							"Rojo reads an extension only in lowercase, so it ignores this file. Rename it to Q@server.luau.",
						fixes: [
							{
								rename: {
									from: at("src", "Q@Server.LUAU"),
									to: at("src", "Q@server.luau"),
								},
							},
						],
					},
				]);
			});

			it("should leave an @ word that is no route as it is", async () => {
				expect(await advice("src/Q@Other.LUAU")).toMatchObject([
					{ message: expect.stringContaining("Q@Other.luau.") },
				]);
			});
		});

		describe("a source path that holds no file Rojo syncs", () => {
			const unsynced = async (
				files: string[],
				overrides: ResolvedConfigSpec = {}
			) => {
				await write(...files);
				return (await route(overrides))
					.unwrap()
					.warnings.filter(
						({ code }) => code === "scan.noSyncedFiles"
					);
			};

			it("should warn at the source path, naming its files", async () => {
				expect(
					await unsynced([
						"src/shared/util.lang",
						"src/server/main.server.lang",
						"src/client/main.client.lang",
						"src/Notes.md",
					])
				).toMatchObject([
					{
						severity: DiagnosticSeverity.Warning,
						resource: abs("src"),
						message:
							'this source path places nothing: Rojo reads none of its files (Notes.md, client/main.client.lang, server/main.server.lang and 1 more). Add a "syncRules" entry for their extension, and a "compiledPath" if a compiler compiles them.',
					},
				]);
			});

			it("should not advise a sync rule for files that are only documents", async () => {
				const [warning] = await unsynced([
					"src/README.md",
					"src/logo.png",
				]);

				expect(warning.message).toBe(
					'this source path places nothing: Rojo reads none of its files (README.md and logo.png). Add the code the routes should place, or remove the folder from "sourcePaths".'
				);
			});

			it("should list every file in related", async () => {
				const [warning] = await unsynced([
					"src/A.lang",
					"src/B.lang",
					"src/C.lang",
					"src/D.lang",
				]);

				expect(
					warning.related?.map(({ resource }) => resource)
				).toEqual(
					["A.lang", "B.lang", "C.lang", "D.lang"].map((file) =>
						at("src", file)
					)
				);
			});

			it("should name the compiled path a TypeScript project needs, as Rojo reads only what the compiler writes", async () => {
				const [warning] = await unsynced([
					"src/Main.ts",
					"src/Hud.tsx",
				]);

				expect(warning.message).toBe(
					'this source path places nothing: Rojo reads none of its files (Hud.tsx and Main.ts). Set "compiledPath" to the folder roblox-ts writes, as "out".'
				);
			});

			it("should name both fixes when TypeScript sits beside files of another unknown extension", async () => {
				const [warning] = await unsynced(["src/A.ts", "src/B.lang"]);

				expect(warning.message).toBe(
					'this source path places nothing: Rojo reads none of its files (A.ts and B.lang). Set "compiledPath" to the folder roblox-ts writes, as "out". For the other files, add a "syncRules" entry for their extension.'
				);
			});

			it("should warn at each TypeScript file of a source path that places others, as it is left out", async () => {
				await write("src/Shop/Hud.tsx", "src/Shop/Bag.luau");

				expect(
					(await route())
						.unwrap()
						.warnings.filter(
							({ code }) => code === "scan.uncompiled"
						)
						.map(({ resource }) => resource)
				).toEqual([abs("src/Shop/Hud.tsx")]);
			});

			it("should say a sync rule is enough under a compiled path", async () => {
				const [warning] = await unsynced(["src/util.lang"], {
					compiledPath: abs("out"),
				});

				expect(warning.message).toBe(
					'this source path places nothing: Rojo reads none of its files (util.lang). Add a "syncRules" entry for their extension.'
				);
			});

			it("should not count files a tool only reads", async () => {
				await write("src/Main.ts");
				expect(
					await unsynced(["types/globals.d.ts"], {
						compiledPath: abs("out"),
						sourcePaths: [abs("src"), abs("types")],
					})
				).toEqual([]);
			});

			it("should not warn when the tree mounts a folder of the source path", async () => {
				expect(
					await unsynced(["src/lib/a.luau", "src/README.md"], {
						project: {
							tree: {
								$className: "DataModel",
								ReplicatedStorage: {
									Lib: { $path: "src/lib" },
								},
							},
						},
					})
				).toEqual([]);
			});

			it("should not warn when a file of the source path is synced", async () => {
				expect(
					await unsynced(["src/util.lang", "src/Main.luau"])
				).toEqual([]);
			});

			it("should not warn when sync rules read the files", async () => {
				expect(
					await unsynced(["src/util.lang"], {
						project: {
							tree: {},
							syncRules: [
								{
									pattern: "*.lang",
									use: "moduleScript",
									suffix: ".lang",
								},
							],
						},
					})
				).toEqual([]);
			});

			it("should not count files that globIgnorePaths matches", async () => {
				expect(
					await unsynced(["src/util.lang"], {
						ignored: [`${toPosix(abs("src"))}/**/*.lang`],
					})
				).toEqual([]);
			});
		});

		describe("a sync rule whose suffix does not end a file name", () => {
			const suffixed = async (...files: string[]) => {
				await write(...files);
				return (
					await route({
						project: {
							tree: {},
							syncRules: [
								{
									pattern: "*.md",
									use: "text",
									suffix: ".txt",
								},
							],
						},
					})
				)
					.unwrap()
					.warnings.filter(
						({ code }) => code === "scan.syncRuleSuffix"
					);
			};

			it("should warn at each file the rule takes", async () => {
				const warnings = await suffixed(
					"src/B.md",
					"src/A.md",
					"src/C.luau"
				);

				expect(warnings).toMatchObject([
					{
						severity: DiagnosticSeverity.Warning,
						resource: at("src", "A.md"),
						message: expect.stringContaining('"*.md" cuts ".txt"'),
					},
					{ resource: at("src", "B.md") },
				]);
			});

			it("should not warn for a file whose name ends with the suffix", async () => {
				expect(await suffixed("src/A.txt")).toEqual([]);
			});
		});

		describe("a source path named after a key", () => {
			const named = async (
				sourcePaths: string[],
				overrides: ResolvedConfigSpec = {}
			) =>
				(
					await route(
						overrides,
						sourcePaths.map((dir) => abs(dir))
					)
				)
					.unwrap()
					.warnings.filter(
						({ code }) => code === "scan.sourcePathNamedAfterKey"
					);

			beforeEach(async () => {
				await write(
					"server/Save.luau",
					"client/Hud.luau",
					"src/server/Net.luau"
				);
			});

			it("should warn at every source path at the project root, with the move-it fix", async () => {
				expect(await named(["server", "client"])).toMatchObject([
					{
						severity: DiagnosticSeverity.Warning,
						resource: abs("server"),
						message:
							'named after the "server" route: move it into a folder of the project, such as src/server, and use "sourcePaths": ["src"]',
					},
					{
						resource: abs("client"),
						message:
							'named after the "client" route: move it into a folder of the project, such as src/client, and use "sourcePaths": ["src"]',
					},
				]);
			});

			it("should say to use the parent when the source path sits inside the project", async () => {
				const [warning] = await named(["src/server"]);

				expect(warning.message).toBe(
					'named after the "server" route: use "src" as the source path instead'
				);
			});

			it("should fall back to moving the source path into a folder when its parent is outside the project", async () => {
				const [warning] = await named(["../outside/server"]);

				expect(warning.message).toEqual(
					'named after the "server" route: move it into a folder of the project, such as src/server, and use "sourcePaths": ["src"]'
				);
			});

			it("should not warn when the source path holds a folder named after a key", async () => {
				expect(await named(["src"])).toEqual([]);
			});

			it("should not read a name in another letter case as the key", async () => {
				await write("Server/Other.luau");

				expect(await named(["Server"])).toEqual([]);
			});

			it("should not stop the write from placing the files", async () => {
				const result = (await route({}, [abs("server")])).unwrap();

				expect(result.routed.map(({ route }) => route)).toEqual(["*"]);
			});
		});

		describe("files that match no route", () => {
			const unrouted = async (routes: Record<string, string>) =>
				(await route({ routes }))
					.unwrap()
					.warnings.filter(({ code }) => code === "route.unrouted")
					.map(({ message }) => message);

			it("should name a folder that is close to a route key", async () => {
				await write("src/Greeter/client/Greeter.client.luau");

				expect(
					await unrouted({
						server: "ServerScriptService",
						clinet: "StarterPlayer/StarterPlayerScripts",
					})
				).toEqual([
					'matched no route, so it is left out. Its folder "client" is close to the route "clinet": rename the folder or the route so they match.',
				]);
			});

			it.each(["Services", "Shader", "Sharks"])(
				"should not take %s, more than one edit from any key, for a misspelt route",
				async (folder) => {
					await write(`src/${folder}/Types.luau`);

					expect(
						await unrouted({
							server: "ServerScriptService",
							shared: "ReplicatedStorage/Shared",
						})
					).toEqual([
						expect.stringContaining(
							"Move it into a routing folder"
						),
					]);
				}
			);

			it("should name every route key rather than pick the first", async () => {
				await write("src/Greeter/Greeter.luau");

				expect(
					await unrouted({
						server: "ServerScriptService",
						client: "StarterPlayer/StarterPlayerScripts",
					})
				).toEqual([
					`matched no route, so it is left out. Move it into a routing folder such as ${at("src/Greeter/server")} or ${at("src/Greeter/client")}, end its name with @server or @client, or declare a "*" route.`,
				]);
			});

			it("should name the routing folder of a source path outside the working directory relative to it", async () => {
				await write("../shared/Util.luau");

				const { warnings } = (
					await route({ routes: { server: "ServerScriptService" } }, [
						abs("../shared"),
					])
				).unwrap();

				expect(
					warnings
						.filter(({ code }) => code === "route.unrouted")
						.map(({ message }) => message)
				).toEqual([
					`matched no route, so it is left out. Move it into a routing folder such as ../shared/server, end its name with @server, or declare a "*" route.`,
				]);
			});

			it("should name a single route key as before", async () => {
				await write("src/Util.luau");

				expect(
					await unrouted({ server: "ServerScriptService" })
				).toEqual([
					`matched no route, so it is left out. Move it into a routing folder such as ${at("src/server")}, end its name with @server, or declare a "*" route.`,
				]);
			});
		});

		describe("scripts that never run", () => {
			const dead = async (overrides: ResolvedConfigSpec = {}) =>
				(
					await route({
						routes: {
							...ROUTES,
							shared: "ReplicatedStorage/shared",
						},
						...overrides,
					})
				)
					.unwrap()
					.warnings.filter(({ code }) => code === "tree.deadScript");

			it("should warn at a LocalScript in a server service and a Script in a replicating one", async () => {
				await write(
					"src/server/Hud.client.luau",
					"src/shared/Secret.server.luau",
					"src/server/Boot.server.luau",
					"src/client/Main.client.luau",
					"src/ReplicatedFirst/Load.client.luau",
					"src/Types.luau"
				);

				expect(await dead()).toMatchObject([
					{
						resource: at("src/server/Hud.client.luau"),
						message:
							'a LocalScript never runs in ServerScriptService: the "server" route governs this file, so ".client" routes nothing here',
					},
					{
						resource: at("src/shared/Secret.server.luau"),
						message:
							'a Script never runs in ReplicatedStorage: the "shared" route governs this file, so ".server" routes nothing here',
					},
				]);
			});

			it("should say .server and .client route nothing where no route has their name", async () => {
				await write(
					"src/Boot/Main.server.luau",
					"src/Boot/Hud.client.luau"
				);

				expect(
					await dead({
						routes: {
							Backend: "ServerScriptService",
							"*": "ReplicatedStorage/shared",
						},
					})
				).toMatchObject([
					{
						resource: at("src/Boot/Hud.client.luau"),
						message:
							'a LocalScript never runs in ReplicatedStorage: no route is named "client", so ".client" routes nothing',
					},
					{
						resource: at("src/Boot/Main.server.luau"),
						message:
							'a Script never runs in ReplicatedStorage: no route is named "server", so ".server" routes nothing',
					},
				]);
			});

			it.each([[{ suffix: ".srv.lua" }], [{}]])(
				"should say the sync rule does not cut .server, whether it has a suffix or none",
				async (extra) => {
					await write("src/shared/Boot.srv.lua");

					expect(
						await dead({
							project: {
								tree: {},
								syncRules: [
									{
										pattern: "*.srv.lua",
										use: "serverScript",
										...extra,
									},
								],
							},
						})
					).toMatchObject([
						{
							message: `a Script never runs in ReplicatedStorage: the "shared" route governs this file, and its sync rule does not cut ".server" off the name, so it routes nothing here`,
						},
					]);
				}
			);

			const metaWith = (runContext: string) =>
				JSON.stringify({ properties: { RunContext: runContext } });

			it("should not warn about a Script whose meta sets a run context, which runs by that", async () => {
				await write("src/shared/Hud.server.luau");
				await fs.writeFile(
					abs("src/shared/Hud.meta.json"),
					metaWith("Client")
				);

				expect(await dead()).toEqual([]);
			});

			it("should not warn about an init folder's Script whose meta sets a run context", async () => {
				await write("src/shared/Net/init.server.luau");
				await fs.writeFile(
					abs("src/shared/Net/init.meta.json"),
					metaWith("Server")
				);

				expect(await dead()).toEqual([]);
			});

			it("should still warn when the meta sets the Legacy run context", async () => {
				await write("src/shared/A.server.luau");
				await fs.writeFile(
					abs("src/shared/A.meta.json"),
					metaWith("Legacy")
				);

				expect(await dead()).toHaveLength(1);
			});

			const legacyOff = {
				project: {
					name: "game",
					emitLegacyScripts: false,
					tree: { $className: "DataModel" },
				},
			};

			it("should warn without legacy scripts about a Client script in ServerScriptService", async () => {
				await write(
					"src/server/Hud.client.luau",
					"src/server/Boot.server.luau",
					"src/shared/Load.client.luau",
					"src/shared/Rules.server.luau"
				);

				expect(await dead(legacyOff)).toMatchObject([
					{
						resource: at("src/server/Hud.client.luau"),
						message:
							'a Script with RunContext Client never runs in ServerScriptService: the "server" route governs this file, so ".client" routes nothing here',
					},
				]);
			});

			it("should warn about a Script in ServerScriptService whose meta sets RunContext Client", async () => {
				await write("src/server/Hud.server.luau");
				await fs.writeFile(
					abs("src/server/Hud.meta.json"),
					metaWith("Client")
				);

				expect((await dead())[0].message).toContain(
					"a Script with RunContext Client"
				);
			});

			it("should never warn about a script in ServerStorage, where scripts wait to be cloned", async () => {
				await write(
					"src/storage/Npc.server.luau",
					"src/storage/Hud.client.luau"
				);
				const routes = {
					...ROUTES,
					shared: "ReplicatedStorage/shared",
					storage: "ServerStorage",
				};

				expect(await dead({ routes })).toEqual([]);
				expect(await dead({ routes, ...legacyOff })).toEqual([]);
			});

			it("should warn about an init folder's script", async () => {
				await write("src/shared/Net/init.server.luau");

				expect(await dead()).toMatchObject([
					{ resource: at("src/shared/Net/init.server.luau") },
				]);
			});

			it("should not warn about a ModuleScript", async () => {
				await write("src/server/Save@server.luau");

				expect(await dead()).toEqual([]);
			});
		});

		describe("a script whose name and rule disagree on its class", () => {
			const moduleRule = {
				pattern: "*.lang",
				use: "moduleScript",
				suffix: ".lang",
			};
			const mismatches = async (overrides: ResolvedConfigSpec) =>
				(await route(overrides))
					.unwrap()
					.warnings.filter(
						({ code }) => code === "route.scriptClassMismatch"
					);

			it("should name the rule to add by the file's extension when the rule has no suffix", async () => {
				await write("src/Boot/Main.server.lang");

				expect(
					await mismatches({
						project: {
							tree: {},
							syncRules: [
								{ pattern: "*.lang", use: "moduleScript" },
							],
						},
					})
				).toMatchObject([
					{
						message: expect.stringContaining(
							'Add a "serverScript" rule for "*.server.lang" before it'
						),
					},
				]);
			});

			it("should warn that the rule makes it a ModuleScript, and name the rule to add", async () => {
				await write("src/Boot/Main.server.lang");

				expect(
					await mismatches({
						project: { tree: {}, syncRules: [moduleRule] },
					})
				).toMatchObject([
					{
						severity: DiagnosticSeverity.Warning,
						resource: abs("src/Boot/Main.server.lang"),
						message: exampleMessage(
							"route.scriptClassMismatch",
							"makes this file a ModuleScript"
						),
					},
				]);
			});

			it("should advise a rule that takes a name a longer suffix ends, and stop warning once it is added", async () => {
				await write("src/Boot/Main.server.mod.lang");
				const longSuffix = {
					pattern: "*.mod.lang",
					use: "moduleScript",
					suffix: ".mod.lang",
				};
				const [{ message }] = await mismatches({
					project: { tree: {}, syncRules: [longSuffix] },
				});
				const pattern = /rule for "(.*)" before/.exec(message)![1];
				const advised = {
					pattern,
					use: "serverScript",
					suffix: pattern.slice(1),
				};

				expect(advised).toEqual({
					pattern: "*.server.mod.lang",
					use: "serverScript",
					suffix: ".server.mod.lang",
				});
				expect(
					await mismatches({
						project: {
							tree: {},
							syncRules: [advised, longSuffix],
						},
					})
				).toEqual([]);
			});

			it("should give a Script named by the file when the advised rule is added word for word", async () => {
				await write("src/Boot/Main.server.lang");
				const project = { tree: {}, syncRules: [moduleRule] };
				const [{ message }] = await mismatches({ project });
				const pattern = /rule for "(.*)" before/.exec(message)![1];
				const advised = {
					pattern,
					use: "serverScript",
					suffix: pattern.slice(1),
				};

				const fixed = {
					project: { tree: {}, syncRules: [advised, moduleRule] },
				};

				expect(await mismatches(fixed)).toEqual([]);
				const [main] = (await route(fixed)).unwrap().routed;
				expect(main.instancePath.at(-1)).toBe("Main");
				expect(main.entry.file.scriptSuffix).toBe("server");
			});

			it("should not warn when a rule makes it the script it spells", async () => {
				await write("src/Boot/Main.server.lang");

				expect(
					await mismatches({
						project: {
							tree: {},
							syncRules: [
								{
									pattern: "*.server.lang",
									use: "serverScript",
									suffix: ".server.lang",
								},
								moduleRule,
							],
						},
					})
				).toEqual([]);
			});

			it("should not warn under a compiled path, where Rojo reads the name the compiler keeps", async () => {
				await write("src/Boot/Main.server.lang");

				expect(
					await mismatches({
						compiledPath: abs("out"),
						project: { tree: {}, syncRules: [moduleRule] },
					})
				).toEqual([]);
			});

			describe("under a compiled path", () => {
				const compiled = (...syncRules: object[]) => ({
					compiledPath: abs("out"),
					project: { tree: {}, syncRules },
				});
				const serverRule = { pattern: "*.lang", use: "serverScript" };

				it("should warn that a run rule on a plain name gives a ModuleScript, and name the file to rename it to", async () => {
					await write("src/Main.lang");

					expect(
						await mismatches(compiled(serverRule))
					).toMatchObject([
						{
							severity: DiagnosticSeverity.Warning,
							resource: abs("src/Main.lang"),
							message: exampleMessage(
								"route.scriptClassMismatch",
								"the compiled Main.luau"
							),
						},
					]);
				});

				it("should give a server script when the file is renamed as advised", async () => {
					await write("src/Boot.server.lang");

					expect(await mismatches(compiled(serverRule))).toEqual([]);
					const [boot] = (await route(compiled(serverRule))).unwrap()
						.routed;
					expect(boot.instancePath.at(-1)).toBe("Boot");
					expect(boot.entry.file.scriptSuffix).toBe("server");
				});

				it("should warn when the name spells another run class", async () => {
					await write("src/Hud.client.lang");

					expect(
						await mismatches(compiled(serverRule))
					).toMatchObject([
						{
							message:
								'the sync rule "*.lang" asks for a server script, but the compiled Hud.client.luau makes it a LocalScript. Rename it Hud.server.lang, or set the rule\'s "use" to "moduleScript".',
						},
					]);
				});

				it("should word the pattern that takes the .luau file as the page shows", async () => {
					await write("src/Main.server.lang");

					const [warning] = await mismatches(
						compiled({ pattern: "src/**/*", use: "moduleScript" })
					);

					expect(warning.message).toBe(
						exampleMessage("route.scriptClassMismatch", "src/**/*")
					);
				});

				it.each(["src/**/*", "*.{lang,luau}"])(
					"should warn that %s also takes the .luau file the compiler writes",
					async (pattern) => {
						await write("src/Main.server.lang");

						const [warning, ...rest] = await mismatches(
							compiled({ pattern, use: "moduleScript" })
						);

						expect(rest).toEqual([]);
						expect(warning).toMatchObject({
							severity: DiagnosticSeverity.Warning,
							resource: abs("src/Main.server.lang"),
							message: `the sync rule "${pattern}" also takes the compiled Main.server.luau, so Rojo reads it by the rule. Narrow the pattern to the source extension.`,
						});
					}
				);

				it("should warn once about a rule that takes the .luau file and gives a class the name does not spell", async () => {
					await write("src/Boot.lang");

					expect(
						await mismatches(
							compiled({
								pattern: "src/**/*",
								use: "serverScript",
							})
						)
					).toMatchObject([
						{
							message: expect.stringContaining(
								"also takes the compiled Boot.luau"
							),
						},
					]);
				});

				it("should not warn about a broad rule that reads the .luau file as its name does", async () => {
					await write("src/Util.lang");

					expect(
						await mismatches(
							compiled({
								pattern: "src/**/*",
								use: "moduleScript",
							})
						)
					).toEqual([]);
				});

				it("should warn when another rule reads the .luau file as something other than a script", async () => {
					await write("src/Util.lang");

					expect(
						await mismatches(
							compiled(
								{ pattern: "*.lang", use: "moduleScript" },
								{ pattern: "*.luau", use: "text" }
							)
						)
					).toMatchObject([
						{
							message: expect.stringContaining(
								'the sync rule "*.luau" also takes the compiled Util.luau'
							),
						},
					]);
				});

				it("should claim the meta file of a mounted file by the name Rojo reads", async () => {
					await write(
						"src/Vendor/Boot.server.lang",
						"src/Vendor/Boot.server.meta.json"
					);

					expect(
						(
							await route({
								compiledPath: abs("out"),
								project: {
									tree: {
										$className: "DataModel",
										ServerStorage: {
											Boot: {
												$path: "src/Vendor/Boot.server.lang",
											},
										},
									},
									syncRules: [moduleRule],
								},
							})
						)
							.unwrap()
							.warnings.filter(
								({ code }) => code === "meta.unclaimed"
							)
					).toEqual([]);
				});

				it("should not warn when the name spells the class the rule gives", async () => {
					await write("src/Main.server.lang");

					expect(
						await mismatches(
							compiled({
								pattern: "*.server.lang",
								use: "serverScript",
							})
						)
					).toEqual([]);
				});

				it("should not warn about a moduleScript rule", async () => {
					await write("src/Boot.lang");

					expect(await mismatches(compiled(moduleRule))).toEqual([]);
				});
			});
		});

		describe("a script suffix before an @ suffix", () => {
			const beforeAt = async (overrides: ResolvedConfigSpec = {}) => {
				const result = await route(overrides);
				return (
					result.isOk()
						? result.value.warnings
						: result.error.diagnostics
				).filter(({ code }) => code === "route.scriptSuffixBeforeAt");
			};

			it("should warn that Rojo reads the file as a ModuleScript, with no rename when the suffix and the @ name different places", async () => {
				await write(
					"src/Boot/Start.server@client.luau",
					"src/Boot/Tool.plugin@client.luau",
					"src/Boot/Run.server.luau",
					"src/Boot/Hud@client.luau"
				);

				const warnings = await beforeAt();

				expect(warnings.map(({ resource }) => resource)).toEqual([
					abs("src/Boot/Start.server@client.luau"),
					abs("src/Boot/Tool.plugin@client.luau"),
				]);
				expect(warnings[0]).toMatchObject({
					severity: DiagnosticSeverity.Warning,
					message: expect.stringContaining("ModuleScript"),
				});
				expect(warnings[0].fixes ?? []).toEqual([]);
			});

			it("should propose the name that ends with the suffix when it routes the file where the @ does", async () => {
				await write("src/Boot/Start.server@server.luau");

				expect(await beforeAt()).toMatchObject([
					{
						fixes: [
							{
								rename: {
									from: abs(
										"src/Boot/Start.server@server.luau"
									),
									to: abs("src/Boot/Start.server.luau"),
								},
							},
						],
					},
				]);
			});
			it("should propose no rename onto a file that is already there", async () => {
				await write(
					"src/Boot/Start.server@server.luau",
					"src/Boot/Start.server.luau"
				);

				const [warning] = await beforeAt();

				expect(warning.fixes ?? []).toEqual([]);
			});

			it.each(["ts", "tsx", "lua"])(
				"should warn about a .%s file like a .luau one",
				async (extension) => {
					await write(`src/Boot/Start.server@client.${extension}`);

					expect(
						await beforeAt({ compiledPath: abs("out") })
					).toMatchObject([
						{
							resource: abs(
								`src/Boot/Start.server@client.${extension}`
							),
						},
					]);
				}
			);

			describe("with sync rules for another extension", () => {
				const moduleRule = {
					pattern: "*.lang",
					use: "moduleScript",
					suffix: ".lang",
				};
				const serverRule = {
					pattern: "*.server.lang",
					use: "serverScript",
					suffix: ".server.lang",
				};
				const warningsWith = async (syncRules: readonly object[]) =>
					(await route({ project: { tree: {}, syncRules } }))
						.unwrap()
						.warnings.filter(
							({ code }) => code === "route.scriptSuffixBeforeAt"
						);

				it("should propose the name a rule reads as the script", async () => {
					await write("src/Boot/Start.server@server.lang");

					expect(
						await warningsWith([serverRule, moduleRule])
					).toMatchObject([
						{
							fixes: [
								{
									rename: {
										from: abs(
											"src/Boot/Start.server@server.lang"
										),
										to: abs("src/Boot/Start.server.lang"),
									},
								},
							],
						},
					]);
				});

				it("should not warn when no rule would read that name as the script", async () => {
					await write("src/Boot/Start.server@server.lang");

					expect(await warningsWith([moduleRule])).toEqual([]);
				});
			});

			it("should read the suffix as the route key it spells when the key is capitalised", async () => {
				await write("src/Boot/Start.server@Server.luau");

				const warnings = (
					await route({
						routes: {
							Server: "ServerScriptService",
							"*": "ReplicatedStorage",
						},
					})
				)
					.unwrap()
					.warnings.filter(
						({ code }) => code === "route.scriptSuffixBeforeAt"
					);

				expect(warnings[0].fixes).toEqual([
					{
						rename: {
							from: abs("src/Boot/Start.server@Server.luau"),
							to: abs("src/Boot/Start.server.luau"),
						},
					},
				]);
			});
		});

		describe("an instance named with a leading $", () => {
			const reserved = async () =>
				(await route())
					.unwrap()
					.warnings.filter(
						({ code }) => code === "tree.reservedName"
					);

			it("should warn of a file Rojo would key with a $, and propose the name without it", async () => {
				await write("src/$Config.luau", "src/Fine.luau");

				expect(await reserved()).toMatchObject([
					{
						resource: abs("src/$Config.luau"),
						message: expect.stringContaining(
							'"ReplicatedStorage/shared/$Config"'
						),
						fixes: [
							{
								rename: {
									from: abs("src/$Config.luau"),
									to: abs("src/Config.luau"),
								},
							},
						],
					},
				]);
			});

			it("should warn once of a folder a project key names, with no rename to propose", async () => {
				await write(
					"src/Fine.luau",
					"src/$Kit/A.luau",
					"src/$Kit/B.luau"
				);

				const warnings = await reserved();

				expect(warnings).toHaveLength(1);
				expect(warnings[0].resource).toEqual(abs("src/$Kit/A.luau"));
				expect(warnings[0].fixes ?? []).toEqual([]);
			});

			it("should leave a key the config names to the config's own warning, not blame the files routed into it", async () => {
				await write("src/A.luau");

				const warnings = (
					await route({
						routes: { "*": "ReplicatedStorage/$Kit" },
						project: {
							tree: {
								$className: "DataModel",
								ReplicatedStorage: {
									$Kit: { $className: "Folder" },
								},
							},
						},
					})
				)
					.unwrap()
					.warnings.filter(
						({ code }) => code === "tree.reservedName"
					);

				expect(warnings).toEqual([]);
			});

			it("should blame no file for an empty folder keyed with a $", async () => {
				await write("src/Fine.luau");
				await fs.createDirectory(abs("src/$Empty"));

				expect(await reserved()).toEqual([]);
			});

			it("should propose no rename for a file named only $", async () => {
				await write("src/$", "src/Fine.luau");

				const warnings = (
					await route({
						project: {
							tree: { $className: "DataModel" },
							syncRules: [{ pattern: "*", use: "text" }],
						},
					})
				)
					.unwrap()
					.warnings.filter(
						({ code }) => code === "tree.reservedName"
					);

				expect(warnings).toMatchObject([
					{
						resource: abs("src/$"),
						message: expect.stringContaining("Rename the file"),
					},
				]);
				expect(warnings[0].fixes ?? []).toEqual([]);
			});

			it("should propose no rename for a nested project whose name has the $", async () => {
				await fs.writeFile(
					abs("src/Kit.project.json"),
					JSON.stringify({
						name: "$Kit",
						tree: { $className: "Folder" },
					})
				);

				const warnings = await reserved();

				expect(warnings).toMatchObject([
					{
						resource: abs("src/Kit.project.json"),
						message: expect.stringContaining(
							'"ReplicatedStorage/shared/$Kit" on every build. Rename the file'
						),
					},
				]);
				expect(warnings[0].fixes ?? []).toEqual([]);
			});

			it("should leave a $ inside a name, and a file Rojo reads from a folder it was given whole, alone", async () => {
				await write("src/Cost$.luau", "src/Kit/$Inner.luau");

				expect(await reserved()).toEqual([]);
			});
		});

		describe("two init files of one folder", () => {
			it("should say to remove one when both become the folder's instance", async () => {
				await write("src/Foo/init.luau", "src/Foo/init.lua");

				expect(
					(await route())
						.unwrap()
						.warnings.filter(
							({ code }) => code === "tree.instanceClash"
						)
				).toMatchObject([
					{
						resource: abs("src/Foo/init.lua"),
						message: expect.stringMatching(/Remove one of them\.$/),
					},
				]);
			});

			it("should say to remove one when an @ sends the other to the same place", async () => {
				await write("src/Foo/init.luau", "src/Foo/init@Shared.luau");

				const result = await route({
					routes: { ...ROUTES, Shared: "ReplicatedStorage/shared" },
				});

				expect(
					result.isErr() && result.error.diagnostics
				).toMatchObject([
					{
						code: "tree.instanceClash",
						message: expect.stringMatching(/Remove one of them\.$/),
					},
				]);
			});
		});

		describe("a folder that shares its instance with a model", () => {
			it("should name the meta beside the model by its whole file name", async () => {
				await write("src/Foo.rbxm", "src/Foo/Bar.luau");
				await fs.writeFile(
					abs("src/Foo/init.meta.json"),
					JSON.stringify({ className: "Folder" })
				);

				expect(
					(await route())
						.unwrap()
						.warnings.filter(
							({ code }) => code === "meta.sharedWithScript"
						)
				).toMatchObject([
					{
						message: expect.stringContaining(
							"Put it in Foo.rbxm.meta.json beside the script"
						),
					},
				]);
			});
		});

		describe("a script that other files' instances land in", () => {
			const clashes = async () =>
				(await route())
					.unwrap()
					.warnings.filter(
						({ code }) => code === "tree.instanceClash"
					);

			it("should warn of a loose file a feature's folder lands in, naming both", async () => {
				await write(
					"src/server/Inv.luau",
					"src/Inv/server/A.luau",
					"src/Inv/server/B.luau"
				);

				expect(await clashes()).toEqual([
					{
						severity: DiagnosticSeverity.Warning,
						code: "tree.instanceClash",
						resource: abs("src/server/Inv.luau"),
						message: `becomes "ServerScriptService/Inv", and ${abs("src/Inv/server/A.luau")} lands inside it as a child. Rename one of them to keep them apart.`,
						related: [
							{
								resource: abs("src/Inv/server/A.luau"),
								message:
									'becomes a child of "ServerScriptService/Inv"',
							},
						],
					},
				]);
			});

			it("should warn of a hoisted file that takes a feature's name", async () => {
				await write(
					"src/Inv/server/^Shop.luau",
					"src/Shop/server/S.luau"
				);

				expect(await clashes()).toMatchObject([
					{
						resource: abs("src/Inv/server/^Shop.luau"),
						related: [{ resource: abs("src/Shop/server/S.luau") }],
					},
				]);
			});

			it("should leave an init script alone when its folder is reached through a routing folder", async () => {
				await write(
					"src/Shop/server/init.luau",
					"src/Shop/Ui@server.luau"
				);

				expect(await clashes()).toEqual([]);
			});

			it("should leave an init script alone when its folder sits in an invisible folder", async () => {
				await write(
					"src/Inv/(parts)/init.luau",
					"src/Inv/Weapons.luau"
				);

				expect(await clashes()).toEqual([]);
			});

			it("should leave an init script alone when the same folder in another source path adds a child", async () => {
				await write("src/Feat/init.luau", "dev/Feat/Child.luau");

				const { warnings } = (
					await route({}, [abs("src"), abs("dev")])
				).unwrap();

				expect(
					warnings.filter(({ code }) => code === "tree.instanceClash")
				).toEqual([]);
			});

			it("should leave a script beside a folder of its name alone", async () => {
				await write(
					"src/Inv/server/Dup.luau",
					"src/Inv/server/Dup/C.luau",
					"src/Inv/server/Dup/Deep/D.luau"
				);

				expect(await clashes()).toEqual([]);
			});
		});

		describe("names that fail on some system", () => {
			const named = async (code: string) =>
				(await route())
					.unwrap()
					.warnings.filter((warning) => warning.code === code);

			it("should warn of a file with no name before its suffix", async () => {
				await write("src/.server.luau", "src/Fine.luau");

				expect(await named("scan.emptyName")).toMatchObject([
					{
						resource: abs("src/.server.luau"),
						message: expect.stringContaining(
							"has no name before its suffix"
						),
					},
				]);
			});

			it.each([
				["src/Bad:Name.luau", '":"'],
				["src/What?.luau", '"?"'],
				["src/con.luau", "Windows device"],
			])("should warn of %s", async (file, reason) => {
				await write(file);

				expect(await named("scan.portableName")).toMatchObject([
					{
						resource: abs(file),
						message: expect.stringContaining(reason),
					},
				]);
			});

			it("should warn of a folder whose name ends in a dot, and not of a file whose stem does", async () => {
				await write("src/Trail./Fine.luau", "src/trail..luau");

				expect(await named("scan.portableName")).toMatchObject([
					{
						resource: abs("src/Trail."),
						message: expect.stringContaining("space or a dot"),
					},
				]);
			});

			it("should warn of a folder whose name Windows cannot create", async () => {
				await write("src/aux/Fine.luau");

				expect(await named("scan.portableName")).toMatchObject([
					{ resource: abs("src/aux") },
				]);
			});

			it("should warn of two names that differ only in letter case, naming both", async () => {
				await write("src/Foo.luau", "src/foo.luau");

				expect(
					(await named("scan.portableName")).map(
						({ resource }) => resource
					)
				).toEqual([abs("src/Foo.luau"), abs("src/foo.luau")]);
			});

			it("should warn of a meta file and a marker whose names Windows cannot hold", async () => {
				await write(
					"src/Foo?.meta.json",
					"src/@odd:name",
					"src/Foo.luau"
				);

				expect(
					(await named("scan.portableName")).map(
						({ resource }) => resource
					)
				).toEqual([abs("src/@odd:name"), abs("src/Foo?.meta.json")]);
			});

			it("should say a name left out of the game must be renamed to put it there", async () => {
				const index = new Listing(
					new Map([
						[
							toPosix(abs("src")),
							new Map([
								["Fine.luau", FileType.File],
								["a\\b.luau", FileType.File],
							]),
						],
					])
				);

				const prepared = preparedOf(
					await pipelineOf(fs, index).run(
						configOf({ routes: ROUTES, sourcePaths: [abs("src")] })
					)
				);

				expect(
					prepared
						.unwrap()
						.findings.warnings.filter(
							({ code }) => code === "scan.portableName"
						)
				).toMatchObject([
					{
						message: expect.stringMatching(
							/Rename it to put it in the game\.$/
						),
					},
				]);
			});

			it("should leave a name that is fine alone", async () => {
				await write("src/Save.server.luau", "src/My-Lib/Util.luau");

				expect(await named("scan.portableName")).toEqual([]);
			});
		});

		describe("server code that ships to clients", () => {
			const shipped = async () =>
				(await route())
					.unwrap()
					.warnings.filter(
						({ code }) => code === "route.serverCodeShipped"
					);

			const resources = async () =>
				(await shipped()).map(({ resource }) => resource);

			it("should warn at each file, naming the instance, the route that governs it and the marker that keeps it", async () => {
				await write(
					"src/ReplicatedFirst/server/Datastore.luau",
					"src/ReplicatedFirst/(server)/Save.luau",
					"src/server/Net/Fine.luau"
				);

				expect(await shipped()).toEqual([
					expect.objectContaining({
						severity: DiagnosticSeverity.Warning,
						resource: abs("src/ReplicatedFirst/(server)/Save.luau"),
						message:
							'ships to clients as ReplicatedFirst/Save: move it out of the "ReplicatedFirst" route\'s files if it\'s server code, or keep it there with a "@ReplicatedFirst" marker file in its folder',
					}),
					expect.objectContaining({
						resource: abs(
							"src/ReplicatedFirst/server/Datastore.luau"
						),
					}),
				]);
			});

			it("should leave a file named like a server route to its name, since a module may be named Server on purpose", async () => {
				await write(
					"src/Bank/server.luau",
					"src/Till/SERVER.luau",
					"src/Net/Server.luau"
				);

				expect(await shipped()).toEqual([]);
			});

			it("should warn for a data file and a model in the folder", async () => {
				await write(
					"src/ReplicatedFirst/server/Config.json",
					"src/ReplicatedFirst/server/Rig.rbxm"
				);

				expect(await shipped()).toHaveLength(2);
			});

			it("should not warn about files a sign restating the governing route covers, at or below the folder", async () => {
				await write(
					"src/ReplicatedFirst/server/@ReplicatedFirst",
					"src/ReplicatedFirst/server/Secret.luau",
					"src/ReplicatedFirst/server/Deep/More.luau",
					"src/ReplicatedFirst/(server)/@ReplicatedFirst",
					"src/ReplicatedFirst/(server)/Hidden.luau",
					"src/ReplicatedFirst/Net/server/Inner@ReplicatedFirst/Ok.luau",
					"src/ReplicatedFirst/Net/server/Kept@ReplicatedFirst.luau",
					"src/ReplicatedFirst/Net/server/Other.luau"
				);

				expect(await resources()).toEqual([
					abs("src/ReplicatedFirst/Net/server/Other.luau"),
				]);
			});

			it("should name the marker of the route that governs each file", async () => {
				await write(
					"src/ReplicatedFirst/server/A.luau",
					"src/client/server/B.luau"
				);

				const messages = (await shipped()).map(
					({ message }) => message
				);

				expect(messages).toEqual([
					expect.stringContaining('a "@ReplicatedFirst" marker file'),
					expect.stringContaining('a "@client" marker file'),
				]);
			});

			it("should not warn about files a marker in the folder routes itself, which keeps them there on purpose", async () => {
				await write(
					"src/Net/SERVER/@ReplicatedFirst",
					"src/Net/SERVER/Remote.luau"
				);

				expect(await shipped()).toEqual([]);
			});

			it("should still warn about a server folder below the one a marker covers", async () => {
				await write(
					"src/ReplicatedFirst/server/@ReplicatedFirst",
					"src/ReplicatedFirst/server/Deep/server/Leak.luau"
				);

				expect(await resources()).toEqual([
					abs("src/ReplicatedFirst/server/Deep/server/Leak.luau"),
				]);
			});

			it("should not warn when the governing route is server-only too", async () => {
				await write("src/server/Net/client/Save.luau");

				expect(await shipped()).toEqual([]);
			});

			it("should not warn about a Script, whose source stays on the server", async () => {
				await write("src/ReplicatedFirst/server/Boot.server.luau");

				expect(await shipped()).toEqual([]);
			});

			it("should not warn about a route that targets a replicating service", async () => {
				await write("src/ReplicatedFirst/client/Hud.luau");

				expect(await shipped()).toEqual([]);
			});
		});
	});
});
