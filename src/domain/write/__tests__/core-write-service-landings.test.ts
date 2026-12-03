import { MemoryFileSystemService } from "../../../platform/file-system/memory-file-system-service.js";
import {
	ResolvedConfigSpec,
	selectionOf,
} from "../../config/__tests__/mock-config-service.js";
import {
	abs,
	absPosix,
	configOf as baseConfigOf,
	writeFiles,
	writeServiceOf,
} from "./fixtures.js";

const configOf = (overrides: ResolvedConfigSpec = {}) =>
	baseConfigOf({
		routes: {
			Server: "ServerScriptService",
			"*": "ReplicatedStorage/Shared",
		},
		...overrides,
	});

const mounting = (...paths: string[]) => ({
	name: "game",
	tree: {
		$className: "DataModel",
		ReplicatedStorage: Object.fromEntries(
			paths.map((mounted, at) => [`M${at}`, { $path: mounted }])
		),
	},
});

describe("CoreWriteService.landings", () => {
	let fs: MemoryFileSystemService;

	const landings = async (
		asked: string[] = [],
		overrides: ResolvedConfigSpec = {}
	) =>
		(
			await writeServiceOf(fs).landings(
				selectionOf(configOf(overrides)),
				asked.map((file) => absPosix(file))
			)
		).unwrap();

	const instancesOf = (
		files: readonly { instancePath: readonly string[] }[]
	) => files.map(({ instancePath }) => instancePath.join("/")).sort();

	beforeEach(() => {
		fs = new MemoryFileSystemService();
	});

	describe("the files the project file places below the source paths", () => {
		it("should list each with the kind of code it is", async () => {
			await writeFiles(
				fs,
				"src/Util.luau",
				"src/Run.server.luau",
				"src/Data.json",
				"src/README.md"
			);

			const { placed } = await landings();

			expect(placed).toHaveLength(3);
			expect(placed).toEqual(
				expect.arrayContaining([
					{
						source: absPosix("src/Util.luau"),
						instancePath: ["ReplicatedStorage", "Shared", "Util"],
						code: "module",
					},
					{
						source: absPosix("src/Run.server.luau"),
						instancePath: ["ServerScriptService", "Run"],
						code: "script",
					},
					{
						source: absPosix("src/Data.json"),
						instancePath: ["ReplicatedStorage", "Shared", "Data"],
						code: "module",
					},
				])
			);
		});

		it("should list the files of a mounted folder by their folders", async () => {
			await writeFiles(
				fs,
				"src/Lib/init.luau",
				"src/Lib/Sub/A.luau",
				"src/Lib/Sub/init.meta.json",
				"src/Lib/Sub/A.meta.json",
				"src/Lib/Sub/skipped.bak"
			);

			const landed = await landings([], {
				project: mounting("src/Lib"),
			});

			expect(instancesOf(landed.placed)).toEqual([
				"ReplicatedStorage/M0",
				"ReplicatedStorage/M0/Sub/A",
			]);
		});

		it("should leave out a file the project ignores", async () => {
			await writeFiles(fs, "src/Lib/A.luau", "src/Lib/B.luau");

			const landed = await landings([], {
				ignored: [absPosix("src/Lib/B.luau")],
				project: mounting("src/Lib"),
			});

			expect(landed.placed.map(({ source }) => source)).toEqual([
				absPosix("src/Lib/A.luau"),
			]);
		});

		it("should name a compiled file by the path Rojo reads", async () => {
			await writeFiles(fs, "src/Shop/util.ts", "out/Shop/util.luau");

			const landed = await landings([], { compiledPath: abs("out") });

			expect(landed.placed.map(({ source }) => source)).toEqual([
				absPosix("out/Shop/util.luau"),
			]);
		});

		it("should leave out what a mount outside the source paths holds", async () => {
			await writeFiles(fs, "src/A.luau", "Packages/B.luau");

			const landed = await landings([], {
				project: mounting("Packages"),
			});

			expect(landed.placed.map(({ source }) => source)).toEqual([
				absPosix("src/A.luau"),
			]);
		});

		it("should leave out a mounted file that isn't there", async () => {
			await writeFiles(fs, "src/A.luau");

			const landed = await landings([], {
				project: mounting("src/Missing.luau"),
			});

			expect(landed.placed.map(({ source }) => source)).toEqual([
				absPosix("src/A.luau"),
			]);
		});

		it("should leave out a folder that holds a project file, but for the project file of the mount", async () => {
			await writeFiles(
				fs,
				"src/Lib/default.project.json",
				"src/Lib/A.luau",
				"src/Pkg/Pkg.project.json",
				"src/Pkg/Sub/default.project.json",
				"src/Pkg/Sub/B.luau"
			);

			const landed = await landings([], {
				project: mounting("src/Lib", "src/Pkg"),
			});

			expect(landed.placed).toEqual([
				{
					source: absPosix("src/Lib/default.project.json"),
					instancePath: ["ReplicatedStorage", "M0"],
				},
			]);
		});
	});

	describe("an asked file", () => {
		const project = {
			name: "game",
			tree: {
				$className: "DataModel",
				ReplicatedStorage: {
					Packages: { $path: "Packages" },
					Copy: { $path: "Packages/Sub" },
				},
				Workspace: { $path: "Map.rbxm" },
			},
		};

		beforeEach(() =>
			writeFiles(fs, "src/Util.luau", "Packages/Sub/B.luau", "Map.rbxm")
		);

		it("should be put at every instance the mounts put it", async () => {
			expect(
				(
					await landings(["Packages/Sub/B.luau", "Map.rbxm"], {
						project,
					})
				).mounted
			).toEqual([
				{
					source: absPosix("Packages/Sub/B.luau"),
					instancePath: ["ReplicatedStorage", "Packages", "Sub", "B"],
					code: "module",
				},
				{
					source: absPosix("Packages/Sub/B.luau"),
					instancePath: ["ReplicatedStorage", "Copy", "B"],
					code: "module",
				},
				{
					source: absPosix("Map.rbxm"),
					instancePath: ["Workspace"],
				},
			]);
		});

		it("should not be put anywhere when the written project ignores it", async () => {
			expect(
				(
					await landings(["Packages/Sub/B.luau", "Map.rbxm"], {
						project: {
							...project,
							globIgnorePaths: ["Packages/Sub/*.luau"],
						},
					})
				).mounted
			).toEqual([
				{
					source: absPosix("Map.rbxm"),
					instancePath: ["Workspace"],
				},
			]);
		});

		it("should not be put anywhere when no mount holds it, or none reads it", async () => {
			await writeFiles(fs, "Packages/Skipped.bak");

			expect(
				(
					await landings(["README.md", "Packages/Skipped.bak"], {
						project,
					})
				).mounted
			).toEqual([]);
		});
	});

	describe("a project file near a mount", () => {
		it("should leave unsure a file below a folder that holds a project file", async () => {
			await writeFiles(
				fs,
				"src/Packages/Pkg/default.project.json",
				"src/Packages/Pkg/src/init.luau",
				"src/Packages/Top.luau"
			);

			const landed = await landings(
				[
					"src/Packages/Pkg/src/init.luau",
					"src/Packages/Pkg/default.project.json",
					"src/Packages/Top.luau",
				],
				{ project: mounting("src/Packages") }
			);

			expect(landed.unsure).toEqual([
				absPosix("src/Packages/Pkg/src/init.luau"),
				absPosix("src/Packages/Pkg/default.project.json"),
			]);
			expect(landed.mounted).toEqual([
				{
					source: absPosix("src/Packages/Top.luau"),
					instancePath: ["ReplicatedStorage", "M0", "Top"],
					code: "module",
				},
			]);
		});

		it("should leave unsure a file beside a project file the tree mounts", async () => {
			await writeFiles(
				fs,
				"src/vendor/Pkg.project.json",
				"src/vendor/lib/A.luau",
				"src/other/B.luau"
			);

			const landed = await landings(
				["src/vendor/lib/A.luau", "src/other/B.luau"],
				{
					project: mounting("src/vendor/Pkg.project.json"),
				}
			);

			expect(landed.unsure).toEqual([absPosix("src/vendor/lib/A.luau")]);
		});

		it("should make the instance the tree gives a mounted project file", async () => {
			await writeFiles(fs, "src/vendor/Pkg.project.json");

			const landed = await landings(["src/vendor/Pkg.project.json"], {
				project: mounting("src/vendor/Pkg.project.json"),
			});

			expect(landed.mounted).toEqual([
				{
					source: absPosix("src/vendor/Pkg.project.json"),
					instancePath: ["ReplicatedStorage", "M0"],
				},
			]);
			expect(landed.unsure).toEqual([]);
		});

		it("should make the instance of the mount of the folder that holds it", async () => {
			await writeFiles(
				fs,
				"src/vendor/default.project.json",
				"src/vendor/Other.luau"
			);

			const landed = await landings(
				["src/vendor/default.project.json", "src/vendor/Other.luau"],
				{ project: mounting("src/vendor") }
			);

			expect(landed.mounted).toEqual([
				{
					source: absPosix("src/vendor/default.project.json"),
					instancePath: ["ReplicatedStorage", "M0"],
				},
			]);
			expect(landed.unsure).toEqual([absPosix("src/vendor/Other.luau")]);
		});
	});

	it("should add up the files of every config", async () => {
		await writeFiles(fs, "src/Util.luau");

		const landed = (
			await writeServiceOf(fs).landings(
				selectionOf(
					configOf({ file: abs("a.rogen.json") }),
					configOf({ file: abs("b.rogen.json") })
				),
				[]
			)
		).unwrap();

		expect(landed.placed).toHaveLength(2);
	});

	it("should fail where the project file stops at an error in the code", async () => {
		await writeFiles(fs, "src/init.luau");

		const failed = await writeServiceOf(fs).landings(
			selectionOf(configOf()),
			[]
		);

		expect(failed.isErr()).toBe(true);
	});

	it("should fail where the tree can't be placed", async () => {
		await writeFiles(fs, "src/Util.luau");

		const failed = await writeServiceOf(fs).landings(
			selectionOf(
				configOf({
					project: {
						name: "game",
						tree: {
							$className: "DataModel",
							ReplicatedStorage: { Code: { $path: "src" } },
						},
					},
				})
			),
			[]
		);

		expect(failed.isErr()).toBe(true);
	});
});
