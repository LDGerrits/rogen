import { DiagnosticSeverity } from "../../../platform/diagnostics/diagnostic.js";
import { MemoryFileSystemService } from "../../../platform/file-system/memory-file-system-service.js";
import { ResolvedConfigSpec } from "../../config/__tests__/mock-config-service.js";
import { RojoNode } from "../../rojo/rojo-project.js";
import { SyncTool } from "../../toolchain/toolchain.js";
import {
	FOLDER,
	abs,
	assembleFilesOf,
	assembleResultOf,
	optional,
	writeFiles,
} from "./fixtures.js";

describe("TreeAssembler", () => {
	describe("tree", () => {
		let fs: MemoryFileSystemService;

		const write = (...paths: string[]) => writeFiles(fs, ...paths);

		const assemble = (
			overrides: ResolvedConfigSpec = {},
			extraTools: readonly SyncTool[] = []
		) => assembleFilesOf(fs, overrides, extraTools);

		const assembleResult = (overrides: ResolvedConfigSpec = {}) =>
			assembleResultOf(fs, overrides);

		const storageOf = async (overrides: ResolvedConfigSpec = {}) =>
			(await assemble(overrides)).projectFile.tree
				.ReplicatedStorage as RojoNode;

		beforeEach(() => {
			fs = new MemoryFileSystemService();
		});

		describe("tree", () => {
			it("should start from a bare DataModel without a name when the config sets none", async () => {
				const { projectFile: value } = await assemble({
					name: "game",
				});

				expect(value).toEqual({ tree: { $className: "DataModel" } });
			});

			it("should keep the config's other fields and nodes", async () => {
				const project = {
					name: "game",
					servePort: 34872,
					tree: {
						$className: "DataModel",
						Workspace: { $className: "Workspace" },
					},
				};

				const { projectFile: value } = await assemble({ project });

				expect(value).toEqual({
					name: "game",
					servePort: 34872,
					tree: {
						$className: "DataModel",
						Workspace: { $className: "Workspace" },
					},
				});
			});

			it("should merge generated children under a tree service that has its own $path", async () => {
				await write("src/Foo.luau");
				const project = {
					tree: {
						$className: "DataModel",
						ReplicatedStorage: { $path: "shared" },
					},
				};

				const storage = await storageOf({ project });

				expect(storage).toEqual({
					$path: "shared",
					Foo: { $path: optional("src/Foo.luau") },
				});
			});

			it("should keep a tree $path as written and never move it under the compiled path", async () => {
				await write("src/Foo.ts");
				const project = {
					tree: {
						$className: "DataModel",
						ReplicatedStorage: {
							Packages: { $path: "Packages" },
							Vendor: { $path: optional("vendor") },
						},
					},
				};

				const storage = await storageOf({
					project,
					compiledPath: abs("dist"),
				});

				expect(storage.Packages).toEqual({ $path: "Packages" });
				expect(storage.Vendor).toEqual({ $path: optional("vendor") });
			});

			it("should keep a tree $path written with a leading dot as written", async () => {
				const project = {
					tree: {
						$className: "DataModel",
						ReplicatedStorage: {
							Packages: { $path: "./Packages" },
						},
					},
				};

				const storage = await storageOf({ project });

				expect(storage.Packages).toEqual({ $path: "./Packages" });
			});

			it("should merge files under a tree $path that a route targets", async () => {
				await write("src/A.luau", "src/B.luau");
				const project = {
					tree: {
						$className: "DataModel",
						ReplicatedStorage: { Vendor: { $path: "vendor" } },
					},
				};

				const { projectFile: value, warnings } = await assemble({
					routes: { "*": "ReplicatedStorage/Vendor" },
					project,
				});

				expect(
					(value.tree.ReplicatedStorage as RojoNode).Vendor
				).toEqual({
					$path: "vendor",
					A: { $path: optional("src/A.luau") },
					B: { $path: optional("src/B.luau") },
				});
				expect(warnings).toEqual([]);
			});

			it("should keep the tree's node and warn when a generated instance clashes", async () => {
				await write("src/Packages/A.luau", "src/Packages/B.luau");
				const project = {
					tree: {
						$className: "DataModel",
						ReplicatedStorage: { Packages: { $path: "Packages" } },
					},
				};

				const { projectFile: value, warnings } = await assemble({
					project,
				});

				expect(
					(value.tree.ReplicatedStorage as RojoNode).Packages
				).toEqual({ $path: "Packages" });
				expect(warnings).toEqual([
					{
						severity: DiagnosticSeverity.Warning,
						code: "tree.nodeClash",
						resource: abs("src/Packages"),
						message:
							'the tree defines "ReplicatedStorage/Packages" too, so its node is kept and this folder is left out. Rename one of them to keep both.',
					},
				]);
			});

			it("should blame only the routing folder whose files the tree's node displaces", async () => {
				await write(
					"src/Shop/server/S.luau",
					"src/Shop/client/C.luau",
					"src/Shop/Prices.luau"
				);
				const project = {
					tree: {
						$className: "DataModel",
						ServerScriptService: { Shop: { $path: "lib" } },
					},
				};

				const { warnings } = await assemble({
					project,
					routes: {
						server: "ServerScriptService",
						client: "StarterPlayer/StarterPlayerScripts",
						"*": "ReplicatedStorage/Shared",
					},
				});

				expect(warnings.map(({ resource }) => resource)).toEqual([
					abs("src/Shop/server"),
				]);
			});
		});

		describe("a node that displaces files routed by an @ marker", () => {
			it("should name the file or the @ folder, not the folder they sit in", async () => {
				await write(
					"src/Shop/Prices.luau",
					"src/Shop/X@server.luau",
					"src/Shop/@server/Y.luau"
				);
				const project = {
					tree: {
						$className: "DataModel",
						ServerScriptService: { Shop: { $path: "lib" } },
					},
				};

				const { warnings } = await assemble({
					project,
					routes: {
						server: "ServerScriptService",
						"*": "ReplicatedStorage/Shared",
					},
				});

				expect(
					warnings.map(({ resource, message }) => [
						resource,
						message.includes("this file"),
					])
				).toEqual([
					[abs("src/Shop/@server"), false],
					[abs("src/Shop/X@server.luau"), true],
				]);
			});
		});

		describe("paths", () => {
			it("should emit generated $paths in the optional form, relative to the config's folder", async () => {
				await write("src/Foo.luau");

				const storage = await storageOf();

				expect(storage.Foo).toEqual({
					$path: optional("src/Foo.luau"),
				});
			});

			it("should emit generated $paths relative to the folder of a config that sits above its sources", async () => {
				await writeFiles(fs, "place/src/Foo.luau");

				const storage = await storageOf({
					file: abs("place/default.rogen.json"),
					sourcePaths: [abs("place/src")],
				});

				expect(storage.Foo).toEqual({
					$path: optional("src/Foo.luau"),
				});
			});

			it("should apply the compiled-path rule when a compiled path is set", async () => {
				await write("src/Foo.ts", "src/Bar.luau");

				const storage = await storageOf({ compiledPath: abs("dist") });

				expect(storage).toMatchObject({
					Foo: { $path: optional("dist/Foo.luau") },
					Bar: { $path: optional("dist/Bar.luau") },
				});
			});

			it("should create a service node for each service and folders below it", async () => {
				await write("src/Combat.luau");

				const { projectFile: value } = await assemble({
					routes: { "*": "ServerScriptService/server" },
				});

				expect(value.tree.ServerScriptService).toEqual({
					server: {
						...FOLDER,
						Combat: { $path: optional("src/Combat.luau") },
					},
				});
			});

			it("should leave StarterPlayer's script containers to the class Rojo infers", async () => {
				await write("src/Hud.client.luau");

				const { projectFile: value } = await assemble({
					routes: { "*": "StarterPlayer/StarterPlayerScripts" },
				});

				expect(value.tree.StarterPlayer).toEqual({
					StarterPlayerScripts: {
						Hud: { $path: optional("src/Hud.client.luau") },
					},
				});
			});
		});

		describe("client scripts in player scripts", () => {
			const PLAYER = "StarterPlayer/StarterPlayerScripts";

			const assembleWith = async (
				files: string[],
				routes: Record<string, string>,
				emitLegacyScripts?: boolean,
				syncRules?: object[]
			) => {
				await write(...files);
				return assemble({
					routes,
					project: {
						tree: { $className: "DataModel" },
						...(emitLegacyScripts !== undefined && {
							emitLegacyScripts,
						}),
						...(syncRules && { syncRules }),
					},
				});
			};

			const warned = (
				warnings: readonly { code: string; resource?: string }[]
			) =>
				warnings
					.filter(({ code }) => code === "tree.runContextTarget")
					.map(({ resource }) => resource);

			it.each([
				"StarterPlayer/StarterPlayerScripts",
				"StarterPlayer/StarterCharacterScripts",
				"StarterPlayer/StarterPlayerScripts/Ui",
			])(
				"should warn of each client script a route puts in %s, and write no rule",
				async (target) => {
					const { projectFile, warnings } = await assembleWith(
						[
							"src/Hud.client.luau",
							"src/Panel/init.client.luau",
							"src/Save.server.luau",
						],
						{ "*": "ReplicatedStorage", client: target },
						false
					);

					expect(warned(warnings)).toEqual([
						abs("src/Hud.client.luau"),
						abs("src/Panel/init.client.luau"),
					]);
					expect(projectFile.syncRules).toBeUndefined();
					expect(projectFile.emitLegacyScripts).toBe(false);
				}
			);

			it("should say in the warning itself why the script runs twice and what to do", async () => {
				const { warnings } = await assembleWith(
					["src/Hud.client.luau"],
					{ client: PLAYER },
					false
				);

				expect(
					warnings.find(
						({ code }) => code === "tree.runContextTarget"
					)?.message
				).toBe(
					"lands in StarterPlayerScripts, where emitLegacyScripts: false makes it a Script with RunContext Client, which runs twice. Route it to ReplicatedStorage, or remove emitLegacyScripts from the config."
				);
			});

			it("should not warn of a client script that lands elsewhere", async () => {
				const { warnings } = await assembleWith(
					["src/Hud.client.luau"],
					{ "*": "ReplicatedStorage" },
					false
				);

				expect(warned(warnings)).toEqual([]);
			});

			it.each([undefined, true])(
				"should not warn when emitLegacyScripts is %s",
				async (emitLegacyScripts) => {
					const { warnings } = await assembleWith(
						["src/Hud.client.luau"],
						{ client: PLAYER },
						emitLegacyScripts
					);

					expect(warned(warnings)).toEqual([]);
				}
			);

			it.each([
				["src/Hud.meta.json", "src/Panel/init.client.luau"],
				["src/Panel/init.meta.json", "src/Hud.client.luau"],
			])(
				"should not warn of a client script whose meta %s sets a RunContext",
				async (meta, other) => {
					await write(
						"src/Hud.client.luau",
						"src/Panel/init.client.luau"
					);
					await fs.writeFile(
						abs(meta),
						JSON.stringify({ properties: { RunContext: "Client" } })
					);

					const { warnings } = await assembleWith(
						[],
						{ client: PLAYER },
						false
					);

					expect(warned(warnings)).toEqual([abs(other)]);
				}
			);

			it("should warn of a script the project's clientScript rule takes", async () => {
				const { warnings } = await assembleWith(
					["src/Hud.lang"],
					{ "*": PLAYER },
					false,
					[
						{
							pattern: "src/*.lang",
							use: "clientScript",
							suffix: ".lang",
						},
					]
				);

				expect(warned(warnings)).toEqual([abs("src/Hud.lang")]);
			});

			it.each(["legacyClientScript", "runContextClientScript"])(
				"should leave a script a %s rule of the project takes to that rule",
				async (use) => {
					const rule = {
						pattern: "src/*.client.luau",
						use,
						suffix: ".client.luau",
					};

					const { warnings, projectFile } = await assembleWith(
						["src/Hud.client.luau"],
						{ client: PLAYER },
						false,
						[rule]
					);

					expect(warned(warnings)).toEqual([]);
					expect(projectFile.syncRules).toEqual([rule]);
				}
			);
		});

		describe("tree nodes", () => {
			it("should not collapse a directory onto a tree container, so its children merge", async () => {
				await write("src/Inventory/Save.luau");
				const project = {
					tree: {
						$className: "DataModel",
						ReplicatedStorage: {
							Inventory: {
								$className: "Folder",
								Extra: { $path: "extra" },
							},
						},
					},
				};

				const { projectFile: value, warnings } = await assemble({
					project,
				});

				expect(warnings).toEqual([]);
				expect(
					(value.tree.ReplicatedStorage as RojoNode).Inventory
				).toEqual({
					$className: "Folder",
					Extra: { $path: "extra" },
					Save: { $path: optional("src/Inventory/Save.luau") },
				});
			});

			it("should never collapse over a tree $path, whatever the directory holds", async () => {
				await write("src/Packages/A.luau", "src/Packages/B.luau");
				const project = {
					tree: {
						$className: "DataModel",
						ReplicatedStorage: {
							Packages: { $path: optional("Packages") },
						},
					},
				};

				const storage = await storageOf({ project });

				expect(storage.Packages).toEqual({
					$path: optional("Packages"),
				});
			});
		});

		describe("generated folders", () => {
			it("should give every folder Rogen creates a Folder class and $ignoreUnknownInstances false", async () => {
				await write("src/A/Other.luau", "src/A/B/(x)/C.luau");

				const storage = await storageOf({
					routes: { "*": "ReplicatedStorage/shared" },
				});

				const shared = storage.shared as RojoNode;
				expect(shared).toMatchObject(FOLDER);
				expect(shared.A).toMatchObject(FOLDER);
			});

			it("should leave tree nodes as written", async () => {
				await write("src/Foo.luau");
				const project = {
					tree: {
						$className: "DataModel",
						ReplicatedStorage: { shared: { $className: "Folder" } },
					},
				};

				const storage = await storageOf({
					project,
					routes: { "*": "ReplicatedStorage/shared" },
				});

				expect(storage.shared).toEqual({
					$className: "Folder",
					Foo: { $path: optional("src/Foo.luau") },
				});
			});

			it("should give a classless tree node on a route target the Folder class, though no file lands in it", async () => {
				await write("src/Foo.luau");
				const project = {
					tree: {
						$className: "DataModel",
						ReplicatedStorage: {
							shared: { $attributes: { Fz: 1 } },
						},
					},
				};

				const storage = await storageOf({
					project,
					routes: {
						shared: "ReplicatedStorage/shared",
						"*": "ServerScriptService",
					},
				});

				expect(storage.shared).toMatchObject({
					$className: "Folder",
					$attributes: { Fz: 1 },
				});
			});

			it("should not add a node for a route target the tree does not have", async () => {
				await write("src/Foo.luau");

				const { projectFile } = await assemble({
					routes: {
						server: "ServerScriptService",
						"*": "ReplicatedStorage",
					},
				});

				expect(projectFile.tree.ServerScriptService).toBeUndefined();
			});

			it("should place a folder that holds only a .gitkeep as an empty Folder, as Rojo builds it", async () => {
				await write(
					"src/Inventory/Server/.gitkeep",
					"src/Inventory/Shared/Types.luau"
				);

				const { projectFile } = await assemble({
					routes: {
						Server: "ServerScriptService",
						"*": "ReplicatedStorage",
					},
				});

				expect(
					(projectFile.tree.ServerScriptService as RojoNode).Inventory
				).toEqual(FOLDER);
			});

			it("should place a folder that holds only its route marker and a .gitkeep as an empty Folder", async () => {
				await write(
					"src/Inventory/@Server",
					"src/Inventory/.gitkeep",
					"src/Shared/Types.luau"
				);

				const { projectFile } = await assemble({
					routes: {
						Server: "ServerScriptService",
						"*": "ReplicatedStorage",
					},
				});

				expect(
					(projectFile.tree.ServerScriptService as RojoNode).Inventory
				).toEqual(FOLDER);
			});

			it("should place a folder whose files the globs all ignore as an empty Folder, as Rojo builds it", async () => {
				await write("src/Mocks/Http.luau", "src/A.luau");

				const storage = await storageOf({
					ignored: [abs("src/Mocks/**")],
				});

				expect(storage.Mocks).toEqual(FOLDER);
			});

			it("should place an empty folder as an empty Folder under the route its parents name", async () => {
				await write("src/Combat/Hit.luau");
				await fs.createDirectory(abs("src/Combat/Effects"));

				const storage = await storageOf();

				expect(storage.Combat).toEqual({
					...FOLDER,
					Effects: FOLDER,
					Hit: { $path: optional("src/Combat/Hit.luau") },
				});
			});
		});

		describe("data files", () => {
			it("should place a standalone data file as its own instance", async () => {
				await write("src/Items.json", "src/Foo.luau");

				const { projectFile: value, warnings } = await assemble();

				expect(value.tree.ReplicatedStorage).toEqual({
					Foo: { $path: optional("src/Foo.luau") },
					Items: { $path: optional("src/Items.json") },
				});
				expect(warnings).toEqual([]);
			});

			it("should place a nested project file without collapsing its directory", async () => {
				await write(
					"src/Inventory/Save.luau",
					"src/Inventory/Outer.project.json"
				);

				const storage = await storageOf();

				expect(storage.Inventory).toEqual({
					$className: "Folder",
					$ignoreUnknownInstances: false,
					Save: { $path: optional("src/Inventory/Save.luau") },
					Outer: {
						$path: optional("src/Inventory/Outer.project.json"),
					},
				});
			});

			it("should name a .model.json file without the .model", async () => {
				await write("src/Gun.model.json", "src/Foo.luau");

				const storage = await storageOf();

				expect(storage.Gun).toEqual({
					$path: optional("src/Gun.model.json"),
				});
			});
		});

		describe("a name that is a field of a Rojo node", () => {
			it.each(["$className", "$path"])(
				"should refuse a file whose instance is %s where the project file must name it",
				async (field) => {
					await write(
						`src/Trade/${field}.luau`,
						"src/Trade/Other@server.luau"
					);

					const result = await assembleResult({
						routes: {
							server: "ServerScriptService",
							"*": "ReplicatedStorage",
						},
					});

					expect(
						result.isErr() ? result.error.diagnostics : []
					).toMatchObject([
						{
							code: "tree.reservedName",
							resource: abs(`src/Trade/${field}.luau`),
							message: expect.stringContaining(`"${field}"`),
						},
					]);
				}
			);

			it("should refuse a folder named for a field that holds files in a service", async () => {
				await write("src/$id/Save.server.luau", "src/Other.luau");
				await fs.createDirectory(abs("src/$properties/server"));

				const result = await assembleResult({
					routes: {
						server: "ServerScriptService",
						"*": "ReplicatedStorage",
					},
				});

				expect(
					result.isErr()
						? result.error.diagnostics.map(
								({ resource }) => resource
							)
						: []
				).toEqual([
					abs("src/$id/Save.server.luau"),
					abs("src/$properties/server"),
				]);
			});

			it("should accept such a name in a folder Rojo reads whole", async () => {
				await write(
					"src/Trade/$className.luau",
					"src/Trade/Other.luau"
				);

				const { projectFile: value } = await assemble({
					routes: { "*": "ReplicatedStorage" },
				});

				expect(
					(value.tree.ReplicatedStorage as RojoNode).Trade
				).toEqual({ $path: optional("src/Trade") });
			});
		});

		describe("init scripts", () => {
			const SPLIT = {
				server: "ServerScriptService",
				client: "StarterPlayer/StarterPlayerScripts",
				"*": "ReplicatedStorage",
			};

			it("should make a folder, not the init script, on the side of a routing folder left empty", async () => {
				await write(
					"src/Net/init.luau",
					"src/Net/client/Listener.luau"
				);
				await fs.createDirectory(abs("src/Net/server"));

				const { projectFile: value } = await assemble({
					routes: SPLIT,
				});

				expect(value.tree.ServerScriptService).toEqual({
					Net: {
						$className: "Folder",
						$ignoreUnknownInstances: false,
					},
				});
			});

			it("should point an init script's node at its directory, keep what sits beside it out of that read, and make its folder plain on the other sides", async () => {
				await write(
					"src/Net/init.luau",
					"src/Net/Types.luau",
					"src/Net/server/Remote.luau",
					"src/Net/client/Listener.luau"
				);
				await fs.writeFile(
					abs("src/Net/init.meta.json"),
					JSON.stringify({ attributes: { Remote: true } })
				);

				const { projectFile: value } = await assemble({
					routes: SPLIT,
				});

				expect(value.tree.ReplicatedStorage).toEqual({
					Net: {
						$path: optional("src/Net"),
						Types: { $path: optional("src/Net/Types.luau") },
					},
				});
				expect(value.tree.ServerScriptService).toEqual({
					Net: {
						$path: optional("src/Net/server"),
						$attributes: { Remote: true },
					},
				});
				expect([...(value.globIgnorePaths ?? [])].sort()).toEqual([
					"src/Net/Types.luau",
					"src/Net/client",
					"src/Net/server",
				]);
			});

			it("should point at the directory roblox-ts writes an index script's init into", async () => {
				await write("src/Lib/index.ts", "src/Lib/server/Api.ts");

				const { projectFile: value } = await assemble({
					routes: SPLIT,
					compiledPath: abs("out"),
				});

				expect((value.tree.ReplicatedStorage as RojoNode).Lib).toEqual({
					$path: optional("out/Lib"),
				});
				expect(
					(value.tree.ServerScriptService as RojoNode).Lib
				).toEqual({ $path: optional("out/Lib/server") });
				expect(value.globIgnorePaths).toEqual(["out/Lib/server"]);
			});

			it("should point at a folder named like a file for an index script inside it", async () => {
				await write("src/Lib.ts/index.ts", "src/Lib.ts/server/Api.ts");

				const { projectFile: value } = await assemble({
					routes: SPLIT,
					compiledPath: abs("out"),
				});

				expect(
					(value.tree.ReplicatedStorage as RojoNode)["Lib.ts"]
				).toEqual({ $path: optional("out/Lib.ts") });
				expect(value.globIgnorePaths).toEqual(["out/Lib.ts/server"]);
			});

			it("should keep a folder named like a file out of an init script's children under its own name", async () => {
				await write("src/Lib/index.ts", "src/Lib/net.ts/server/Api.ts");

				const { projectFile: value } = await assemble({
					routes: SPLIT,
					compiledPath: abs("out"),
				});

				expect(value.globIgnorePaths).toEqual(["out/Lib/net.ts"]);
			});

			it("should keep a folder named like a file a tool only reads out of an init script's children", async () => {
				await write(
					"src/Lib/index.ts",
					"src/Lib/types.d.ts/server/Api.ts"
				);

				const { projectFile: value } = await assemble({
					routes: SPLIT,
					compiledPath: abs("out"),
				});

				expect(value.globIgnorePaths).toEqual(["out/Lib/types.d.ts"]);
			});
		});
	});
});
