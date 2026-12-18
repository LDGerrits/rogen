import fs from "fs";
import path from "path";
import { parseJsonc } from "../../../base/jsonc.js";
import { JsoncComments } from "../../../base/jsonc-comments.js";
import { ProjectText, WrittenTree } from "../project-text.js";
import { RojoNode, RojoProjectFile } from "../rojo-project.js";
import { describeWithRojo, makeRojoDir, runRojo } from "./rojo-cli.js";

describe("domain/rojo/project-text", () => {
	describe("ProjectText", () => {
		it("should write a whole number a double can't hold as it was read", () => {
			const text = ProjectText.of({
				name: "Big",
				tree: {
					$className: "IntValue",
					$properties: { Value: { Int64: 9007199254740993n } },
				},
			} as unknown as RojoProjectFile);

			expect(text).toContain('"Int64": 9007199254740993');
		});

		it("should write a whole number past 2^53 as a float where Rojo reads a float", () => {
			const text = ProjectText.of({
				name: "Big",
				tree: {
					$className: "Part",
					$properties: {
						Huge: 123456789012345678901n,
						Size: [1, 2, 123456789012345678901n],
						Mass: { Float64: 123456789012345678901n },
					},
				},
			} as unknown as RojoProjectFile);

			expect(text).toContain('"Huge": 1.2345678901234568e20');
			expect(text).toContain("2.0,\n        1.2345678901234568e20");
			expect(text).toContain('"Float64": 1.2345678901234568e20');
		});

		it("should write a tree nested as deep as Rojo builds", () => {
			const depth = 3000;
			let tree: RojoNode = { $className: "Folder" };
			for (let level = 0; level < depth; level++)
				tree = { $className: "Folder", A: tree };
			const text = ProjectText.of({
				name: "Deep",
				tree: { $className: "DataModel", Workspace: tree },
			} as RojoProjectFile);

			expect(text.match(/"A": \{/g)).toHaveLength(depth);
			expect(text).toContain(`${"  ".repeat(depth + 2)}"A": {\n`);
		});

		it("should write Rojo's keys in Rojo's order", () => {
			const file = {
				globIgnorePaths: ["**/*.spec.luau"],
				emitLegacyScripts: false,
				servePort: 34873,
				tree: { $className: "DataModel" },
				name: "Game",
			} as RojoProjectFile;

			const keys = Object.keys(JSON.parse(ProjectText.of(file)));

			expect(keys).toEqual([
				"name",
				"tree",
				"servePort",
				"emitLegacyScripts",
				"globIgnorePaths",
			]);
		});

		describe("numbers", () => {
			const propertiesOf = (properties: Record<string, unknown>) =>
				ProjectText.of({
					tree: { $className: "Folder", $properties: properties },
				} as RojoProjectFile)
					.replace(/\s+/g, "")
					.replace(/^.*"\$properties":/, "")
					.replace(/\}\}$/, "");

			it.each([
				[{ P: 65 }, '{"P":65.0}'],
				[{ P: [1, 0.5, 3] }, '{"P":[1.0,0.5,3.0]}'],
				[
					{ P: { Vector3: [1, 2, 3] } },
					'{"P":{"Vector3":[1.0,2.0,3.0]}}',
				],
				[{ P: { Int32: 1 } }, '{"P":{"Int32":1}}'],
				[{ P: { Enum: 3 } }, '{"P":{"Enum":3}}'],
				[{ P: { BrickColor: 1 } }, '{"P":{"BrickColor":1}}'],
				[
					{ P: { Color3uint8: [255, 0, 0] } },
					'{"P":{"Color3uint8":[255,0,0]}}',
				],
				[
					{ P: { Vector3int16: [1, 2, 3] } },
					'{"P":{"Vector3int16":[1,2,3]}}',
				],
				[{ P: { UDim: [1, 1] } }, '{"P":{"UDim":[1.0,1]}}'],
				[
					{
						P: {
							UDim2: [
								[1, 1],
								[0, 2],
							],
						},
					},
					'{"P":{"UDim2":[[1.0,1],[0.0,2]]}}',
				],
				[
					{
						P: {
							Rect: [
								[0, 0],
								[1, 1],
							],
						},
					},
					'{"P":{"Rect":[[0.0,0.0],[1.0,1.0]]}}',
				],
				[
					{ P: { Float32: 0.123456789 } },
					'{"P":{"Float32":0.12345679}}',
				],
				[
					{ P: { Float64: 0.123456789 } },
					'{"P":{"Float64":0.123456789}}',
				],
				[{ P: { Float32: 0.1 } }, '{"P":{"Float32":0.1}}'],
				[
					{ P: { Vector3: [1e10, 0.1, 1] } },
					'{"P":{"Vector3":[10000000000.0,0.1,1.0]}}',
				],
				[{ P: { Float64: 1e16 } }, '{"P":{"Float64":1e16}}'],
				[
					{ P: { Float64: 1e15 } },
					'{"P":{"Float64":1000000000000000.0}}',
				],
				[{ P: { Float64: 0.00001 } }, '{"P":{"Float64":0.00001}}'],
				[{ P: { Float64: 1e-6 } }, '{"P":{"Float64":1e-6}}'],
				[{ P: { Float32: 1e13 } }, '{"P":{"Float32":1e13}}'],
				[{ P: { Float32: 1e12 } }, '{"P":{"Float32":1000000000000.0}}'],
				[{ P: { Float32: 1e-6 } }, '{"P":{"Float32":0.000001}}'],
				[{ P: { Float32: 1e-7 } }, '{"P":{"Float32":1e-7}}'],
				[{ P: { Float64: -0 } }, '{"P":{"Float64":-0.0}}'],
				[
					{ P: { Float32: 118.1619644165039 } },
					'{"P":{"Float32":118.161964}}',
				],
				[{ P: -2.5 }, '{"P":-2.5}'],
				[{ P: { Float32: -1e13 } }, '{"P":{"Float32":-1e13}}'],
				[{ P: Infinity }, '{"P":null}'],
				[
					{ P: { Attributes: { b: 1, a: { Float32: 2 } } } },
					'{"P":{"Attributes":{"a":{"Float32":2.0},"b":1.0}}}',
				],
				[{ P: { Attributes: 5 } }, '{"P":{"Attributes":5}}'],
				[{ P: { Float32: "x" } }, '{"P":{"Float32":"x"}}'],
				[{ P: { Vector3: "x" } }, '{"P":{"Vector3":"x"}}'],
				[{ P: { UDim: "x" } }, '{"P":{"UDim":"x"}}'],
				[{ P: { CFrame: 5 } }, '{"P":{"CFrame":5}}'],
				[{ P: "Voxel" }, '{"P":"Voxel"}'],
				[{ P: true }, '{"P":true}'],
			])("should write %j as %s", (properties, expected) => {
				expect(propertiesOf(properties)).toBe(expected);
			});

			it("should write the parts of a CFrame, a sequence and a ray as floats, in Rojo's order", () => {
				expect(
					propertiesOf({
						C: {
							CFrame: {
								orientation: [
									[1, 0, 0],
									[0, 1, 0],
									[0, 0, 1],
								],
								position: [1, 2, 3],
							},
						},
						N: {
							NumberSequence: {
								keypoints: [{ envelope: 0, value: 1, time: 0 }],
							},
						},
						R: { Ray: { direction: [0, 0, 1], origin: [0, 0, 0] } },
						S: {
							ColorSequence: {
								keypoints: [{ color: [1, 1, 1], time: 1 }],
							},
						},
					})
				).toBe(
					'{"C":{"CFrame":{"position":[1.0,2.0,3.0],"orientation":[[1.0,0.0,0.0],[0.0,1.0,0.0],[0.0,0.0,1.0]]}},' +
						'"N":{"NumberSequence":{"keypoints":[{"time":0.0,"value":1.0,"envelope":0.0}]}},' +
						'"R":{"Ray":{"origin":[0.0,0.0,0.0],"direction":[0.0,0.0,1.0]}},' +
						'"S":{"ColorSequence":{"keypoints":[{"time":1.0,"color":[1.0,1.0,1.0]}]}}}'
				);
			});

			it("should give a Font the cachedFaceId Rojo adds, and keep one it has", () => {
				expect(
					propertiesOf({
						A: {
							Font: {
								style: "Normal",
								weight: "Regular",
								family: "f",
							},
						},
						B: {
							Font: {
								family: "f",
								weight: "Bold",
								style: "Italic",
								cachedFaceId: "rbxassetid://5",
							},
						},
					})
				).toBe(
					'{"A":{"Font":{"family":"f","weight":"Regular","style":"Normal","cachedFaceId":null}},' +
						'"B":{"Font":{"family":"f","weight":"Bold","style":"Italic","cachedFaceId":"rbxassetid://5"}}}'
				);
			});

			it("should type the values of an Attributes property, sorted by name", () => {
				expect(
					propertiesOf({
						Attributes: {
							Vector: { Vector3: [4, 5, 6] },
							Hey: { String: "Grandma" },
						},
					})
				).toBe(
					'{"Attributes":{"Hey":{"String":"Grandma"},"Vector":{"Vector3":[4.0,5.0,6.0]}}}'
				);
			});

			it("should write attributes the same way", () => {
				const text = ProjectText.of({
					tree: {
						$className: "Folder",
						$attributes: {
							Count: 1,
							Typed: { Float32: 0 },
							Name: "x",
						},
					},
				} as RojoProjectFile).replace(/\s+/g, "");

				expect(text).toContain(
					'"$attributes":{"Count":1.0,"Name":"x","Typed":{"Float32":0.0}}'
				);
			});

			it("should not take the name of an Object method for a type", () => {
				expect(propertiesOf({ P: { constructor: 1 } })).toBe(
					'{"P":{"constructor":1}}'
				);
			});

			it("should leave a value of a type it doesn't know as it is", () => {
				expect(propertiesOf({ P: { Mystery: [1, 2] } })).toBe(
					'{"P":{"Mystery":[1,2]}}'
				);
			});
		});

		describe("sync rules", () => {
			it("should write a sync rule's keys in Rojo's order", () => {
				const text = ProjectText.of({
					tree: { $className: "Folder" },
					syncRules: [
						{
							suffix: ".s.luau",
							use: "text",
							exclude: "*.x",
							pattern: "*.t",
						},
					],
				} as RojoProjectFile);

				expect(
					Object.keys(JSON.parse(text).syncRules[0] as object)
				).toEqual(["pattern", "exclude", "use", "suffix"]);
			});

			it("should leave a sync rule that is not an object as it is", () => {
				const text = ProjectText.of({
					tree: { $className: "Folder" },
					syncRules: ["*.t"],
				} as unknown as RojoProjectFile);

				expect(JSON.parse(text).syncRules).toEqual(["*.t"]);
			});

			it("should write syncbackRules in Rojo's order, and the classes of ignoreProperties sorted", () => {
				const text = ProjectText.of({
					tree: { $className: "Folder" },
					syncbackRules: {
						ignoreReferents: true,
						syncUnscriptable: false,
						syncCurrentCamera: true,
						ignoreProperties: { Part: ["Z", "A"], Base: ["Q"] },
						ignorePaths: ["b", "a"],
						ignoreTrees: ["x"],
					},
				} as RojoProjectFile);

				const rules = JSON.parse(text).syncbackRules as Record<
					string,
					unknown
				>;
				expect(Object.keys(rules)).toEqual([
					"ignoreTrees",
					"ignorePaths",
					"ignoreProperties",
					"syncCurrentCamera",
					"syncUnscriptable",
					"ignoreReferents",
				]);
				expect(Object.keys(rules.ignoreProperties as object)).toEqual([
					"Base",
					"Part",
				]);
				expect(
					(rules.ignoreProperties as Record<string, string[]>).Part
				).toEqual(["Z", "A"]);
			});
		});

		describe("ofConfig", () => {
			const ROGEN = ["sourcePaths", "routes", "compiledPath"];

			const keysOf = (text: string) => Object.keys(JSON.parse(text));

			it("should write the given keys in their order before the tree, then any other key", () => {
				const text = ProjectText.ofConfig(
					{
						other: 1,
						compiledPath: "out",
						routes: {},
						sourcePaths: ["src"],
						globIgnorePaths: ["x"],
						tree: {},
						$schema: "s",
					},
					ROGEN
				);

				expect(keysOf(text)).toEqual([
					"$schema",
					"sourcePaths",
					"routes",
					"compiledPath",
					"tree",
					"globIgnorePaths",
					"other",
				]);
			});

			it("should sort the children of the tree", () => {
				const text = ProjectText.ofConfig(
					{
						tree: {
							b: { $className: "Folder" },
							a: { $className: "Folder" },
						},
					},
					ROGEN
				);

				expect(Object.keys(JSON.parse(text).tree)).toEqual(["a", "b"]);
			});

			it("should leave the order of routes and the values of Rogen's keys as they are", () => {
				const text = ProjectText.ofConfig(
					{
						routes: { server: "A", "*": "B", client: "C" },
					},
					ROGEN
				);

				expect(Object.keys(JSON.parse(text).routes)).toEqual([
					"server",
					"*",
					"client",
				]);
			});

			it("should write the same text as a project file when there are no Rogen keys", () => {
				const file = {
					name: "Game",
					tree: { $className: "DataModel" },
					servePort: 1,
				} as RojoProjectFile;

				expect(ProjectText.ofConfig({ ...file }, ROGEN)).toBe(
					ProjectText.of(file)
				);
			});
		});

		it("should leave a serveAddress that is not an IP address as it is", () => {
			const text = ProjectText.of({
				tree: { $className: "Folder" },
				serveAddress: "localhost",
			} as RojoProjectFile);

			expect(JSON.parse(text).serveAddress).toBe("localhost");
		});

		describe("comments", () => {
			const formatted = (text: string) =>
				ProjectText.ofConfig(
					parseJsonc(text).value as Record<string, unknown>,
					[],
					undefined,
					JsoncComments.of(text)
				);

			it("should indent the later lines of a block comment at the end of a line, and leave its empty lines empty", () => {
				const text =
					'{\n    "name": "Game", /* one\n\n         two */\n    "tree": {}\n}';

				expect(formatted(text)).toBe(
					'{\n  "name": "Game", /* one\n\n       two */\n  "tree": {}\n}'
				);
			});

			it("should leave the empty lines of a comment before a closing brace empty", () => {
				const text =
					'{\n  "name": "Game",\n  "tree": {\n    "A": {}\n    /* end\n\n       here */\n  }\n}';

				expect(formatted(text)).toBe(text);
			});

			it("should keep a comment inside an empty object", () => {
				const text =
					'{\n  "name": "Game",\n  "tree": {\n    // none\n  }\n}';

				expect(formatted(text)).toBe(text);
			});
		});

		it("should indent with two spaces and end without a newline", () => {
			const text = ProjectText.of({ tree: { $className: "DataModel" } });

			expect(text).toBe(
				`{\n  "tree": {\n    "$className": "DataModel"\n  }\n}`
			);
		});

		it("should leave the name out when the file has none", () => {
			const text = ProjectText.of({ tree: {} });

			expect(text).not.toContain('"name"');
		});

		it("should write a node's keys around its children in Rojo's order", () => {
			const text = ProjectText.of({
				tree: {
					$path: "src",
					$ignoreUnknownInstances: false,
					$attributes: { B: 1, A: 2 },
					$properties: { Name: "x" },
					Zeta: {},
					$className: "Folder",
					Alpha: {},
					$id: "id",
				},
			});

			expect(Object.keys(JSON.parse(text).tree)).toEqual([
				"$className",
				"$id",
				"Alpha",
				"Zeta",
				"$properties",
				"$attributes",
				"$ignoreUnknownInstances",
				"$path",
			]);
			expect(Object.keys(JSON.parse(text).tree.$attributes)).toEqual([
				"A",
				"B",
			]);
		});

		it("should sort children as text, so 10 comes before 9", () => {
			const text = ProjectText.of({
				tree: { "9": {}, "10": {}, b: {}, a: {} },
			});

			expect(
				[...text.matchAll(/^ {4}"([^"]+)": \{\}/gm)].map(
					([, name]) => name
				)
			).toEqual(["10", "9", "a", "b"]);
		});

		it("should write empty objects and lists on one line", () => {
			const text = ProjectText.of({
				tree: { Workspace: {} },
				servePlaceIds: [],
			});

			expect(text).toContain('"Workspace": {}');
			expect(text).toContain('"servePlaceIds": []');
		});

		it("should leave out the lists and maps Rojo leaves out when they are empty", () => {
			const text = ProjectText.of({
				tree: {
					$className: "Folder",
					$properties: {},
					$attributes: {},
				},
				serveAllowedHosts: [],
				globIgnorePaths: [],
				syncRules: [],
				syncbackRules: {
					ignoreTrees: [],
					ignorePaths: [],
					ignoreProperties: {},
				},
			} as RojoProjectFile);

			expect(JSON.parse(text)).toEqual({
				tree: { $className: "Folder" },
				syncbackRules: {},
			});
		});

		it("should write a $path with slashes", () => {
			const text = ProjectText.of({
				tree: {
					A: { $path: "src\\shared" },
					B: { $path: { optional: "src\\opt" } },
				},
			} as RojoProjectFile);

			expect(JSON.parse(text).tree).toEqual({
				A: { $path: "src/shared" },
				B: { $path: { optional: "src/opt" } },
			});
		});

		it("should write each place ID once, in the order first written", () => {
			const text = ProjectText.of({
				tree: {},
				servePlaceIds: [5, 3, 3, 9],
				blockedPlaceIds: [2, 2],
			} as RojoProjectFile);

			expect(JSON.parse(text)).toMatchObject({
				servePlaceIds: [5, 3, 9],
				blockedPlaceIds: [2],
			});
		});

		it.each([
			["0:0:0:0:0:0:0:1", "::1"],
			["2001:0db8:0:0:0:0:0:1", "2001:db8::1"],
			["127.0.0.1", "127.0.0.1"],
		])("should write the address %s as %s", (written, printed) => {
			const text = ProjectText.of({
				tree: {},
				serveAddress: written,
			});

			expect(JSON.parse(text).serveAddress).toBe(printed);
		});

		it("should sort children by their UTF-8 bytes, which differs from UTF-16 order past the basic plane", () => {
			const text = ProjectText.of({
				tree: { "\u{1F600}": {}, "\uFF41": {}, a: {} },
			});

			expect(Object.keys(JSON.parse(text).tree)).toEqual([
				"a",
				"\uFF41",
				"\u{1F600}",
			]);
		});

		it("should sort a child whose key starts with $ with the other children, as Rojo does", () => {
			const text = ProjectText.of({
				tree: {
					$path: "x",
					zed: { $className: "Folder" },
					$Foo: { Z: {}, $path: "y", A: {} },
					Abc: { $className: "Folder" },
					$className: "ReplicatedStorage",
				},
			});

			const tree = JSON.parse(text).tree;
			expect(Object.keys(tree)).toEqual([
				"$className",
				"$Foo",
				"Abc",
				"zed",
				"$path",
			]);
			expect(Object.keys(tree.$Foo)).toEqual(["A", "Z", "$path"]);
		});

		it("should keep a child that is not a node, and a node key it doesn't know, as they are", () => {
			const text = ProjectText.of({
				tree: {
					Odd: 1,
					$extra: true,
					$properties: "x",
				} as unknown as RojoNode,
			});

			expect(JSON.parse(text).tree).toEqual({
				Odd: 1,
				$properties: "x",
				$extra: true,
			});
			expect(Object.keys(JSON.parse(text).tree)).toEqual([
				"Odd",
				"$properties",
				"$extra",
			]);
		});

		it("should keep a key Rojo doesn't know after the ones it does", () => {
			const text = ProjectText.of({
				extra: 1,
				tree: {},
				servePort: 1,
			} as unknown as RojoProjectFile);

			expect(Object.keys(JSON.parse(text))).toEqual([
				"tree",
				"servePort",
				"extra",
			]);
		});
	});

	describeWithRojo("against rojo fmt-project", () => {
		it("should write what fmt-project would leave unchanged", () => {
			const dir = makeRojoDir("rogen-fmt-");
			try {
				const file = path.join(dir, "default.project.json");
				fs.writeFileSync(
					file,
					ProjectText.of({
						name: "Game",
						tree: {
							Workspace: { $className: "Workspace" },
							$className: "DataModel",
							ReplicatedStorage: {
								$path: { optional: "src" },
								$className: "ReplicatedStorage",
								Packages: { $path: "Packages" },
							},
							ServerScriptService: {
								$path: "server",
							},
							"10": { $className: "Folder" },
							"9": { $className: "Folder" },
						},
						servePort: 34873,
						emitLegacyScripts: false,
						globIgnorePaths: ["**/*.spec.luau"],
						syncRules: [
							{
								pattern: "*.t",
								exclude: "*.x",
								use: "text",
								suffix: ".s",
							},
						],
						syncbackRules: {
							ignoreTrees: ["x"],
							ignorePaths: ["p", "a"],
							ignoreProperties: { Base: ["Q"], Part: ["Z", "A"] },
							syncCurrentCamera: true,
							syncUnscriptable: false,
							ignoreReferents: true,
						},
					} as RojoProjectFile)
				);
				const before = fs.readFileSync(file, "utf8");

				runRojo(dir, ["fmt-project"]);

				expect(fs.readFileSync(file, "utf8")).toBe(before);
			} finally {
				fs.rmSync(dir, { recursive: true, force: true });
			}
		});

		it("should write what fmt-project would from a file written by hand", () => {
			const dir = makeRojoDir("rogen-fmt-");
			try {
				const file = path.join(dir, "default.project.json");
				const written = {
					name: "Game",
					servePlaceIds: [7, 7],
					serveAddress: "0:0:0:0:0:0:0:1",
					serveAllowedHosts: [],
					syncRules: [],
					syncbackRules: { ignoreTrees: [], ignoreProperties: {} },
					tree: {
						$className: "DataModel",
						$properties: {},
						"\u{1F600}": { $className: "Folder" },
						"\uFF41": { $path: "src\\shared" },
					},
				};
				fs.writeFileSync(file, JSON.stringify(written));

				runRojo(dir, ["fmt-project"]);

				expect(ProjectText.of(written as RojoProjectFile)).toBe(
					fs.readFileSync(file, "utf8")
				);
			} finally {
				fs.rmSync(dir, { recursive: true, force: true });
			}
		});

		it("should write the numbers of properties and attributes as fmt-project does", () => {
			const properties: Record<string, unknown> = {
				Bare: 65,
				BareFloat: 1.5,
				BareList: [1, 2, 3],
				BareHuge: 1e21,
				BareSmall: 1e-7,
				BareText: "Voxel",
				Axes: { Axes: ["X", "Y"] },
				Bool: { Bool: true },
				BrickColor: { BrickColor: 1 },
				CFrame: {
					CFrame: {
						position: [1, 2, 3],
						orientation: [
							[1, 0, 0],
							[0, 1, 0],
							[0, 0, 1],
						],
					},
				},
				Color3: { Color3: [1, 0.25, 0] },
				Color3uint8: { Color3uint8: [255, 0, 0] },
				ColorSequence: {
					ColorSequence: {
						keypoints: [{ time: 0, color: [1, 1, 1] }],
					},
				},
				Enum: { Enum: 1 },
				Float32: { Float32: 0.123456789 },
				Float32Big: { Float32: 1e13 },
				Float32Small: { Float32: 1e-7 },
				Float64: { Float64: 0.1 },
				Float64Big: { Float64: 123456789012345680 },
				Float64Whole: { Float64: 1e15 },
				Font: {
					Font: {
						family: "rbxasset://f.json",
						weight: "Bold",
						style: "Normal",
					},
				},
				Int32: { Int32: 1 },
				Int64: { Int64: 1 },
				NumberRange: { NumberRange: [0, 1] },
				NumberSequence: {
					NumberSequence: {
						keypoints: [{ time: 0, value: 1, envelope: 0 }],
					},
				},
				Ray: { Ray: { origin: [0, 0, 0], direction: [0, 0, 1] } },
				Rect: {
					Rect: [
						[0, 0],
						[1, 1],
					],
				},
				Region3: {
					Region3: [
						[0, 0, 0],
						[1, 1, 1],
					],
				},
				Region3int16: {
					Region3int16: [
						[0, 0, 0],
						[1, 1, 1],
					],
				},
				Tags: { Tags: ["a"] },
				UDim: { UDim: [0.5, 3] },
				UDim2: {
					UDim2: [
						[1, 1],
						[0.5, 2],
					],
				},
				Vector2: { Vector2: [1, 1] },
				Vector2int16: { Vector2int16: [1, 1] },
				Vector3: { Vector3: [1, 0.1, 1e10] },
				Vector3int16: { Vector3int16: [1, 1, 1] },
				Attributes: {
					Vector: { Vector3: [4, 5, 6] },
					Hey: { String: "Grandma" },
				},
			};
			const dir = makeRojoDir("rogen-fmt-numbers-");
			try {
				const file = path.join(dir, "default.project.json");
				const project = {
					name: "Game",
					tree: {
						$className: "Folder",
						$properties: properties,
						$attributes: {
							Count: 1,
							Fraction: 0.5,
							Name: "x",
							Typed: { Float32: 0 },
							Udim: { UDim: [0, 0] },
						},
					},
				};
				fs.writeFileSync(file, JSON.stringify(project));

				const ran = runRojo(dir, ["fmt-project"]);
				expect(ran.stderr).toBe("");

				expect(ProjectText.of(project as RojoProjectFile)).toBe(
					fs.readFileSync(file, "utf8")
				);
			} finally {
				fs.rmSync(dir, { recursive: true, force: true });
			}
		});
	});

	describe("WrittenTree", () => {
		const source = [
			"{",
			'\t"name": "game",',
			'\t"tree": {',
			'\t\t"$className": "DataModel",',
			"\t\t// the sky",
			'\t\t"Workspace": {',
			'\t\t\t"$properties": { "Gravity": 50, },',
			'\t\t\t"Baseplate": { "$className": "Part", "$properties": { "Size": [512, 20, 512] } }',
			"\t\t},",
			'\t\t"Lighting": { "$properties": { "Brightness": 2 } }',
			"\t}",
			"}",
			"",
		].join("\n");
		const textOf = (tree: unknown) =>
			ProjectText.ofConfig(
				{ name: "game", tree },
				[],
				WrittenTree.of(source)
			);

		it("should print an unchanged tree as it was written, but for the indentation", () => {
			const tree = (parseJsonc(source).value as { tree: unknown }).tree;

			const text = textOf(tree);

			expect(text).toContain('"Gravity": 50, }');
			expect(text).toContain('"Size": [512, 20, 512]');
			expect(text).toContain("// the sky");
			expect(text).not.toContain("\t");
			expect(text).not.toContain("50.0");
		});

		it("should print a changed value outside the properties as it is", () => {
			const text = ProjectText.ofConfig(
				{
					tree: { $className: "Model", $properties: { Speed: 4.5 } },
				},
				[],
				WrittenTree.of(
					'{\n"tree": {\n"$className": "Folder",\n"$properties": { "Speed": 4.5 }\n}\n}'
				)
			);

			expect(text).toContain('"$className": "Model"');
		});

		it("should print a changed attribute as a float too", () => {
			const text = ProjectText.ofConfig(
				{
					tree: {
						$className: "Folder",
						$attributes: { Speed: 5 },
					},
				},
				[],
				WrittenTree.of(
					'{\n"tree": {\n"$className": "Folder",\n"$attributes": { "Speed": 4.5 }\n}\n}'
				)
			);

			expect(text).toContain('"Speed": 5.0');
		});

		it("should keep the order of the keys, and only print what changed afresh", () => {
			const tree = {
				$className: "DataModel",
				Workspace: {
					$properties: { Gravity: 50 },
					Baseplate: {
						$className: "Part",
						$properties: { Size: [512, 20, 512] },
					},
				},
				Lighting: { $properties: { Brightness: 2 } },
				ReplicatedStorage: {},
			};

			const names = Object.keys(
				JSON.parse(
					textOf(tree)
						.replace(/\/\/.*\n/, "")
						.replace(", }", " }")
				).tree
			);

			expect(names).toEqual([
				"$className",
				"Workspace",
				"Lighting",
				"ReplicatedStorage",
			]);
		});

		it("should put a key the file lacks where the printer puts it among the keys that are written", () => {
			const text = ProjectText.ofConfig(
				{
					tree: {
						$className: "Folder",
						Kept: {
							$path: "kept",
							$custom: 1,
							$properties: { A: 1 },
						},
						Aaa: {},
						$properties: { Size: 1 },
					},
				},
				[],
				WrittenTree.of(
					[
						"{",
						'  "tree": {',
						'    "$className": "Folder",',
						'    "Kept": {',
						'      "$custom": 1,',
						'      "$path": "kept"',
						"    }",
						"  }",
						"}",
					].join("\n")
				)
			);

			expect(Object.keys(JSON.parse(text).tree)).toEqual([
				"$className",
				"Kept",
				"Aaa",
				"$properties",
			]);
			expect(Object.keys(JSON.parse(text).tree.Kept)).toEqual([
				"$properties",
				"$custom",
				"$path",
			]);
		});

		it("should drop a node the tree no longer has", () => {
			const tree = {
				$className: "DataModel",
				Lighting: { $properties: { Brightness: 2 } },
			};

			const text = textOf(tree);

			expect(text).not.toContain("Workspace");
			expect(text).toContain('"Brightness": 2 }');
		});

		it("should print a node afresh when the file repeats a key in it", () => {
			const repeated =
				'{"tree": {\n"$className": "DataModel", "A": {"x": 1}, "A": {"x": 2}}}';

			const text = ProjectText.ofConfig(
				{ tree: { $className: "DataModel", A: { x: 3 } } },
				[],
				WrittenTree.of(repeated)
			);

			expect(text.match(/"A"/g)).toHaveLength(1);
		});

		it("should leave no whitespace on an empty line, and read the indentation from a key, not a comment", () => {
			const text = ProjectText.ofConfig(
				{ tree: { A: { x: 1 } } },
				[],
				WrittenTree.of(
					'{\n/*\n * note\n */\n    "tree": {\n        "A": {\n\n            "x": 1\n        }\n    }\n}\n'
				)
			);

			expect(text).toContain('"A": {\n\n      "x": 1\n    }');
			expect(text).not.toMatch(/[ \t]\n/);
		});

		it("should print a tree written on one line as fmt-project would", () => {
			const oneLine =
				'{"name":"game","tree":{"$className":"DataModel","Workspace":{"$properties":{"Gravity":50}},"ReplicatedStorage":{"Packages":{"$path":"Packages"}}}}';
			const config = parseJsonc(oneLine).value as Record<string, unknown>;

			const text = ProjectText.ofConfig(
				config,
				[],
				WrittenTree.of(oneLine)
			);

			expect(text).toBe(ProjectText.ofConfig(config, []));
		});

		it("should print a value that changed type or content afresh", () => {
			const text = textOf({
				$className: "DataModel",
				Workspace: {
					$properties: { Gravity: 60 },
					Baseplate: {
						$className: "Part",
						$properties: { Size: [1, 2, 3] },
					},
				},
				Lighting: { $properties: { Brightness: 2 } },
			});

			expect(text).toContain('"Gravity": 60.0\n');
			expect(text).toContain('"Size": [\n');
			expect(text).toContain('"Brightness": 2 }');
		});

		it("should keep the lines of a tree written without indentation as they are", () => {
			const flat =
				'{"tree": {\n"$className": "DataModel",\n"A": {\n"x": 1\n}\n}}';

			const text = ProjectText.ofConfig(
				parseJsonc(flat).value as Record<string, unknown>,
				[],
				WrittenTree.of(flat)
			);

			expect(text).toBe(
				'{\n  "tree": {\n  "$className": "DataModel",\n  "A": {\n  "x": 1\n  }\n  }\n}'
			);
		});

		it("should be undefined for a text that holds no tree", () => {
			expect(WrittenTree.of("{}")).toBeUndefined();
			expect(WrittenTree.of("{")).toBeUndefined();
		});
	});
});
