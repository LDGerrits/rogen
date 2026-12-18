import { jest } from "@jest/globals";
import { toPosix } from "../../../base/path.js";
import { DiagnosticSeverity } from "../../../platform/diagnostics/diagnostic.js";
import { FileChangeType } from "../../../platform/file-system/file-changes.js";
import { FileType } from "../../../platform/file-system/file-system-service.js";
import { CoreIndexService } from "../../../platform/file-system/core-index-service.js";
import { MemoryFileSystemService } from "../../../platform/file-system/memory-file-system-service.js";
import {
	IndexReader,
	Listing,
} from "../../../platform/file-system/index-service.js";
import { ResolvedConfig } from "../../config/resolved-config.js";
import { ScannedRoot } from "../root-scanner.js";
import {
	abs,
	pipelineOf,
	preparedOf,
	configOf,
	placeFiles,
	syncTools,
	writeFiles,
} from "./fixtures.js";

describe("RootScanner", () => {
	type ScanOptions = Pick<ResolvedConfig, "sourcePaths" | "ignored"> &
		Partial<Pick<ResolvedConfig, "compiledPath">>;

	const scanSourcePaths = (index: IndexReader, options: ScanOptions) =>
		placeFiles(index, configOf(options), syncTools).unwrap();

	const glob = (pattern: string) => toPosix(abs(pattern));

	describe("scan", () => {
		let fs: MemoryFileSystemService;

		const newIndex = () => new CoreIndexService(fs);

		const scan = async (options: Partial<ScanOptions> = {}) => {
			const scanOptions: ScanOptions = {
				sourcePaths: [abs("src")],
				ignored: [],
				...options,
			};
			const index = await newIndex().list(scanOptions.sourcePaths);
			const config = configOf(scanOptions);
			const pipeline = pipelineOf(fs, index);
			const prepared = preparedOf(await pipeline.run(config));
			return {
				roots: (await pipeline.place(config)).unwrap().roots,
				warnings: prepared.isOk()
					? prepared.value.findings.warnings
					: prepared.error,
			};
		};

		const files = (root: ScannedRoot) =>
			root.entries.map((entry) => `${entry.kind}:${entry.relativePath}`);

		const write = (...paths: string[]) => writeFiles(fs, ...paths);

		beforeEach(() => {
			fs = new MemoryFileSystemService();
		});

		describe("a name that is not valid UTF-8", () => {
			it("should be left out and reported, as Rojo can't read it", async () => {
				const index = new Listing(
					new Map([
						[
							toPosix(abs("src")),
							new Map([
								["Fine.luau", FileType.File],
								["Svc\uFFFD@server.luau", FileType.File],
							]),
						],
					])
				);
				const config = configOf({
					sourcePaths: [abs("src")],
					ignored: [],
				});

				const [root] = (
					await pipelineOf(fs, index).place(config)
				).unwrap().roots;

				expect(files(root)).toEqual(["script:Fine.luau"]);
				expect(root.oddNames).toEqual([
					{
						source: `${toPosix(abs("src"))}/Svc\uFFFD@server.luau`,
						reason: expect.stringContaining("not valid UTF-8"),
						leftOut: true,
					},
				]);
			});
		});

		describe("a name with a backslash", () => {
			it("should be left out and reported, though only a Linux file system can hold it", async () => {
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
				const config = configOf({
					sourcePaths: [abs("src")],
					ignored: [],
				});

				const [root] = (
					await await pipelineOf(fs, index).place(config)
				).unwrap().roots;

				expect(files(root)).toEqual(["script:Fine.luau"]);
				expect(root.oddNames).toEqual([
					{
						source: `${toPosix(abs("src"))}/a\\b.luau`,
						reason: expect.stringContaining("folder separator"),
						leftOut: true,
					},
				]);
			});
		});

		describe("a folder that can't be read", () => {
			const placeIn = (unreadable: string[]) =>
				pipelineOf(
					fs,
					new Listing(
						new Map([
							[
								toPosix(abs("src")),
								new Map([
									["Fine.luau", FileType.File],
									["Locked", FileType.Directory],
								]),
							],
						]),
						new Set(unreadable.map((dir) => toPosix(abs(dir))))
					)
				).place(configOf({ sourcePaths: [abs("src")], ignored: [] }));

			it("should fail the placement with an error naming the folder, as Rojo fails the build", async () => {
				const placed = await placeIn(["src/Locked"]);

				expect(placed.isErr() && placed.error).toEqual([
					expect.objectContaining({
						code: "scan.unreadable",
						severity: DiagnosticSeverity.Error,
						resource: toPosix(abs("src/Locked")),
					}),
				]);
			});

			it("should fail on a source path that can't be read, rather than call it missing", async () => {
				const placed = await pipelineOf(
					fs,
					new Listing(new Map(), new Set([toPosix(abs("src"))]))
				).place(configOf({ sourcePaths: [abs("src")], ignored: [] }));

				expect(placed.isErr() && placed.error).toEqual([
					expect.objectContaining({
						code: "scan.unreadable",
						resource: toPosix(abs("src")),
					}),
				]);
			});

			it("should leave out a folder that globIgnorePaths matches without reading it", async () => {
				const placed = await pipelineOf(
					fs,
					new Listing(
						new Map([
							[
								toPosix(abs("src")),
								new Map([["Locked", FileType.Directory]]),
							],
						]),
						new Set([toPosix(abs("src/Locked"))])
					)
				).place(
					configOf({
						sourcePaths: [abs("src")],
						ignored: [glob("src/Locked")],
					})
				);

				expect(placed.isOk()).toBe(true);
			});
		});

		describe("a name with a backslash that is no instance", () => {
			it("should be neither left out nor reported", async () => {
				const index = new Listing(
					new Map([
						[
							toPosix(abs("src")),
							new Map([["notes\\x.md", FileType.File]]),
						],
					])
				);

				const [root] = (
					await pipelineOf(fs, index).place(
						configOf({ sourcePaths: [abs("src")], ignored: [] })
					)
				).unwrap().roots;

				expect(root.oddNames).toEqual([]);
			});
		});

		describe("a nested project that a sync rule ignores", () => {
			it("should still take the folder as the project, read as data", async () => {
				await write("src/Pkg/default.project.json", "src/Pkg/A.luau");
				const index = await newIndex().list([abs("src")]);
				const config = configOf({
					sourcePaths: [abs("src")],
					ignored: [],
					project: {
						tree: { $className: "DataModel" },
						syncRules: [
							{
								pattern: "**/default.project.json",
								use: "ignore",
							},
						],
					},
				});

				const [root] = (
					await pipelineOf(fs, index).place(config)
				).unwrap().roots;

				expect(files(root)).toEqual(["data:Pkg/default.project.json"]);
			});
		});

		describe("the listing of a folder it never read", () => {
			it("should be empty", async () => {
				await write("src/A.luau");
				const index = await newIndex().list([abs("src")]);

				const placement = (
					await pipelineOf(fs, index).place(
						configOf({ sourcePaths: [abs("src")], ignored: [] })
					)
				).unwrap();

				expect(
					placement.roots[0].listing(abs("src/Nowhere")).size
				).toBe(0);
				expect(placement.listing(abs("elsewhere")).size).toBe(0);
			});
		});

		describe("the project file it writes", () => {
			it("should be left out when a source path holds it", async () => {
				await write("src/A.luau", "src/default.project.json");
				const index = await newIndex().list([abs("src")]);
				const config = configOf({
					sourcePaths: [abs("src")],
					ignored: [],
					file: abs("src/default.rogen.json"),
				});

				const [root] = (
					await await pipelineOf(fs, index).place(config)
				).unwrap().roots;

				expect(files(root)).toEqual(["script:A.luau"]);
				expect(
					root.leftOut.get(toPosix(abs("src/default.project.json")))
				).toEqual({
					status: "ignored",
					pattern: "default.project.json",
				});
			});
		});

		describe("the project file of its config", () => {
			const config = () =>
				configOf({
					sourcePaths: [abs("src")],
					ignored: [],
					file: abs("src/default.rogen.json"),
				});

			it("should be left out when a source path holds them", async () => {
				await write("src/A.luau", "src/default.project.json");
				const index = await newIndex().list([abs("src")]);

				const [root] = (
					await pipelineOf(fs, index).place(config())
				).unwrap().roots;

				expect(files(root)).toEqual(["script:A.luau"]);
				expect(
					root.leftOut.get(toPosix(abs("src/default.project.json")))
				).toEqual({
					status: "ignored",
					pattern: "default.project.json",
				});
			});

			it("should be left out before they exist too, so the first write and the next place the same files", async () => {
				await write("src/A.luau");
				const index = await newIndex().list([abs("src")]);

				const [root] = (
					await pipelineOf(fs, index).place(config())
				).unwrap().roots;

				expect([...root.leftOut.keys()].sort()).toEqual([
					toPosix(abs("src/default.project.json")),
				]);
			});

			it("should not leave out a project file that the config does not write", async () => {
				await write("src/A.luau", "src/other.project.json");
				const index = await newIndex().list([abs("src")]);

				const [root] = (
					await pipelineOf(fs, index).place(config())
				).unwrap().roots;

				expect(files(root)).toContain("data:other.project.json");
			});
		});

		it("should leave out the project file it writes before it exists, as after", async () => {
			await write("src/A.luau");
			const index = await newIndex().list([abs("src")]);
			const config = configOf({
				sourcePaths: [abs("src")],
				ignored: [],
				file: abs("src/default.rogen.json"),
			});

			const [root] = (
				await await pipelineOf(fs, index).place(config)
			).unwrap().roots;

			expect(
				root.leftOut.get(toPosix(abs("src/default.project.json")))
			).toEqual({ status: "ignored", pattern: "default.project.json" });
		});

		describe("recognised files", () => {
			it("should keep scripts, models and data files, and record their kind", async () => {
				await write(
					"src/A.luau",
					"src/B.lua",
					"src/C.ts",
					"src/D.tsx",
					"src/E.rbxm",
					"src/F.rbxmx",
					"src/G.json",
					"src/H.toml",
					"src/I.csv",
					"src/J.txt",
					"src/K.yaml",
					"src/L.yml"
				);

				const { roots } = await scan({ compiledPath: abs("out") });

				expect(files(roots[0])).toEqual([
					"script:A.luau",
					"script:B.lua",
					"script:C.ts",
					"script:D.tsx",
					"model:E.rbxm",
					"model:F.rbxmx",
					"data:G.json",
					"data:H.toml",
					"data:I.csv",
					"data:J.txt",
					"data:K.yaml",
					"data:L.yml",
				]);
			});

			it("should record a .meta.json file as meta, not an entry", async () => {
				await write(
					"src/A.luau",
					"src/A.meta.json",
					"src/Inventory/init.meta.json",
					"src/Inventory/B.luau"
				);

				const { roots } = await scan();

				expect(files(roots[0])).toEqual([
					"script:A.luau",
					"script:Inventory/B.luau",
				]);
				expect(roots[0].metaFiles).toEqual([
					"A.meta.json",
					"Inventory/init.meta.json",
				]);
			});

			it("should record every meta inside a folder with an init script", async () => {
				await write(
					"src/Bots/init.luau",
					"src/Bots/init.meta.json",
					"src/Bots/Brain.luau",
					"src/Bots/Brain.meta.json"
				);

				const { roots } = await scan();

				expect(roots[0].metaFiles).toEqual([
					"Bots/Brain.meta.json",
					"Bots/init.meta.json",
				]);
			});

			it("should keep a .meta.json the ignore globs match, which Rojo still applies, but not one in an ignored folder", async () => {
				await write(
					"src/A.luau",
					"src/A.meta.json",
					"src/legacy/init.meta.json"
				);

				const { roots } = await scan({
					ignored: [glob("src/A.meta.json"), glob("src/legacy")],
				});

				expect(roots[0].metaFiles).toEqual(["A.meta.json"]);
			});

			it("should drop unrecognised extensions", async () => {
				await write(
					"src/A.luau",
					"src/notes.md",
					"src/pack.msgpack",
					"src/image.png",
					"src/notes",
					"src/x.bak"
				);

				const { roots } = await scan();

				expect(files(roots[0])).toEqual(["script:A.luau"]);
			});

			it("should leave out a file whose extension is not in lowercase, as Rojo does, and name the file Rojo reads", async () => {
				await write(
					"src/A.LUAU",
					"src/B.Rbxm",
					"src/C.MODEL.JSON",
					"src/D.SERVER.LUAU"
				);

				const { roots } = await scan();

				expect(files(roots[0])).toEqual([]);
				expect(
					[...roots[0].leftOut].map(([file, why]) => [
						file,
						why.status === "extensionCase" && why.rename,
					])
				).toEqual([
					[abs("src/A.LUAU"), "A.luau"],
					[abs("src/B.Rbxm"), "B.rbxm"],
					[abs("src/C.MODEL.JSON"), "C.model.json"],
					[abs("src/D.SERVER.LUAU"), "D.server.luau"],
				]);
			});

			it("should keep no TypeScript where no compiler writes the Luau Rojo reads", async () => {
				await write("src/A.ts", "src/B.tsx", "src/C.luau");

				const { roots } = await scan();

				expect(files(roots[0])).toEqual(["script:C.luau"]);
				expect(roots[0].unsynced).toEqual([
					abs("src/A.ts"),
					abs("src/B.tsx"),
				]);
			});

			it("should never keep .d.ts files, in any case", async () => {
				await write("src/types.d.ts", "src/Foo.D.TS", "src/Real.ts");

				const { roots } = await scan({ compiledPath: abs("out") });

				expect(files(roots[0])).toEqual(["script:Real.ts"]);
			});

			it("should record paths relative to the source path with posix separators", async () => {
				await write("src/inventory/items/Sword.luau");

				const { roots } = await scan();

				expect(roots[0].entries).toMatchObject([
					{
						kind: "script",
						sourcePath: abs("src"),
						relativePath: "inventory/items/Sword.luau",
						source: abs("src/inventory/items/Sword.luau"),
					},
				]);
			});

			it("should return entries in a stable, sorted order", async () => {
				await write("src/b/Z.luau", "src/B.luau", "src/a/Y.luau");

				const { roots } = await scan();

				expect(files(roots[0])).toEqual([
					"script:B.luau",
					"script:a/Y.luau",
					"script:b/Z.luau",
				]);
			});
		});

		describe("init folders", () => {
			it("should list an init script and what sits beside it as files of their own", async () => {
				await write(
					"src/Inventory/init.luau",
					"src/Inventory/Helper.luau"
				);

				const { roots } = await scan();

				expect(roots[0].entries).toMatchObject([
					{
						kind: "script",
						sourcePath: abs("src"),
						relativePath: "Inventory/Helper.luau",
						source: abs("src/Inventory/Helper.luau"),
					},
					{
						kind: "script",
						sourcePath: abs("src"),
						relativePath: "Inventory/init.luau",
						source: abs("src/Inventory/init.luau"),
					},
				]);
			});

			it("should walk beneath a folder with an init script", async () => {
				await write(
					"src/Inventory/init.luau",
					"src/Inventory/deep/Nested.luau",
					"src/Inventory/deep/.server"
				);

				const { roots } = await scan();

				expect(files(roots[0])).toEqual([
					"script:Inventory/deep/Nested.luau",
					"script:Inventory/init.luau",
				]);
				expect(roots[0].markers).toEqual(["Inventory/deep/.server"]);
			});
		});

		describe("dot-files", () => {
			it("should list dot-files as markers, not entries", async () => {
				await write(
					"src/.shared",
					"src/systems/combat/.server",
					"src/systems/Fight.luau"
				);

				const { roots } = await scan();

				expect(files(roots[0])).toEqual(["script:systems/Fight.luau"]);
				expect(roots[0].markers).toEqual([
					".shared",
					"systems/combat/.server",
				]);
			});

			it("should scan a dot-file with a file type as an entry", async () => {
				await write(
					"src/.hidden.luau",
					"src/.hidden2.server.luau",
					"src/.eslintrc.json",
					"src/.gitkeep",
					"src/.hidden.meta.json",
					"src/.server"
				);

				const { roots } = await scan();

				expect(files(roots[0])).toEqual([
					"data:.eslintrc.json",
					"script:.hidden.luau",
					"script:.hidden2.server.luau",
				]);
				expect(roots[0].markers).toEqual([".gitkeep", ".server"]);
				expect(roots[0].metaFiles).toEqual([".hidden.meta.json"]);
			});

			it("should not list a dot-file inside an ignored directory", async () => {
				await write("src/legacy/.server");

				const { roots } = await scan({ ignored: [glob("src/legacy")] });

				expect(roots[0].markers).toEqual([]);
			});
		});

		describe("ignored", () => {
			it("should leave a Rogen config out, as it is no game data", async () => {
				await write(
					"src/Keep.luau",
					"src/Inventory/default.rogen.json",
					"src/Inventory/default.rogen.jsonc"
				);

				const { roots } = await scan();

				expect(files(roots[0])).toEqual(["script:Keep.luau"]);
				expect(
					roots[0].leftOut.get(
						toPosix(abs("src/Inventory/default.rogen.json"))
					)
				).toEqual({ status: "ignored", pattern: "default.rogen.json" });
				expect(
					roots[0].leftOut.get(
						toPosix(abs("src/Inventory/default.rogen.jsonc"))
					)
				).toEqual({
					status: "ignored",
					pattern: "default.rogen.jsonc",
				});
			});

			it("should leave out what syncback writes while it runs", async () => {
				await write(
					"src/Keep.luau",
					"src/rogen-syncback.project.json",
					"src/.rogen-syncback/new/0/A.luau"
				);

				const { roots } = await scan();

				expect(files(roots[0])).toEqual(["script:Keep.luau"]);
			});

			it("should remove matching files", async () => {
				await write("src/Keep.luau", "src/Drop.spec.luau");

				const { roots } = await scan({
					ignored: [glob("**/*.spec.luau")],
				});

				expect(files(roots[0])).toEqual(["script:Keep.luau"]);
			});

			it("should read a slashless glob as Rojo does, at any depth", async () => {
				await write("src/Keep.luau", "src/a/Drop.tmp.luau");

				const { roots } = await scan({ ignored: [glob("*.tmp.luau")] });

				expect(files(roots[0])).toEqual(["script:Keep.luau"]);
			});

			it("should let a star cross folders as Rojo does", async () => {
				await write("src/Keep.luau", "src/a/b/Drop.luau");

				const { roots } = await scan({ ignored: [glob("src/*.luau")] });

				expect(files(roots[0])).toEqual([]);
			});

			it("should keep what a glob ending in a slash names, as Rojo does", async () => {
				await write("src/Keep.luau", "src/tests/A.luau");

				const { roots } = await scan({
					ignored: [`${glob("src/tests")}/`],
				});

				expect(files(roots[0])).toEqual([
					"script:Keep.luau",
					"script:tests/A.luau",
				]);
			});

			it("should remove matching directories without visiting them", async () => {
				await write(
					"src/Keep.luau",
					"src/tests/A.luau",
					"src/tests/b/B.luau"
				);

				const { roots } = await scan({ ignored: [glob("**/tests")] });

				expect(files(roots[0])).toEqual(["script:Keep.luau"]);
			});

			it("should match globs against absolute paths", async () => {
				await write("places/main/src/A.luau", "places/main/src/B.luau");

				const { roots } = await scan({
					sourcePaths: [abs("places/main/src")],
					ignored: [glob("places/main/src/B.luau")],
				});

				expect(files(roots[0])).toEqual(["script:A.luau"]);
			});

			it("should remove an ignored init script before deciding whether the directory is a unit", async () => {
				await write("src/Foo/init.luau", "src/Foo/Bar.luau");

				const { roots } = await scan({
					ignored: [glob("**/init.luau")],
				});

				expect(files(roots[0])).toEqual(["script:Foo/Bar.luau"]);
			});

			it("should report the top-most ignored paths", async () => {
				await write(
					"src/tests/A.luau",
					"src/tests/b/B.luau",
					"src/X.spec.luau"
				);

				const { roots } = await scan({
					ignored: [glob("**/tests"), glob("**/*.spec.luau")],
				});

				expect([...roots[0].leftOut.keys()].sort()).toEqual([
					abs("src/X.spec.luau"),
					abs("src/tests"),
				]);
			});

			it("should name the glob that ignored each path", async () => {
				await write("src/tests/A.luau", "src/X.spec.luau");

				const { roots } = await scan({
					ignored: [glob("**/tests"), glob("**/*.spec.luau")],
				});

				expect(roots[0].leftOut).toEqual(
					new Map([
						[
							abs("src/X.spec.luau"),
							{
								status: "ignored",
								pattern: glob("**/*.spec.luau"),
							},
						],
						[
							abs("src/tests"),
							{ status: "ignored", pattern: glob("**/tests") },
						],
					])
				);
			});
		});

		describe("several source paths", () => {
			it("should record which source path each entry came from, in root order", async () => {
				await write(
					"core/Shared.luau",
					"lobby/Shared.luau",
					"lobby/Only.luau"
				);

				const { roots } = await scan({
					sourcePaths: [abs("core"), abs("lobby")],
				});

				expect(roots.map((root) => root.sourcePath)).toEqual([
					abs("core"),
					abs("lobby"),
				]);
				expect(roots[0].entries).toMatchObject([
					{
						kind: "script",
						sourcePath: abs("core"),
						relativePath: "Shared.luau",
						source: abs("core/Shared.luau"),
					},
				]);
				expect(roots[1].entries).toMatchObject([
					{
						kind: "script",
						sourcePath: abs("lobby"),
						relativePath: "Only.luau",
						source: abs("lobby/Only.luau"),
					},
					{
						kind: "script",
						sourcePath: abs("lobby"),
						relativePath: "Shared.luau",
						source: abs("lobby/Shared.luau"),
					},
				]);
			});

			it("should keep the order the config lists them in, not alphabetical order", async () => {
				await write("b/X.luau", "a/X.luau");

				const { roots } = await scan({
					sourcePaths: [abs("b"), abs("a")],
				});

				expect(roots.map((root) => root.sourcePath)).toEqual([
					abs("b"),
					abs("a"),
				]);
			});
		});

		describe("linked directories", () => {
			it("should scan a linked directory under its link path", async () => {
				await write("shared/Util.luau", "shared/deep/Deep.luau");
				await fs.createSymbolicLink(abs("shared"), abs("src/Shared"));

				const { roots, warnings } = await scan();

				expect(roots[0].sourcePath).toBe(abs("src"));
				expect(files(roots[0])).toEqual([
					"script:Shared/Util.luau",
					"script:Shared/deep/Deep.luau",
				]);
				expect(warnings).toEqual([]);
			});

			it("should place a linked file like the file it points at", async () => {
				await write("shared/Util.luau");
				await fs.createSymbolicLink(
					abs("shared/Util.luau"),
					abs("src/U.luau")
				);

				const { roots } = await scan();

				expect(files(roots[0])).toEqual(["script:U.luau"]);
			});

			it("should scan a linked directory with an init script through the link", async () => {
				await write("shared/Pkg/init.luau");
				await fs.createSymbolicLink(abs("shared/Pkg"), abs("src/Pkg"));

				const { roots } = await scan();

				expect(roots[0].entries).toMatchObject([
					{
						kind: "script",
						sourcePath: abs("src"),
						relativePath: "Pkg/init.luau",
						source: abs("src/Pkg/init.luau"),
					},
				]);
			});

			it("should scan two links to one target as two copies", async () => {
				await write("shared/Util.luau");
				await fs.createSymbolicLink(abs("shared"), abs("src/One"));
				await fs.createSymbolicLink(abs("shared"), abs("src/Two"));

				const { roots } = await scan();

				expect(files(roots[0])).toEqual([
					"script:One/Util.luau",
					"script:Two/Util.luau",
				]);
			});

			it("should match exclude globs against the link path", async () => {
				await write("shared/Util.luau", "shared/Util.spec.luau");
				await fs.createSymbolicLink(abs("shared"), abs("src/Shared"));

				const { roots } = await scan({
					ignored: [glob("src/Shared/*.spec.luau")],
				});

				expect(files(roots[0])).toEqual(["script:Shared/Util.luau"]);
				expect([...roots[0].leftOut.keys()]).toEqual([
					abs("src/Shared/Util.spec.luau"),
				]);
			});

			it("should not read what an ignored link points at", async () => {
				await write("shared/Util.luau");
				await fs.createSymbolicLink(abs("shared"), abs("src/Shared"));

				const { roots, warnings } = await scan({
					ignored: [glob("src/Shared")],
				});

				expect(roots[0].entries).toEqual([]);
				expect([...roots[0].leftOut.keys()]).toEqual([
					abs("src/Shared"),
				]);
				expect(warnings).toEqual([]);
			});

			it("should skip a link to nothing with a warning naming the link", async () => {
				await write("src/A.luau");
				await fs.createSymbolicLink(abs("missing"), abs("src/Broken"));

				const { roots, warnings } = await scan();

				expect(files(roots[0])).toEqual(["script:A.luau"]);
				expect(roots[0].leftOut).toEqual(
					new Map([[abs("src/Broken"), { status: "skipped" }]])
				);
				expect(warnings).toMatchObject([
					{
						severity: DiagnosticSeverity.Warning,
						code: "scan.unresolvedLink",
						resource: abs("src/Broken"),
					},
				]);
			});

			it("should skip a link to its own ancestor with one warning", async () => {
				await write("src/A.luau");
				await fs.createSymbolicLink(abs("src"), abs("src/Loop"));

				const { roots, warnings } = await scan();

				expect(files(roots[0])).toEqual(["script:A.luau"]);
				expect(roots[0].leftOut).toEqual(
					new Map([[abs("src/Loop"), { status: "skipped" }]])
				);
				expect(warnings).toMatchObject([
					{ code: "scan.unresolvedLink", resource: abs("src/Loop") },
				]);
			});

			it("should warn once about a link that two overlapping source paths both reach", async () => {
				await write("src/inner/A.luau");
				await fs.createSymbolicLink(
					abs("missing"),
					abs("src/inner/Broken")
				);

				const { warnings } = await scan({
					sourcePaths: [abs("src"), abs("src/inner")],
				});

				expect(warnings).toHaveLength(1);
			});

			it("should skip a link that points above its source path", async () => {
				await write("src/A.luau");
				await fs.createSymbolicLink(abs("."), abs("src/Up"));

				const { roots, warnings } = await scan();

				expect(files(roots[0])).toEqual(["script:A.luau"]);
				expect(warnings).toMatchObject([
					{ code: "scan.unresolvedLink", resource: abs("src/Up") },
				]);
			});
		});

		describe("missing source paths", () => {
			it("should warn and contribute nothing", async () => {
				await write("core/A.luau");

				const { roots, warnings } = await scan({
					sourcePaths: [abs("core"), abs("lobby")],
				});

				expect(roots[1]).toMatchObject({
					sourcePath: abs("lobby"),
					exists: false,
					entries: [],
					markers: [],
					metaFiles: [],
					leftOut: new Map(),
				});
				expect(files(roots[0])).toEqual(["script:A.luau"]);
				expect(warnings).toMatchObject([
					{
						severity: DiagnosticSeverity.Warning,
						code: "scan.missingSourcePath",
						resource: abs("lobby"),
					},
				]);
			});

			it("should not warn when every source path exists", async () => {
				await write("src/A.luau");

				const { warnings } = await scan();

				expect(warnings).toEqual([]);
			});

			it("should not warn about a source path that exists but is empty", async () => {
				await fs.createDirectory(abs("src"));

				const { roots, warnings } = await scan();

				expect(roots[0].entries).toEqual([]);
				expect(warnings).toEqual([]);
			});
		});

		describe("indexing", () => {
			it("should read only the index, not the file system", async () => {
				await write("src/A.luau", "src/sub/B.luau");
				const index = await newIndex().list([abs("src")]);
				const readDirectory = jest.spyOn(fs, "readDirectory");

				const result = scanSourcePaths(index, {
					sourcePaths: [abs("src")],
					ignored: [],
				});

				expect(result.roots[0].entries).toHaveLength(2);
				expect(readDirectory).not.toHaveBeenCalled();
			});

			it("should scan one index for several configs with different excludes", async () => {
				await write("src/A.luau", "src/B.luau");
				const index = await newIndex().list([abs("src")]);
				const base = { sourcePaths: [abs("src")] };

				const all = scanSourcePaths(index, { ...base, ignored: [] });
				const some = scanSourcePaths(index, {
					...base,
					ignored: [glob("**/B.luau")],
				});

				expect(files(all.roots[0])).toEqual([
					"script:A.luau",
					"script:B.luau",
				]);
				expect(files(some.roots[0])).toEqual(["script:A.luau"]);
			});

			it("should see files applied to the index after the initial scan", async () => {
				await write("src/A.luau");
				const listed = await newIndex().list([abs("src")]);
				await write("src/B.luau");
				const index = await newIndex().update(listed, [
					{
						type: FileChangeType.ADDED,
						path: abs("src/B.luau"),
						fileType: FileType.File,
					},
				]);

				const result = scanSourcePaths(index, {
					sourcePaths: [abs("src")],
					ignored: [],
				});

				expect(files(result.roots[0])).toEqual([
					"script:A.luau",
					"script:B.luau",
				]);
			});
		});
	});
});
