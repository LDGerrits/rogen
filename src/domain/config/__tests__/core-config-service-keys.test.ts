import { DiagnosticSeverity } from "../../../platform/diagnostics/diagnostic.js";
import {
	errors,
	resolved,
	start,
	useConfigFixture,
	write,
} from "./config-fixture.js";

const ROUTED = { server: "ServerScriptService" };

describe("CoreConfigService", () => {
	useConfigFixture();

	describe("keys", () => {
		const warningsOf = (index = 0) => resolved(index)?.warnings ?? [];

		it("should pass Rojo's keys through to the project", async () => {
			await write("/repo/default.rogen.json", {
				servePort: 34873,
				servePlaceIds: [1, 2],
				blockedPlaceIds: [3],
				placeId: 4,
				gameId: 5,
				serveAddress: "0.0.0.0",
				serveAllowedHosts: ["lan"],
				emitLegacyScripts: false,
				globIgnorePaths: ["**/*.spec.luau"],
				syncbackRules: { ignoreTrees: ["Workspace"] },
			});

			await start();

			expect(errors(0)).toEqual([]);
			expect(warningsOf()).toEqual([]);
			expect(resolved(0)?.project.getFile()).toMatchObject({
				servePort: 34873,
				servePlaceIds: [1, 2],
				blockedPlaceIds: [3],
				placeId: 4,
				gameId: 5,
				serveAddress: "0.0.0.0",
				serveAllowedHosts: ["lan"],
				emitLegacyScripts: false,
				globIgnorePaths: ["**/*.spec.luau"],
				syncbackRules: { ignoreTrees: ["Workspace"] },
			});
		});

		it("should refuse a key on neither list, which Rojo would reject", async () => {
			await write(
				"/repo/default.rogen.json",
				`{
	"bogus": 1
}`
			);

			await start();

			expect(errors(0)).toMatchObject([
				{
					code: "config.unknownField",
					resource: "/repo/default.rogen.json",
					position: { line: 2, column: 2 },
					message: expect.stringContaining(
						'"bogus" is not a Rojo or Rogen key. Remove it.'
					),
				},
			]);
		});

		it.each([
			[
				'"servePort": 70000',
				'"servePort": expected a whole number from 0 to 65535, found 70000.',
			],
			[
				'"servePort": -1',
				'"servePort": expected a whole number from 0 to 65535, found -1.',
			],
			[
				'"placeId": -1',
				'"placeId": expected a whole number from 0 to 9007199254740991, found -1.',
			],
			[
				'"gameId": 1.5',
				'"gameId": expected a whole number from 0 to 9007199254740991, found 1.5.',
			],
			[
				'"servePlaceIds": [1, -2]',
				'"servePlaceIds[1]": expected a whole number from 0 to 9007199254740991, found -2.',
			],
			[
				'"blockedPlaceIds": [0.5]',
				'"blockedPlaceIds[0]": expected a whole number from 0 to 9007199254740991, found 0.5.',
			],
			[
				'"serveAddress": "localhost"',
				'"serveAddress": expected an IP address such as 127.0.0.1, found "localhost". Host names go in "serveAllowedHosts".',
			],
		])(
			"should refuse a value Rojo can't read as a number or address: %s",
			async (entry, message) => {
				await write(
					"/repo/default.rogen.json",
					`{
	${entry}
}`
				);

				await start();

				expect(errors(0)).toMatchObject([
					{
						code: "config.wrongType",
						position: { line: 2 },
						message,
					},
				]);
			}
		);

		it.each([
			'"servePort": 0',
			'"servePort": 65535',
			'"placeId": 0',
			'"serveAddress": "::1"',
			'"serveAddress": "192.168.0.10"',
		])("should accept a value Rojo reads: %s", async (entry) => {
			await write(
				"/repo/default.rogen.json",
				`{
	${entry}
}`
			);

			await start();

			expect(errors(0)).toEqual([]);
		});

		it.each([
			['{ "bogus": true }', 'unknown field "syncbackRules.bogus"'],
			[
				'{ "ignorePaths": "a" }',
				'"syncbackRules.ignorePaths": expected an array, found a string.',
			],
			[
				'{ "ignoreProperties": { "Part": "Color" } }',
				'"syncbackRules.ignoreProperties.Part": expected an array, found a string.',
			],
			[
				'{ "syncUnscriptable": "no" }',
				'"syncbackRules.syncUnscriptable": expected a boolean, found a string.',
			],
		])(
			"should refuse syncbackRules Rojo can't read: %s",
			async (rules, message) => {
				await write(
					"/repo/default.rogen.json",
					`{
	"syncbackRules": ${rules}
}`
				);

				await start();

				expect(errors(0)).toMatchObject([
					{ message: expect.stringContaining(message) },
				]);
			}
		);

		it("should refuse a $ key of a node that is no field and holds no object", async () => {
			await write("/repo/default.rogen.json", {
				tree: {
					$className: "DataModel",
					Workspace: { $clasName: "Folder" },
				},
			});

			await start();

			expect(errors(0)).toMatchObject([
				{
					code: "config.unknownField",
					message: expect.stringContaining(
						'"tree.Workspace.$clasName" is not a field of a node'
					),
				},
			]);
			expect(errors(0)[0].message).toContain(
				'Did you mean "$className"?'
			);
		});

		it("should leave a $ key holding an object to the build, since Rojo reads it as a child", async () => {
			await write("/repo/default.rogen.json", {
				tree: { $className: "DataModel", Workspace: { $Thing: {} } },
			});

			await start();

			expect(errors(0)).toEqual([]);
		});

		it("should warn at a child key that starts with $, as Rojo warns on every build", async () => {
			await write(
				"/repo/default.rogen.json",
				`{
	"tree": {
		"ReplicatedStorage": {
			"$Shared": { "$path": "src/Shared" }
		}
	}
}`
			);

			await start();

			expect(warningsOf(0)).toEqual([
				{
					severity: DiagnosticSeverity.Warning,
					code: "tree.reservedName",
					resource: "/repo/default.rogen.json",
					position: { line: 4, column: 15 },
					message:
						'"tree.ReplicatedStorage.$Shared": Rojo reserves keys that start with $, so it warns on every build. Rename it without the $.',
				},
			]);
		});

		it.each([
			["$propertes", { Anchored: true }, "$properties"],
			["$attribute", { Level: 1 }, "$attributes"],
		])(
			"should refuse a %s that holds an object Rojo can't read as a child",
			async (key, value, field) => {
				await write("/repo/default.rogen.json", {
					tree: {
						$className: "DataModel",
						Workspace: {
							Thing: { $className: "Part", [key]: value },
						},
					},
				});

				await start();

				expect(errors(0)).toMatchObject([
					{
						code: "config.unknownField",
						message: expect.stringContaining(
							`"tree.Workspace.Thing.${key}" is not a field of a node`
						),
					},
				]);
				expect(errors(0)[0].message).toContain(
					`Did you mean "${field}"?`
				);
			}
		);

		it("should suggest the key a misspelling is closest to", async () => {
			await write("/repo/default.rogen.json", { sourcePath: ["src"] });

			await start();

			expect(errors(0)[0].message).toContain(
				'Did you mean "sourcePaths"?'
			);
		});

		it("should offer the suggested key as a text replacement", async () => {
			await write(
				"/repo/default.rogen.json",
				`{
	"sourcePath": ["src"]
}`
			);

			await start();

			expect(errors(0)[0].fixes).toEqual([
				{
					replace: {
						file: "/repo/default.rogen.json",
						line: 2,
						column: 2,
						from: '"sourcePath"',
						to: '"sourcePaths"',
					},
				},
			]);
		});

		it("should offer no replacement for a key nothing is close to", async () => {
			await write("/repo/default.rogen.json", `{\n\t"zzzzzzzz": 1\n}`);

			await start();

			expect(errors(0)[0].fixes).toBeUndefined();
		});

		it("should read Rogen's keys beside Rojo's", async () => {
			await write("/repo/default.rogen.json", {
				name: "Game",
				tree: { $className: "DataModel" },
				sourcePaths: ["lib"],
				routes: ROUTED,
				compiledPath: "out",
			});

			await start();

			expect(errors(0)).toEqual([]);
			expect(resolved(0)?.sourcePaths).toEqual(["/repo/lib"]);
			expect([...(resolved(0)?.routes.keys() ?? [])]).toEqual(["server"]);
			expect(resolved(0)?.compiledPath).toEqual("/repo/out");
		});

		it("should leave Rogen's keys out of the project", async () => {
			await write("/repo/default.rogen.json", {
				name: "Game",
				sourcePaths: ["src"],
				routes: ROUTED,
				compiledPath: "out",
			});

			await start();

			expect(errors(0)).toEqual([]);
			const file = resolved(0)?.project.getFile();
			expect(file).not.toHaveProperty("sourcePaths");
			expect(file).not.toHaveProperty("routes");
			expect(file).not.toHaveProperty("compiledPath");
		});

		it("should read a file with no routes as a plain Rojo project", async () => {
			await write("/repo/default.rogen.json", {
				name: "Game",
				tree: { $className: "DataModel" },
			});

			await start();

			expect(errors(0)).toEqual([]);
			expect(resolved(0)?.routes.size).toBe(0);
			expect(resolved(0)?.sourcePaths).toEqual([]);
		});

		it("should accept syncRules", async () => {
			await write(
				"/repo/default.rogen.json",
				`{
	"syncRules": [{ "pattern": "*.md", "use": "text" }]
}`
			);

			await start();

			expect(errors(0)).toEqual([]);
		});

		it("should refuse a sync rule Rojo can't read", async () => {
			await write(
				"/repo/default.rogen.json",
				`{
	"syncRules": [
		{ "pattern": "*.md", "use": "text" },
		{ "pattern": "*.txt", "use": "stone" }
	]
}`
			);

			await start();

			expect(errors(0)).toMatchObject([
				{
					code: "config.invalidSyncRule",
					position: { line: 4, column: 3 },
					message: expect.stringContaining('"syncRules[1]"'),
				},
			]);
		});

		it("should warn of a field a sync rule does not have", async () => {
			await write(
				"/repo/default.rogen.json",
				`{
	"syncRules": [{ "pattern": "*.md", "use": "text", "sufix": ".md" }]
}`
			);

			await start();

			expect(errors(0)).toEqual([]);
			expect(warningsOf(0)).toMatchObject([
				{
					code: "config.unknownField",
					message: expect.stringContaining('Did you mean "suffix"?'),
				},
			]);
		});

		it("should refuse sourcePaths without routes", async () => {
			await write("/repo/default.rogen.json", {
				sourcePaths: ["src"],
			});

			await start();

			expect(errors(0)).toMatchObject([
				{
					code: "config.sourcePathsWithoutRoutes",
					message: expect.stringContaining(
						'has no "routes" to use it'
					),
				},
			]);
		});

		it("should warn that an empty sourcePaths scans nothing", async () => {
			await write("/repo/default.rogen.json", {
				sourcePaths: [],
				routes: { "*": "ReplicatedStorage/Shared" },
			});

			await start();

			expect(warningsOf(0)).toMatchObject([
				{
					code: "config.emptySourcePaths",
					message:
						'"sourcePaths" is empty and the tree mounts nothing, so nothing is placed. Add the folders that hold your code, or remove "sourcePaths" to use "src".',
				},
			]);
		});

		it("should not warn about an empty sourcePaths when the tree mounts a folder", async () => {
			await write("/repo/default.rogen.json", {
				sourcePaths: [],
				routes: { "*": "ReplicatedStorage/Shared" },
				tree: {
					$className: "DataModel",
					ReplicatedStorage: { Lib: { $path: "src" } },
				},
			});

			await start();

			expect(warningsOf(0)).toEqual([]);
		});

		it("should refuse routes under a root that is not a DataModel", async () => {
			await write("/repo/default.rogen.json", {
				tree: { $className: "Folder" },
				routes: ROUTED,
			});

			await start();

			expect(errors(0)).toMatchObject([
				{
					code: "tree.rootNotDataModel",
					message: expect.stringContaining(
						"is a Folder, not a DataModel"
					),
				},
			]);
		});

		it("should refuse routes under a $path root", async () => {
			await write("/repo/default.rogen.json", {
				tree: { $path: "lib" },
				routes: ROUTED,
			});

			await start();

			expect(errors(0)).toMatchObject([
				{
					code: "tree.rootNotDataModel",
					message: expect.stringContaining("is a $path"),
				},
			]);
		});

		it("should refuse routes under a root with neither a class nor a $path", async () => {
			await write("/repo/default.rogen.json", {
				tree: {},
				routes: ROUTED,
			});

			await start();

			expect(errors(0)).toMatchObject([
				{
					code: "tree.rootNotDataModel",
					message: expect.stringContaining(
						"is a node without a class"
					),
				},
			]);
		});

		it.each([
			[
				null,
				' To leave a node out, list its folder in "globIgnorePaths".',
			],
			[5, ""],
		])(
			"should refuse a nested child that is %s rather than a node",
			async (value, hint) => {
				await write("/repo/default.rogen.json", {
					tree: {
						$className: "DataModel",
						Workspace: { Thing: value },
					},
				});

				await start();

				expect(errors(0)).toMatchObject([
					{
						code: "config.wrongType",
						message: `"tree.Workspace.Thing" must be an object.${hint}`,
					},
				]);
			}
		);

		it("should suggest nothing for a $ field of a node that nothing is close to", async () => {
			await write("/repo/default.rogen.json", {
				tree: { $className: "DataModel", Workspace: { $zzzzzzzz: 1 } },
			});

			await start();

			expect(errors(0)[0].message).toBe(
				'"tree.Workspace.$zzzzzzzz" is not a field of a node. Remove it.'
			);
		});

		it("should suggest nothing for a field of a sync rule that nothing is close to", async () => {
			await write("/repo/default.rogen.json", {
				syncRules: [{ pattern: "*.md", use: "text", zzzzzzzz: 1 }],
			});

			await start();

			expect(warningsOf(0)[0].message).toBe(
				'"zzzzzzzz" is not a field of a sync rule, so Rojo ignores it.'
			);
		});

		it("should accept any root without routes", async () => {
			await write("/repo/default.rogen.json", { tree: { $path: "lib" } });

			await start();

			expect(errors(0)).toEqual([]);
		});

		it("should refuse a number too large to hold, which would be written as null", async () => {
			await write(
				"/repo/default.rogen.json",
				'{ "tree": { "$className": "DataModel", "Workspace": { "$properties": { "Gravity": 1e400 } } } }'
			);

			await start();

			expect(errors(0)).toMatchObject([
				{
					code: "tree.unreadableValue",
					message: expect.stringContaining(
						'"tree.Workspace.$properties.Gravity"'
					),
				},
			]);
		});

		it("should refuse a property value Rojo can't read without its type, at the value", async () => {
			await write(
				"/repo/default.rogen.json",
				`{
	"tree": {
		"$className": "DataModel",
		"StarterGui": {
			"Bar": { "$className": "Frame", "$properties": { "Size": [[0, 0], [0.5, -5]] } }
		}
	}
}`
			);

			await start();

			expect(errors(0)).toMatchObject([
				{
					code: "tree.unreadableValue",
					resource: "/repo/default.rogen.json",
					position: { line: 5, column: 61 },
					message: expect.stringContaining(
						'"tree.StarterGui.Bar.$properties.Size": Rojo can\'t read this value'
					),
				},
			]);
		});

		it.each([
			[
				"a CFrame with no type",
				"$properties",
				{ position: [0, 0, 0], orientation: [[1, 0, 0]] },
			],
			["an attribute of nested lists", "$attributes", [[1, 2]]],
		])("should refuse %s", async (_, table, value) => {
			await write("/repo/default.rogen.json", {
				tree: {
					$className: "DataModel",
					Workspace: { [table]: { Pivot: value } },
				},
			});

			await start();

			expect(errors(0)).toMatchObject([
				{
					code: "tree.unreadableValue",
					message: expect.stringContaining(
						`"tree.Workspace.${table}.Pivot"`
					),
				},
			]);
		});

		it("should accept the values Rojo reads in a node's tables", async () => {
			await write("/repo/default.rogen.json", {
				tree: {
					$className: "DataModel",
					StarterGui: {
						Bar: {
							$className: "Frame",
							$properties: {
								Size: {
									UDim2: [
										[0, 0],
										[0.5, -5],
									],
								},
								Visible: true,
								Tags: ["a", "b"],
								Position: [1, 2, 3],
								Attributes: {
									Hey: { String: "Grandma" },
									Vector: { Vector3: [4, 5, 6] },
								},
							},
							$attributes: { Level: 1, Name: "x" },
						},
					},
					Workspace: {
						Terrain: {
							$properties: {
								MaterialColors: {
									Grass: [1, 2, 3],
									Slate: [4, 5, 6],
								},
							},
						},
					},
				},
			});

			await start();

			expect(errors(0)).toEqual([]);
		});
	});
});
