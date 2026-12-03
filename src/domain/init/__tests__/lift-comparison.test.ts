import path from "path";
import { toPosix } from "../../../base/path.js";
import { LandedFile } from "../../write/write-service.js";
import { LiftComparison } from "../lift-comparison.js";

const directory = path.resolve("/mock/game");
const at = (file: string) => toPosix(path.join(directory, file));

interface Node {
	name: string;
	className: string;
	filePaths?: string[];
	children?: Node[];
}

const sourcemap = (...children: Node[]): string =>
	JSON.stringify({
		name: "game",
		className: "DataModel",
		filePaths: ["default.project.json"],
		children,
	});

const folder = (name: string, ...children: Node[]): Node => ({
	name,
	className: "Folder",
	children,
});

const module = (name: string, file: string): Node => ({
	name,
	className: "ModuleScript",
	filePaths: [file],
});

const landed = (
	file: string,
	instancePath: string[],
	code?: LandedFile["code"]
): LandedFile => ({
	source: at(file),
	instancePath,
	...(code && { code }),
});

describe("LiftComparison", () => {
	const shared = sourcemap(
		folder("ReplicatedStorage", module("Util", "src/Util.luau"))
	);

	const compare = (
		map: string,
		placed: LandedFile[],
		{
			mounted,
			unsure = [],
		}: { mounted?: LandedFile[]; unsure?: string[] } = {}
	) => {
		const comparison = LiftComparison.of(map, directory, [])!;
		return comparison.differences({
			placed,
			mounted:
				mounted ??
				placed.filter(({ source }) =>
					comparison.files.includes(source)
				),
			unsure: unsure.map(at),
		});
	};

	describe("of", () => {
		it("should read nothing from output that is not JSON", () => {
			expect(
				LiftComparison.of("Rojo 7.7.1", directory, [])
			).toBeUndefined();
		});

		it("should read nothing from JSON that is not a sourcemap", () => {
			expect(LiftComparison.of("null", directory, [])).toBeUndefined();
			expect(
				LiftComparison.of('{"name":"a"}', directory, [])
			).toBeUndefined();
			expect(
				LiftComparison.of(
					'{"name":"a","className":"Folder","children":{}}',
					directory,
					[]
				)
			).toBeUndefined();
		});

		it("should list each file Rojo reads once, by its path in the folder", () => {
			const comparison = LiftComparison.of(
				sourcemap(
					folder(
						"ReplicatedStorage",
						module("A", "src/A.luau"),
						module("B", "src/A.luau"),
						{
							name: "C",
							className: "Folder",
							filePaths: ["src/C/init.meta.json"],
						}
					)
				),
				directory,
				[]
			)!;

			expect(comparison.files).toEqual([at("src/A.luau")]);
		});

		it("should read a sourcemap with no children", () => {
			expect(
				LiftComparison.of(
					'{"name":"a","className":"DataModel"}',
					directory,
					[]
				)!.files
			).toEqual([]);
		});

		it("should follow the renames the plan makes", () => {
			const comparison = LiftComparison.of(
				sourcemap(
					folder(
						"ReplicatedStorage",
						module("A", "src/Shared/A.luau"),
						module("B", "src/other/B.luau"),
						module("C", "src/Shared.luau")
					)
				),
				directory,
				[{ from: "src/Shared", to: "src/shared" }]
			)!;

			expect(comparison.files).toEqual([
				at("src/shared/A.luau"),
				at("src/other/B.luau"),
				at("src/Shared.luau"),
			]);
		});
	});

	describe("differences", () => {
		const util = ["ReplicatedStorage", "Util"];

		it("should find none when every file lands where Rojo put it", () => {
			expect(compare(shared, [landed("src/Util.luau", util)])).toEqual(
				[]
			);
		});

		it("should say what Rojo puts where the config places nothing", () => {
			expect(compare(shared, [])).toEqual([
				"ReplicatedStorage/Util: Rojo puts src/Util.luau here; the lifted config doesn't place it.",
			]);
		});

		it("should say where the config puts a file Rojo put elsewhere, and that Rojo didn't put it there", () => {
			expect(
				compare(shared, [
					landed("src/Util.luau", ["ServerStorage", "Util"]),
				])
			).toEqual([
				"ReplicatedStorage/Util: Rojo puts src/Util.luau here; the lifted config puts it at ServerStorage/Util.",
			]);
		});

		it("should name every place the config puts a file, once", () => {
			const elsewhere = landed("src/Util.luau", [
				"ServerStorage",
				"Util",
			]);

			expect(
				compare(shared, [elsewhere], {
					mounted: [
						elsewhere,
						elsewhere,
						landed("src/Util.luau", ["Workspace", "Util"]),
					],
				})
			).toEqual([
				"ReplicatedStorage/Util: Rojo puts src/Util.luau here; the lifted config puts it at ServerStorage/Util or Workspace/Util.",
			]);
		});

		it("should say what the config places that Rojo never read", () => {
			expect(
				compare(shared, [
					landed("src/Util.luau", util),
					landed("src/tests/Run.server.luau", [
						"ServerScriptService",
						"Run",
					]),
				])
			).toEqual([
				"ServerScriptService/Run: the lifted config puts src/tests/Run.server.luau here; Rojo doesn't.",
			]);
		});

		it("should accept a file put where Rojo put it and also elsewhere", () => {
			expect(
				compare(shared, [landed("src/Util.luau", util)], {
					mounted: [
						landed("src/Util.luau", util),
						landed("src/Util.luau", ["Workspace", "Util"]),
					],
				})
			).toEqual([]);
		});

		it("should say when a file is put once that Rojo put twice there", () => {
			const map = sourcemap(
				folder("ReplicatedStorage", module("Util", "src/Util.luau")),
				folder("ReplicatedStorage", module("Util", "src/Util.luau")),
				folder("ReplicatedStorage", module("Util", "src/Util.luau"))
			);

			expect(compare(map, [landed("src/Util.luau", util)])).toEqual([
				"ReplicatedStorage/Util: Rojo puts src/Util.luau here 3 times; the lifted config puts it once.",
			]);
			expect(
				compare(map, [landed("src/Util.luau", util)], {
					mounted: [
						landed("src/Util.luau", util),
						landed("src/Util.luau", util),
					],
				})
			).toEqual([
				"ReplicatedStorage/Util: Rojo puts src/Util.luau here 3 times; the lifted config puts it 2 times.",
			]);
			expect(
				compare(map, [landed("src/Util.luau", util)], {
					mounted: [
						landed("src/Util.luau", util),
						landed("src/Util.luau", util),
						landed("src/Util.luau", util),
					],
				})
			).toEqual([]);
		});

		it("should say when a file is put more times than Rojo put it", () => {
			const map = sourcemap(
				folder("ReplicatedStorage", module("Util", "src/Util.luau"))
			);

			expect(
				compare(map, [landed("src/Util.luau", util)], {
					mounted: [
						landed("src/Util.luau", util),
						landed("src/Util.luau", util),
					],
				})
			).toEqual([
				"ReplicatedStorage/Util: Rojo puts src/Util.luau here once; the lifted config puts it 2 times.",
			]);
		});

		it("should say when a module would be a script and when a script would be a module", () => {
			const map = sourcemap(
				folder("ReplicatedStorage", module("Util", "src/Util.luau"), {
					name: "Run",
					className: "LocalScript",
					filePaths: ["src/Run.client.luau"],
				}),
				{
					name: "Data",
					className: "StringValue",
					filePaths: ["src/Data.txt"],
				}
			);

			expect(
				compare(map, [
					landed("src/Util.luau", util, "script"),
					landed(
						"src/Run.client.luau",
						["ReplicatedStorage", "Run"],
						"module"
					),
					landed("src/Data.txt", ["Data"]),
				])
			).toEqual([
				"ReplicatedStorage/Util: Rojo makes src/Util.luau a ModuleScript; the lifted config makes it a Script.",
				"ReplicatedStorage/Run: Rojo makes src/Run.client.luau a LocalScript; the lifted config makes it a ModuleScript.",
			]);
		});

		it("should accept a script of either kind where Rojo put a script", () => {
			const map = sourcemap(
				folder("ServerScriptService", {
					name: "Run",
					className: "Script",
					filePaths: ["src/Run.server.luau"],
				})
			);

			expect(
				compare(map, [
					landed(
						"src/Run.server.luau",
						["ServerScriptService", "Run"],
						"script"
					),
				])
			).toEqual([]);
		});

		it("should leave out a file a mount may put elsewhere", () => {
			expect(compare(shared, [], { unsure: ["src/Util.luau"] })).toEqual(
				[]
			);
			expect(
				compare(shared, [], {
					mounted: [landed("src/Util.luau", ["Workspace", "Util"])],
					unsure: ["src/Util.luau"],
				})
			).toEqual([]);
		});

		it("should still find a file the config doesn't place when only another is unsure", () => {
			expect(
				compare(shared, [], { unsure: ["src/Other.luau"] })
			).toHaveLength(1);
		});

		it("should read a nested project by its project file, which makes the instance", () => {
			const map = sourcemap(
				folder("ReplicatedStorage", {
					name: "Pkg",
					className: "ModuleScript",
					filePaths: [
						"src/Pkg/main.luau",
						"src/Pkg/default.project.json",
					],
					children: [module("Inner", "src/Pkg/lib/Inner.luau")],
				})
			);
			const pkg = ["ReplicatedStorage", "Pkg"];

			expect(
				compare(map, [landed("src/Pkg/default.project.json", pkg)])
			).toEqual([]);
			expect(
				compare(map, [
					landed("src/Pkg/default.project.json", pkg),
					landed("src/Pkg/main.luau", [...pkg, "main"]),
					landed("src/Pkg/lib/Inner.luau", [...pkg, "Inner"]),
				])
			).toEqual([]);
			expect(
				compare(map, [
					landed("src/Pkg/default.project.json", [
						"ReplicatedStorage",
						"Shared",
						"Pkg",
					]),
				])
			).toEqual([
				"ReplicatedStorage/Pkg: Rojo puts src/Pkg/default.project.json here; the lifted config puts it at ReplicatedStorage/Shared/Pkg.",
			]);
		});

		it("should leave out a file under a node the plan warned it narrows that Rojo also puts elsewhere", () => {
			const map = sourcemap(
				folder(
					"Workspace",
					folder(
						"Map",
						module("Shared", "src/props/B.luau"),
						module("Only", "src/Only.luau")
					),
					module("B", "src/props/B.luau")
				)
			);
			const comparison = LiftComparison.of(
				map,
				directory,
				[],
				["Workspace/Map"]
			)!;

			expect(
				comparison.differences({
					placed: [],
					mounted: [landed("src/props/B.luau", ["Workspace", "B"])],
					unsure: [],
				})
			).toEqual([
				"Workspace/Map/Only: Rojo puts src/Only.luau here; the lifted config doesn't place it.",
			]);
		});

		it("should find a file the config puts where Rojo didn't even when a mount may add another", () => {
			expect(
				compare(
					shared,
					[landed("src/Util.luau", ["ServerStorage", "Util"])],
					{
						unsure: ["src/Util.luau"],
					}
				)
			).toEqual([
				"ServerStorage/Util: the lifted config puts src/Util.luau here; Rojo doesn't.",
			]);
		});
	});
});
