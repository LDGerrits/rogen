import { withRobloxTs } from "../../toolchain/__tests__/workspaces.js";
import { WorkspaceSpec } from "./init-fixtures.js";
import {
	LUAU_ROUTES,
	ProjectSpec,
	luau,
	withPackages,
	mounts,
	lifting,
	plan,
	treeOf,
	configOf,
} from "./project-setup-fixtures.js";

describe("TreePlan", () => {
	describe("tree", () => {
		it("should write a DataModel that mounts the packages when mounts were detected", async () => {
			const config = configOf(
				await plan({ workspace: { ...luau, ...withPackages } })
			);

			expect(config.tree).toEqual({ $className: "DataModel", ...mounts });
		});

		it("should write a bare DataModel when nothing was mounted", async () => {
			expect(configOf(await plan()).tree).toEqual({
				$className: "DataModel",
			});
		});

		const lift = (content: string | object, spec: ProjectSpec = {}) =>
			plan(lifting(content, spec));

		it("should lift the name, tree and other Rojo keys of a hand-written project file", async () => {
			const files = await lift({
				$schema: "https://example.com/project.json",
				name: "mine",
				tree: { $className: "DataModel", Workspace: { Map: {} } },
				servePort: 34872,
				globIgnorePaths: ["**/*.spec.luau"],
			});

			expect(configOf(files)).toEqual({
				name: "mine",
				tree: { $className: "DataModel", Workspace: { Map: {} } },
				servePort: 34872,
				globIgnorePaths: ["**/*.spec.luau"],
				sourcePaths: ["src"],
				routes: LUAU_ROUTES,
			});
			expect(files.notes).toEqual([
				"Lifting default.project.json into default.rogen.json, since Rogen replaces default.project.json on every write.",
			]);
			expect(files.nextSteps.edits).not.toContainEqual(
				expect.stringContaining("Remove the nodes")
			);
		});

		it("should leave out of a lifted tree the nodes that point into the source paths", async () => {
			const files = await lift({
				name: "my-game",
				tree: {
					$className: "DataModel",
					ReplicatedStorage: {
						Shared: { $path: "src/shared" },
						Packages: { $path: "Packages" },
					},
					ServerScriptService: {
						$className: "ServerScriptService",
						Server: { $path: { optional: "./src/server" } },
					},
					StarterPlayer: {
						StarterPlayerScripts: {
							Client: { $path: "src/client" },
						},
					},
					Workspace: {
						Map: {
							$path: "src",
							$properties: { Locked: true },
						},
					},
				},
			});

			expect(configOf(files).tree).toEqual({
				$className: "DataModel",
				ReplicatedStorage: { Packages: { $path: "Packages" } },
				ServerScriptService: {
					$className: "ServerScriptService",
				},
				StarterPlayer: { StarterPlayerScripts: {} },
				Workspace: {
					Map: {
						$className: "Folder",
						$properties: { Locked: true },
					},
				},
			});
			expect(files.notes).toEqual([
				"Lifting default.project.json into default.rogen.json, since Rogen replaces default.project.json on every write.",
				"Left out ReplicatedStorage/Shared, ServerScriptService/Server, StarterPlayer/StarterPlayerScripts/Client and Workspace/Map, since they point into src and Rogen generates that code now.",
				"Kept what Workspace/Map set in the tree, on the node the route lands on.",
			]);
			expect(files.nextSteps.edits).not.toContainEqual(
				expect.stringContaining("Remove the nodes")
			);
		});

		describe("routes derived from the nodes it leaves out", () => {
			const tree = {
				$className: "DataModel",
				ReplicatedStorage: { Shared: { $path: "src/shared" } },
				ServerScriptService: {
					Server: { $path: "src/server" },
					Admin: { $path: "src/server/Admin" },
				},
				StarterPlayer: {
					StarterPlayerScripts: { Client: { $path: "src/client" } },
				},
			};

			const planDerived = (
				content: object,
				files: Readonly<Record<string, string>> = {}
			) => lift({ name: "my-game", tree: content }, { files });

			it("should write routes that put each folder where the project file had it", async () => {
				const files = await planDerived(tree);

				expect(configOf(files).routes).toEqual({
					server: "ServerScriptService/Server",
					shared: "ReplicatedStorage/Shared",
					client: "StarterPlayer/StarterPlayerScripts/Client",
					"*": "ReplicatedStorage/Shared",
				});
			});

			it("should keep a mount below a folder in the tree, and say why no route makes it", async () => {
				const files = await planDerived(tree);

				expect(configOf(files).tree).toMatchObject({
					ServerScriptService: {
						Admin: { $path: "src/server/Admin" },
					},
				});
				expect(files.notes).toContain(
					"Kept ServerScriptService/Admin in the tree as a $path mount, since no route can make it: only a folder directly in a source path becomes a route."
				);
			});

			it("should mount a folder below a routed folder where the route puts it too, as Rojo placed it in both", async () => {
				const files = await planDerived(tree);

				expect(configOf(files).tree).toMatchObject({
					ServerScriptService: {
						Server: { Admin: { $path: "src/server/Admin" } },
					},
				});
				expect(files.notes).toContain(
					"Mounted src/server/Admin at ServerScriptService/Server/Admin too, where Rojo had it inside ServerScriptService/Server, since a route leaves out a folder that the tree mounts."
				);
			});

			it("should mount a deeper folder at its path inside the routed folder", async () => {
				const files = await planDerived({
					ReplicatedStorage: { Shared: { $path: "src/shared" } },
					ServerStorage: { Copy: { $path: "src/shared/a/b" } },
				});

				expect(configOf(files).tree).toMatchObject({
					ReplicatedStorage: {
						Shared: { a: { b: { $path: "src/shared/a/b" } } },
					},
				});
			});

			it("should mount a chain of nested folders once, at the outermost", async () => {
				const files = await planDerived({
					ReplicatedStorage: { Shared: { $path: "src/shared" } },
					ServerStorage: {
						Copy: { $path: "src/shared/A/B" },
						Copy2: { $path: "src/shared/A" },
					},
				});

				expect(configOf(files).tree).toMatchObject({
					ReplicatedStorage: {
						Shared: { A: { $path: "src/shared/A" } },
					},
				});
				expect(
					configOf(files).tree!.ReplicatedStorage
				).not.toMatchObject({
					Shared: { A: { B: expect.anything() } },
				});
				expect(files.notes.join("\n")).not.toContain(
					"src/shared/A/B at"
				);
			});

			it("should name a mounted file as Rojo does, without its extension", async () => {
				const files = await planDerived({
					ReplicatedStorage: { Shared: { $path: "src/shared" } },
					ServerStorage: {
						Copy: { $path: "src/shared/Other/X.luau" },
					},
				});

				expect(configOf(files).tree).toMatchObject({
					ReplicatedStorage: {
						Shared: {
							Other: { X: { $path: "src/shared/Other/X.luau" } },
						},
					},
				});
			});

			it("should mount a folder with an init file at its first place too, since the route leaves it out", async () => {
				const files = await planDerived(
					{
						ReplicatedStorage: { Shared: { $path: "src/shared" } },
						ServerScriptService: {
							Lib: { $path: "src/shared/Lib" },
						},
					},
					{ "src/shared/Lib/init.luau": "", "src/shared/S.luau": "" }
				);

				expect(configOf(files).tree).toMatchObject({
					ReplicatedStorage: {
						Shared: { Lib: { $path: "src/shared/Lib" } },
					},
					ServerScriptService: { Lib: { $path: "src/shared/Lib" } },
				});
			});

			it("should mount a mount nested in a routed mount's settings at its first place too", async () => {
				const files = await planDerived({
					StarterGui: { $path: "src/StarterGui" },
					ServerStorage: {
						$path: "src/ServerStorage",
						Shared: { $path: "src/StarterGui/Shared" },
					},
				});

				expect(configOf(files).tree).toMatchObject({
					StarterGui: { Shared: { $path: "src/StarterGui/Shared" } },
					ServerStorage: {
						Shared: { $path: "src/StarterGui/Shared" },
					},
				});
			});

			it("should mount the folder with an init file that holds a mount, not a Folder in its place", async () => {
				const files = await planDerived(
					{
						ReplicatedStorage: { Shared: { $path: "src/shared" } },
						ServerScriptService: {
							Server: { $path: "src/server" },
						},
						ServerStorage: {
							X: { $path: "src/server/Assets/X.luau" },
						},
					},
					{
						"src/shared/S.luau": "",
						"src/server/Assets/init.server.luau": "",
						"src/server/Assets/X.luau": "",
					}
				);

				expect(configOf(files).tree).toMatchObject({
					ServerScriptService: {
						Server: { Assets: { $path: "src/server/Assets" } },
					},
					ServerStorage: { X: { $path: "src/server/Assets/X.luau" } },
				});
			});

			it("should mount a nested project file's folder under the name of its project", async () => {
				const files = await planDerived(
					{
						ReplicatedStorage: { Shared: { $path: "src/shared" } },
						ServerScriptService: {
							Promise: {
								$path: "src/shared/Pkg/default.project.json",
							},
						},
					},
					{
						"src/shared/S.luau": "",
						"src/shared/Pkg/lib/A.luau": "",
						"src/shared/Pkg/default.project.json": JSON.stringify({
							name: "Promise",
							tree: { $className: "Folder" },
						}),
					}
				);

				expect(configOf(files).tree).toMatchObject({
					ReplicatedStorage: {
						Shared: { Promise: { $path: "src/shared/Pkg" } },
					},
					ServerScriptService: {
						Promise: {
							$path: "src/shared/Pkg/default.project.json",
						},
					},
				});
			});

			it("should name a nested project file's folder after itself when the project has no readable name", async () => {
				const files = await planDerived(
					{
						ReplicatedStorage: { Shared: { $path: "src/shared" } },
						ServerScriptService: {
							Copy: {
								$path: "src/shared/Pkg/default.project.json",
							},
						},
					},
					{ "src/shared/S.luau": "" }
				);

				expect(configOf(files).tree).toMatchObject({
					ReplicatedStorage: {
						Shared: { Pkg: { $path: "src/shared/Pkg" } },
					},
				});
			});

			it("should mount a folder whose name Rogen would read as route syntax at its place in the Rojo tree", async () => {
				const folders = [
					"src/shared/^Up",
					"src/shared/Deep/Net.client",
				];
				const files = await planDerived(
					{ ReplicatedStorage: { Shared: { $path: "src/shared" } } },
					Object.fromEntries(
						folders.map((folder) => [`${folder}/A.luau`, ""])
					)
				);

				expect(configOf(files).tree).toMatchObject({
					ReplicatedStorage: {
						Shared: {
							"^Up": { $path: "src/shared/^Up" },
							Deep: {
								"Net.client": {
									$path: "src/shared/Deep/Net.client",
								},
							},
						},
					},
				});
				expect(files.notes).toContain(
					"Mounted src/shared/^Up at ReplicatedStorage/Shared/^Up, since Rogen reads its name as route syntax."
				);
			});

			it("should keep the Folder of a routed folder that holds no instances, as Rojo made it", async () => {
				const files = await planDerived(
					{
						ReplicatedStorage: { Shared: { $path: "src/shared" } },
						ServerScriptService: {
							Server: { $path: "src/server" },
						},
						StarterPlayer: {
							StarterPlayerScripts: { $path: "src/client" },
						},
					},
					{
						"src/shared/README.md": "",
						"src/server/Main.server.luau": "",
						"src/client/README.md": "",
					}
				);

				expect(configOf(files).tree).toMatchObject({
					ReplicatedStorage: { Shared: { $className: "Folder" } },
				});
				expect(configOf(files).tree!.ServerScriptService).toEqual({});
				expect(configOf(files).tree!.StarterPlayer).toEqual({});
			});

			it("should add no second mount for a folder outside every routed folder", async () => {
				const files = await planDerived({
					ReplicatedStorage: { MyLib: { $path: "src/my-lib" } },
				});

				expect(files.notes.join("\n")).not.toContain("too");
			});

			it("should name the cause for a folder whose name is no route name", async () => {
				const files = await planDerived({
					ReplicatedStorage: { MyLib: { $path: "src/my-lib" } },
				});

				expect(configOf(files).tree).toMatchObject({
					ReplicatedStorage: { MyLib: { $path: "src/my-lib" } },
				});
				expect(files.notes).toContain(
					"Kept ReplicatedStorage/MyLib in the tree as a $path mount, since no route can make it: my-lib is not a valid route name."
				);
			});

			it("should keep a folder mounted twice in the tree at both nodes", async () => {
				const files = await planDerived({
					ReplicatedStorage: {
						One: { $path: "src/Lib" },
						Two: { $path: "src/Lib" },
					},
				});

				expect(configOf(files).tree).toMatchObject({
					ReplicatedStorage: {
						One: { $path: "src/Lib" },
						Two: { $path: "src/Lib" },
					},
				});
				expect(Object.keys(configOf(files).routes!)).not.toContain(
					"Lib"
				);
			});

			it("should keep a mounted file in the tree", async () => {
				const files = await planDerived({
					ServerScriptService: {
						Main: { $path: "src/deep/Server/Main.server.luau" },
					},
				});

				expect(configOf(files).tree).toMatchObject({
					ServerScriptService: {
						Main: { $path: "src/deep/Server/Main.server.luau" },
					},
				});
			});

			it("should keep a mount in the tree whose folder holds an init file, and say why", async () => {
				const files = await planDerived(
					{
						$className: "DataModel",
						ServerScriptService: {
							Server: { $path: "src/server" },
						},
						ReplicatedStorage: { Shared: { $path: "src/shared" } },
					},
					{ "src/server/init.luau": "", "src/shared/Util.luau": "" }
				);

				expect(configOf(files).tree).toEqual({
					$className: "DataModel",
					ServerScriptService: { Server: { $path: "src/server" } },
					ReplicatedStorage: {},
				});
				expect(Object.keys(configOf(files).routes!)).not.toContain(
					"mount:server"
				);
				expect(files.notes).toContain(
					"Kept ServerScriptService/Server in the tree as a $path mount, since its folder holds an init file, which Rojo reads as the instance of the folder itself and a route can't."
				);
				expect(files.notes.join("\n")).not.toContain("Couldn't route");
			});

			it("should keep what a mount that becomes a route carried, on the node the route lands on", async () => {
				const settings = {
					$className: "Model",
					$properties: { Archivable: false },
					$attributes: { Tag: "x" },
					$ignoreUnknownInstances: false,
					$id: "shared",
					Extra: { $className: "Folder" },
				};
				const files = await planDerived({
					$className: "DataModel",
					ReplicatedStorage: {
						Shared: { $path: "src/shared", ...settings },
					},
				});

				expect(configOf(files).tree).toEqual({
					$className: "DataModel",
					ReplicatedStorage: { Shared: settings },
				});
				expect(files.notes).toContain(
					"Kept what ReplicatedStorage/Shared set in the tree, on the node the route lands on."
				);
				expect(files.warnings).toEqual([]);
			});

			it.each(["StarterPlayerScripts", "StarterCharacterScripts"])(
				"should leave the class of %s to Rojo when its node carried a setting",
				async (name) => {
					const files = await planDerived({
						$className: "DataModel",
						StarterPlayer: {
							[name]: {
								$ignoreUnknownInstances: true,
								$path: "src/client",
							},
						},
					});

					expect(configOf(files).tree).toEqual({
						$className: "DataModel",
						StarterPlayer: {
							[name]: { $ignoreUnknownInstances: true },
						},
					});
				}
			);

			it("should keep a mount it can't route as a $path mount when it carried settings", async () => {
				const files = await planDerived({
					$className: "DataModel",
					ServerScriptService: {
						Admin: {
							$path: "src/server/Admin",
							$properties: { Archivable: false },
						},
					},
				});

				expect(configOf(files).tree).toEqual({
					$className: "DataModel",
					ServerScriptService: {
						Admin: {
							$path: "src/server/Admin",
							$properties: { Archivable: false },
						},
					},
				});
				expect(files.notes).toContain(
					"Kept ServerScriptService/Admin in the tree as a $path mount, since a route can't carry its settings."
				);
				expect(files.notes.join("\n")).not.toContain("Couldn't route");
			});

			it("should warn with a code about settings no route can land on", async () => {
				const files = await planDerived({
					$className: "DataModel",
					Stray: {
						Map: {
							$path: "src",
							$properties: { Archivable: false },
						},
					},
				});

				expect(files.warnings).toMatchObject([
					{
						code: "init.settingsDropped",
						message: expect.stringContaining(
							"Stray/Map set $properties"
						),
					},
				]);
				expect(JSON.stringify(configOf(files).tree)).not.toContain(
					"Archivable"
				);
			});

			it("should warn with a code when routes take folders out of a node that mounted the whole source path", async () => {
				const files = await planDerived({
					$className: "DataModel",
					ReplicatedStorage: { Common: { $path: "src" } },
					ServerScriptService: { Server: { $path: "src/server" } },
				});

				expect(files.warnings).toMatchObject([
					{
						code: "init.mountNarrowed",
						narrowedNode: "ReplicatedStorage/Common",
						message:
							"ReplicatedStorage/Common mounted all of src, which holds src/server too. Rogen routes it only to ServerScriptService/Server, so a require through ReplicatedStorage/Common breaks. Check with 'rogen where src/server'.",
					},
				]);
			});

			it("should name the source path it couldn't route, and its folder, dot and all, for its marker file", async () => {
				const files = await planDerived(
					{
						$className: "DataModel",
						Custom: { Library: { $path: "lib.v2" } },
					},
					{ "lib.v2/Main.server.luau": "" }
				);

				expect(files.notes).toContain(
					"Couldn't route Custom/Library, and a mount of a whole source path can't stay in the tree: no service holds the node it lands on. Give its folder a marker file such as lib.v2/@server, or move it up into a source path."
				);
			});

			it("should lift a root that is no DataModel as it is, with no routes or source paths", async () => {
				const files = await planDerived({ $path: "src" });

				expect(configOf(files)).toEqual({
					name: "my-game",
					tree: { $path: "src" },
				});
				expect(files.notes).toContain(
					"The root of default.project.json is not a DataModel, so default.rogen.json keeps its tree and adds no routes."
				);
				expect(files.nextSteps.edits).not.toContainEqual(
					expect.stringContaining("Add your own routes")
				);
				expect(files.liftedFrom).toBe("default.project.json");
			});

			it("should name each node it couldn't route", async () => {
				const files = await planDerived(
					{
						$className: "DataModel",
						Custom: { Library: { $path: "lib.v2" } },
					},
					{ "lib.v2/Main.server.luau": "" }
				);

				expect(files.notes).toContain(
					"Couldn't route Custom/Library, and a mount of a whole source path can't stay in the tree: no service holds the node it lands on. Give its folder a marker file such as lib.v2/@server, or move it up into a source path."
				);
			});

			it("should say nothing about mounts it did route", async () => {
				const files = await planDerived({
					ServerScriptService: { Server: { $path: "src/server" } },
				});

				expect(files.notes.join("\n")).not.toContain("Couldn't route");
			});
		});

		it("should name only the folders the nodes it leaves out point into", async () => {
			const files = await lift(
				{
					name: "my-game",
					tree: {
						$className: "DataModel",
						ServerScriptService: {
							Server: { $path: "build/server" },
						},
					},
				},
				{
					workspace: { ...luau, darkluaConfig: ".darklua.json" },
					files: {
						"src/server/Main.server.luau": "",
						"build/server/Main.server.luau": "",
					},
				}
			);

			expect(files.notes[1]).toBe(
				"Left out ServerScriptService/Server, since it points into build and Rogen generates that code now."
			);
		});

		it("should leave out of a lifted tree the nodes that point into the compiled path", async () => {
			const files = await lift(
				{
					name: "my-game",
					tree: {
						$className: "DataModel",
						ServerScriptService: { TS: { $path: "out/server" } },
					},
				},
				{ workspace: { ...luau, language: "roblox-ts" } }
			);

			expect(configOf(files).tree).toMatchObject({
				$className: "DataModel",
				ServerScriptService: {},
			});
			expect(files.notes[1]).toBe(
				"Left out ServerScriptService/TS, since it points into out and Rogen generates that code now."
			);
		});

		it("should write routes for the nodes it leaves out that point into the compiled path", async () => {
			const files = await lift(
				{
					name: "my-game",
					tree: {
						$className: "DataModel",
						ServerScriptService: { TS: { $path: "out/server" } },
					},
				},
				{ workspace: { ...luau, language: "roblox-ts" } }
			);

			expect(configOf(files).routes).toMatchObject({
				server: "ServerScriptService/TS",
			});
		});

		it("should keep a $path that isn't a path", async () => {
			const files = await lift({
				name: "my-game",
				tree: { Odd: { $path: 5 }, Empty: { $path: {} } },
			});

			expect(configOf(files).tree).toEqual({
				Odd: { $path: 5 },
				Empty: { $path: {} },
			});
		});

		it("should lift a tree as it is when a source path is the whole folder, and say what to remove", async () => {
			const tree = { Shared: { $path: "shared" } };
			const files = await lift(
				{ name: "my-game", tree },
				{
					workspace: withRobloxTs(
						{ ...luau, language: "roblox-ts" },
						{ sourcePath: "." }
					),
				}
			);

			expect(configOf(files).tree).toMatchObject(tree);
			expect(files.nextSteps.edits[0]).toBe(
				"Remove the nodes in the tree of default.rogen.json that point into . or out; Rogen generates those now."
			);
		});

		it("should lift a file that has no tree as a bare DataModel", async () => {
			const files = await lift({ name: "my-game" });

			expect(configOf(files).tree).toEqual({ $className: "DataModel" });
		});

		const wally: WorkspaceSpec = {
			packageManager: "wally",
			packageDirs: ["Packages", "ServerPackages"],
		};
		const rbxts: WorkspaceSpec = { language: "roblox-ts" };
		const liftWithMounts = (content: object, workspace: WorkspaceSpec) =>
			lift(content, { workspace });

		it("should add the chosen package mounts a lifted tree lacks", async () => {
			const files = await liftWithMounts(
				{
					name: "my-game",
					tree: {
						$className: "DataModel",
						ReplicatedStorage: { Assets: { $path: "assets" } },
					},
				},
				wally
			);

			expect(configOf(files).tree).toEqual({
				$className: "DataModel",
				ReplicatedStorage: {
					Assets: { $path: "assets" },
					Packages: { $path: "Packages" },
				},
				ServerScriptService: {
					ServerPackages: { $path: "ServerPackages" },
				},
			});
			expect(files.notes[1]).toBe(
				"Added Packages at ReplicatedStorage/Packages and ServerPackages at ServerScriptService/ServerPackages to default.rogen.json."
			);
		});

		it("should name every mount it adds under one node", async () => {
			const files = await liftWithMounts(
				{ name: "my-game", tree: {} },
				rbxts
			);

			expect(files.notes[1]).toBe(
				"Added include at ReplicatedStorage/rbxts_include and node_modules/@rbxts at ReplicatedStorage/rbxts_include/node_modules/@rbxts to default.rogen.json."
			);
		});

		it("should keep a lifted tree as it is when it already mounts the packages", async () => {
			const tree = {
				$className: "DataModel",
				ReplicatedStorage: { Deps: { $path: "./Packages" } },
				ServerScriptService: {
					Server: { $path: "ServerPackages" },
				},
			};
			const files = await liftWithMounts(
				{ name: "my-game", tree },
				wally
			);

			expect(configOf(files).tree).toEqual(tree);
			expect(files.notes).toHaveLength(1);
		});

		it("should not mount a folder inside one the lifted tree already mounts", async () => {
			const tree = {
				$className: "DataModel",
				ReplicatedStorage: {
					rbxts_include: {
						$path: "include",
						node_modules: { $path: "node_modules" },
					},
				},
			};
			const files = await liftWithMounts(
				{ name: "my-game", tree },
				rbxts
			);

			expect(configOf(files).tree).toEqual(tree);
		});

		it("should say which mounts it left out because the lifted tree has a node in their place", async () => {
			const tree = {
				$className: "DataModel",
				ReplicatedStorage: { Packages: { $path: "vendor" } },
			};
			const files = await liftWithMounts(
				{ name: "my-game", tree },
				{ packageManager: "wally", packageDirs: ["Packages"] }
			);

			expect(configOf(files).tree).toEqual(tree);
			expect(files.notes[1]).toBe(
				"Didn't add Packages at ReplicatedStorage/Packages to default.rogen.json, since it already has a node there."
			);
		});
	});

	it("should say which mounts it left out when the lifted tree has nodes in the place of several", async () => {
		const files = await plan(
			lifting(
				{
					name: "my-game",
					tree: {
						$className: "DataModel",
						ReplicatedStorage: { Packages: { $path: "vendor" } },
						ServerScriptService: {
							ServerPackages: { $path: "server-vendor" },
						},
					},
				},
				{
					workspace: {
						packageManager: "wally",
						packageDirs: ["Packages", "ServerPackages"],
					},
				}
			)
		);

		expect(files.notes[1]).toBe(
			"Didn't add Packages at ReplicatedStorage/Packages and ServerPackages at ServerScriptService/ServerPackages to default.rogen.json, since it already has nodes there."
		);
	});

	describe("ignored files", () => {
		const gitignoreOf = async (workspace: WorkspaceSpec) =>
			(await plan({ workspace: { ...luau, ...workspace } })).files.find(
				({ fileName }) => fileName === ".gitignore"
			)!.content;

		it("should ignore the package manager's folders", async () => {
			expect(await gitignoreOf({ packageManager: "wally" })).toContain(
				"# Installed packages\n/Packages\n/ServerPackages\n/DevPackages\n"
			);
			expect(await gitignoreOf({ packageManager: "pesde" })).toContain(
				"# Installed packages\n/roblox_packages\n/roblox_server_packages\n"
			);
		});

		it("should ignore node_modules when it is there", async () => {
			expect(await gitignoreOf({ nodeModules: true })).toContain(
				"# Installed packages\n/node_modules\n"
			);
		});

		it("should ignore no packages without a manager or node_modules", async () => {
			expect(await gitignoreOf(luau)).not.toContain("Installed packages");
		});

		it("should ignore roblox-ts's output and node_modules", async () => {
			expect(
				await gitignoreOf({
					language: "roblox-ts",
					robloxTs: { rbxtsScopes: ["@rbxts"] },
				})
			).toContain(
				"# Compiler output\n/out\n/include\n*.tsbuildinfo\n\n# Installed packages\n/node_modules\n"
			);
		});
	});

	describe("package mounts", () => {
		const uninstalledNote = (notes: readonly string[]) =>
			notes.filter((note) => note.includes("isn't installed"));

		it("should say it left out a manager's packages folder that isn't installed", async () => {
			expect(
				uninstalledNote(
					(await plan({ workspace: { packageManager: "wally" } }))
						.notes
				)
			).toEqual([
				"Didn't mount Packages, since it isn't installed. Once you run wally install, mount it at ReplicatedStorage/Packages.",
			]);
			expect(
				uninstalledNote(
					(await plan({ workspace: { packageManager: "pesde" } }))
						.notes
				)
			).toEqual([
				"Didn't mount roblox_packages, since it isn't installed. Once you run pesde install, mount it at ReplicatedStorage/Packages.",
			]);
		});

		it("should say nothing of packages that are installed, or without a manifest", async () => {
			expect(
				uninstalledNote((await plan({ workspace: withPackages })).notes)
			).toEqual([]);
			expect(uninstalledNote((await plan()).notes)).toEqual([]);
		});

		it("should say nothing of packages a lifted tree already mounts", async () => {
			const workspace: WorkspaceSpec = { packageManager: "wally" };
			const files = await plan(
				lifting(
					{
						name: "my-game",
						tree: {
							$className: "DataModel",
							ReplicatedStorage: {
								Deps: { $path: "./Packages" },
							},
						},
					},
					{ workspace }
				)
			);

			expect(uninstalledNote(files.notes)).toEqual([]);
		});

		const rbxts: WorkspaceSpec = { language: "roblox-ts" };

		it("should mount include and @rbxts for roblox-ts, and the scopes it found", async () => {
			expect(
				await treeOf({
					...rbxts,
					robloxTs: {
						rbxtsScopes: ["@rbxts", "@flamework"],
					},
				})
			).toEqual({
				$className: "DataModel",
				ReplicatedStorage: {
					rbxts_include: {
						$path: "include",
						node_modules: {
							$className: "Folder",
							"@rbxts": { $path: "node_modules/@rbxts" },
							"@flamework": { $path: "node_modules/@flamework" },
						},
					},
				},
			});
		});

		it("should mount include and @rbxts for roblox-ts even when missing", async () => {
			expect(await (await treeOf(rbxts)).ReplicatedStorage).toEqual({
				rbxts_include: {
					$path: "include",
					node_modules: {
						$className: "Folder",
						"@rbxts": { $path: "node_modules/@rbxts" },
					},
				},
			});
		});

		it("should not mount a scope that is not installed by default", async () => {
			const scopes = await (
				await treeOf({
					...rbxts,
					robloxTs: {
						rbxtsScopes: ["@rbxts"],
					},
				})
			).ReplicatedStorage.rbxts_include.node_modules;

			expect(Object.keys(scopes)).toEqual(["$className", "@rbxts"]);
		});

		it("should never mount include or a scope for luau", async () => {
			expect(
				await treeOf({
					robloxTs: {
						rbxtsScopes: ["@rbxts"],
					},
				})
			).toEqual({ $className: "DataModel" });
		});

		it("should mount wally packages that exist", async () => {
			expect(
				await treeOf({
					packageManager: "wally",
					packageDirs: new Set(["Packages", "ServerPackages"]),
				})
			).toEqual({
				$className: "DataModel",
				ReplicatedStorage: { Packages: { $path: "Packages" } },
				ServerScriptService: {
					ServerPackages: { $path: "ServerPackages" },
				},
			});
		});

		it("should mount only the wally directories that are installed", async () => {
			expect(await treeOf(withPackages)).toEqual({
				$className: "DataModel",
				...mounts,
			});
		});

		it("should mount nothing when wally.toml exists but nothing is installed", async () => {
			expect(await treeOf({ packageManager: "wally" })).toEqual({
				$className: "DataModel",
			});
		});

		it("should mount pesde packages that exist", async () => {
			expect(
				await treeOf({
					packageManager: "pesde",
					packageDirs: new Set([
						"roblox_packages",
						"roblox_server_packages",
					]),
				})
			).toEqual({
				$className: "DataModel",
				ReplicatedStorage: { Packages: { $path: "roblox_packages" } },
				ServerScriptService: {
					ServerPackages: { $path: "roblox_server_packages" },
				},
			});
		});

		it("should only mount the directories of the detected manager", async () => {
			expect(
				await treeOf({
					packageManager: "pesde",
					packageDirs: new Set(["Packages", "ServerPackages"]),
				})
			).toEqual({ $className: "DataModel" });
		});

		it("should assume wally for luau without a manager", async () => {
			expect(
				await treeOf({
					packageDirs: new Set(["Packages", "roblox_packages"]),
				})
			).toEqual({
				$className: "DataModel",
				ReplicatedStorage: mounts.ReplicatedStorage,
			});
		});

		it("should not mount package directories for roblox-ts without a manager", async () => {
			expect(
				await (
					await treeOf({
						language: "roblox-ts",
						robloxTs: {
							rbxtsScopes: ["@rbxts"],
						},
						packageDirs: new Set(["Packages"]),
					})
				).ReplicatedStorage.Packages
			).toBeUndefined();
		});

		it("should combine mounts from several sources under one service", async () => {
			const tree = await treeOf({
				...withPackages,
				language: "roblox-ts",
				robloxTs: { rbxtsScopes: ["@rbxts"] },
			});

			expect(Object.keys(tree)).toEqual([
				"$className",
				"ReplicatedStorage",
			]);
			expect(tree.ReplicatedStorage).toMatchObject({
				rbxts_include: expect.anything(),
				Packages: expect.anything(),
			});
		});
	});
});
