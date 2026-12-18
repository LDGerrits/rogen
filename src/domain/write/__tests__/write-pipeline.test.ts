import { toPosix } from "../../../base/path.js";
import {
	Diagnostic,
	DiagnosticSeverity,
	warningDiagnostic,
} from "../../../platform/diagnostics/diagnostic.js";
import { MemoryFileSystemService } from "../../../platform/file-system/memory-file-system-service.js";
import { ResolvedConfigSpec } from "../../config/__tests__/mock-config-service.js";
import { ResolvedConfig } from "../../config/resolved-config.js";
import {
	abs,
	pipelineOf,
	configOf,
	expectWrittenProject,
	indexOf,
	preparedOf,
} from "./fixtures.js";
import { SyncWarnings } from "../write.js";

describe("WritePipeline", () => {
	let fs: MemoryFileSystemService;

	const prepare = async (config: ResolvedConfig) => {
		const index = await indexOf(fs, config.indexedPaths);
		return preparedOf(await pipelineOf(fs, index).run(config));
	};

	beforeEach(() => {
		fs = new MemoryFileSystemService();
	});

	describe("run", () => {
		it("should stop at validation when no source path exists", async () => {
			const config = configOf({ sourcePaths: [abs("srcc")] });
			const index = await indexOf(fs, config.indexedPaths);

			const run = await pipelineOf(fs, index).run(config);

			expect(run).toMatchObject({
				stoppedAt: "validation",
				errors: [
					{
						severity: DiagnosticSeverity.Error,
						code: "scan.missingSourcePath",
					},
				],
			});
		});

		it("should say a source path that is a file must be a folder", async () => {
			await fs.writeFile(abs("README.md"), "");
			const config = configOf({ sourcePaths: [abs("README.md")] });
			const index = await indexOf(fs, config.indexedPaths);

			const run = await pipelineOf(fs, index).run(config);

			expect(run).toMatchObject({
				stoppedAt: "validation",
				errors: [
					{
						code: "scan.missingSourcePath",
						resource: abs("README.md"),
						message:
							'this source path is a file, and a source path must be a folder, so default.project.json was left as it was. Name the folder that holds your code in "sourcePaths".',
					},
				],
			});
		});

		it("should report the metas it read, a folder's and a data file's", async () => {
			await fs.writeFile(abs("src/Combat/Hit.luau"), "");
			await fs.writeFile(abs("src/Combat/init.meta.json"), "{}");
			await fs.writeFile(abs("src/Notes.txt"), "");
			await fs.writeFile(abs("src/Notes.meta.json"), "{}");

			const result = await prepare(configOf());

			expect(result.unwrap().readFiles).toEqual([
				abs("src/Combat/init.meta.json"),
				abs("src/Notes.meta.json"),
			]);
		});

		it("should also report the meta of a script, which may set its run context", async () => {
			await fs.writeFile(abs("src/Save.server.luau"), "");
			await fs.writeFile(abs("src/Save.meta.json"), "{}");
			await fs.writeFile(abs("src/Hud.luau"), "");
			await fs.writeFile(abs("src/Hud.meta.json"), "{}");

			const result = await prepare(configOf());

			expect(result.unwrap().readFiles).toEqual([
				abs("src/Hud.meta.json"),
				abs("src/Save.meta.json"),
			]);
		});

		it("should return a tree with no warnings when every source path exists", async () => {
			await fs.writeFile(abs("src/A.luau"), "");
			const config = configOf();

			const result = await prepare(config);

			expect(result.unwrap().findings.warnings).toEqual([]);
			expectWrittenProject(result.unwrap().projectFile);
			expect(result.unwrap().projectFile.tree).toEqual({
				$className: "DataModel",
				ReplicatedStorage: {
					A: { $path: { optional: "src/A.luau" } },
				},
			});
		});

		it("should warn about a missing source path and still succeed", async () => {
			await fs.writeFile(abs("core/A.luau"), "");
			const config = configOf({
				sourcePaths: [abs("core"), abs("lobby")],
			});

			const result = await prepare(config);

			expect(result.unwrap().findings.warnings).toMatchObject([
				{
					severity: DiagnosticSeverity.Warning,
					code: "scan.missingSourcePath",
					resource: abs("lobby"),
				},
			]);
		});

		it("should fail when no source path exists, so the project file is not emptied", async () => {
			const config = configOf({
				sourcePaths: [abs("srcc"), abs("lobby")],
			});

			const result = await prepare(config);

			expect(result.isErr()).toBe(true);
			expect(result.isErr() && result.error.diagnostics).toMatchObject([
				{
					severity: DiagnosticSeverity.Error,
					code: "scan.missingSourcePath",
					resource: abs("srcc"),
				},
				{
					severity: DiagnosticSeverity.Error,
					code: "scan.missingSourcePath",
					resource: abs("lobby"),
				},
			]);
		});

		it("should fail when the only source path is a file", async () => {
			await fs.writeFile(abs("src"), "");

			const result = await prepare(configOf());

			expect(result.isErr()).toBe(true);
		});

		it("should not tell a config on the default source path to check a spelling", async () => {
			const result = await prepare(configOf());

			expect(
				result.isErr() && result.error.diagnostics[0].message
			).toContain(
				'Create src, or set "sourcePaths" to where your code is.'
			);
		});

		it("should tell a config with its own source path to check the spelling", async () => {
			const result = await prepare(
				configOf({ sourcePaths: [abs("srcc")] })
			);

			expect(
				result.isErr() && result.error.diagnostics[0].message
			).toContain(
				'Check the spelling in "sourcePaths", and that each is a folder.'
			);
		});

		it("should write a config with no source paths at all", async () => {
			const result = await prepare(configOf({ sourcePaths: [] }));

			expect(result.isOk()).toBe(true);
		});

		it("should report unrouted files as one warning after the scan's", async () => {
			await fs.writeFile(abs("core/A.luau"), "");
			const config = configOf({
				sourcePaths: [abs("core"), abs("lobby")],
				routes: { server: "ServerScriptService" },
			});

			const result = await prepare(config);

			expect(
				result.unwrap().findings.warnings.map((warning) => warning.code)
			).toEqual(["scan.missingSourcePath", "route.unrouted"]);
		});

		it("should emit a linked directory under its link path", async () => {
			await fs.writeFile(abs("shared/Util.luau"), "");
			await fs.createSymbolicLink(abs("shared"), abs("src/Shared"));
			const config = configOf();

			const result = await prepare(config);

			expectWrittenProject(result.unwrap().projectFile);
			expect(result.unwrap().projectFile.tree).toEqual({
				$className: "DataModel",
				ReplicatedStorage: {
					Shared: { $path: { optional: "src/Shared" } },
				},
			});
		});

		it("should emit two links to one target as two instances", async () => {
			await fs.writeFile(abs("shared/Util.luau"), "");
			await fs.createSymbolicLink(abs("shared"), abs("src/One"));
			await fs.createSymbolicLink(abs("shared"), abs("src/Two"));
			const config = configOf();

			const result = await prepare(config);

			expect(result.unwrap().projectFile.tree).toEqual({
				$className: "DataModel",
				ReplicatedStorage: {
					One: { $path: { optional: "src/One" } },
					Two: { $path: { optional: "src/Two" } },
				},
			});
		});

		it("should write the name the config sets, and none otherwise", async () => {
			await fs.createDirectory(abs("src"));

			const named = await prepare(
				configOf({ project: { name: "lobby" } })
			);
			const unnamed = await prepare(configOf({ name: "lobby" }));

			expect(named.unwrap().projectFile.name).toBe("lobby");
			expect(unnamed.unwrap().projectFile).not.toHaveProperty("name");
		});

		it("should put the warnings of the config before the ones the write raises", async () => {
			await fs.writeFile(abs("core/A.luau"), "");
			const unknownKey = warningDiagnostic(
				"config.unknownField",
				{ resource: abs("default.rogen.json") },
				'"colour" is no key of a project file.'
			);

			const result = await prepare(
				configOf({
					sourcePaths: [abs("core"), abs("lobby")],
					warnings: [unknownKey],
				})
			);

			expect(result.unwrap().findings.warnings).toMatchObject([
				unknownKey,
				{ code: "scan.missingSourcePath" },
			]);
		});

		describe("a config without routes", () => {
			const tree = {
				$className: "DataModel",
				Workspace: { $className: "Workspace" },
				ReplicatedStorage: { Vendor: { $path: "vendor" } },
			};
			const withoutRoutes = (overrides: ResolvedConfigSpec = {}) =>
				configOf({
					routes: {},
					sourcePaths: [],
					project: { tree },
					...overrides,
				});

			it("should write its tree as written and scan nothing", async () => {
				await fs.writeFile(abs("vendor/Lib.luau"), "");

				const prepared = (await prepare(withoutRoutes())).unwrap();

				expectWrittenProject(prepared.projectFile);
				expect(prepared.projectFile.tree).toEqual(tree);
				expect(prepared.summary).toMatchObject({
					roots: [],
					routes: [],
					unrouted: 0,
				});
				expect(prepared.findings.warnings).toEqual([]);
			});

			it("should warn once when the default source path holds files the tree does not mount", async () => {
				await fs.writeFile(abs("src/A.luau"), "");
				await fs.writeFile(abs("src/deep/B.luau"), "");

				const prepared = (await prepare(withoutRoutes())).unwrap();

				expect(prepared.findings.warnings).toMatchObject([
					{
						severity: DiagnosticSeverity.Warning,
						code: "scan.unmountedSource",
						resource: abs("src"),
					},
				]);
				expect(prepared.projectFile.tree).toEqual(tree);
			});

			it("should not warn about a config with routes", async () => {
				await fs.writeFile(abs("src/A.luau"), "");

				const prepared = (await prepare(configOf())).unwrap();

				expect(prepared.findings.warnings).toEqual([]);
			});
		});

		describe("unclaimed meta", () => {
			const warningsFor = async (
				files: readonly string[],
				overrides: ResolvedConfigSpec = {}
			) => {
				for (const file of files)
					await fs.writeFile(
						abs(file),
						file.endsWith(".meta.json") ? "{}" : ""
					);
				const config = configOf(overrides);
				return (await prepare(config))
					.unwrap()
					.findings.warnings.filter(
						({ code }) => code === "meta.unclaimed"
					);
			};

			it("should not warn about meta that a sibling claims under the name Rojo gives it", async () => {
				const warnings = await warningsFor(
					[
						"src/Plain.luau",
						"src/Plain.meta.json",
						"src/Save.server.luau",
						"src/Save.meta.json",
						"src/Foo.mock.server.luau",
						"src/Foo.mock.meta.json",
						"src/Combat@server.luau",
						"src/Combat@server.meta.json",
						"src/Hud.client.ts",
						"src/Hud.meta.json",
						"src/Tool.plugin.lua",
						"src/Tool.meta.json",
						"src/Items.csv",
						"src/Items.meta.json",
						"src/Stats.beta.json",
						"src/Stats.beta.meta.json",
						"src/Bots/init.meta.json",
						"src/Bots/A.luau",
					],
					{
						routes: {
							server: "ServerScriptService",
							"*": "ReplicatedStorage",
						},
					}
				);

				expect(warnings).toEqual([]);
			});

			it("should read .model and .project as part of the name outside .json files", async () => {
				const warnings = await warningsFor([
					"src/Cfg.model.toml",
					"src/Cfg.model.meta.json",
					"src/Notes.project.txt",
					"src/Notes.project.meta.json",
				]);

				expect(warnings).toEqual([]);
			});

			it("should count a claim from an ignored sibling", async () => {
				const warnings = await warningsFor(
					["src/Legacy.luau", "src/Legacy.meta.json"],
					{ ignored: [toPosix(abs("src/Legacy.luau"))] }
				);

				expect(warnings).toEqual([]);
			});

			it("should not warn about meta the ignore globs match", async () => {
				const warnings = await warningsFor(["src/Gone.meta.json"], {
					ignored: [toPosix(abs("src/Gone.meta.json"))],
				});

				expect(warnings).toEqual([]);
			});

			const messageAt = (warnings: readonly Diagnostic[], file: string) =>
				warnings.find(({ resource }) => resource === toPosix(abs(file)))
					?.message;

			it("should warn at each meta with the name Rojo reads, the folder's meta, or that the file takes none", async () => {
				const warnings = await warningsFor([
					"src/Save.server.luau",
					"src/Save.server.meta.json",
					"src/Foo/A.luau",
					"src/Foo.meta.json",
					"src/Bar/init.luau",
					"src/Bar.meta.json",
					"src/Crate.model.json",
					"src/Crate.meta.json",
					"src/Tree.rbxm",
					"src/Tree.meta.json",
					"src/Nothing.meta.json",
				]);

				expect(warnings).toHaveLength(6);
				expect(messageAt(warnings, "src/Bar.meta.json")).toBe(
					"belongs to no file, so Rojo ignores it. A folder's meta is Bar/init.meta.json."
				);
				expect(messageAt(warnings, "src/Crate.meta.json")).toBe(
					"belongs to no file, so Rojo ignores it. Crate.model.json takes no meta."
				);
				expect(messageAt(warnings, "src/Foo.meta.json")).toBe(
					"belongs to no file, so Rojo ignores it. A folder's meta is Foo/init.meta.json."
				);
				expect(messageAt(warnings, "src/Nothing.meta.json")).toBe(
					"belongs to no file, so Rojo ignores it. Name a meta after its file, without .server, .client or .plugin."
				);
			});

			it("should give the folder hint for a folder holding no file Rogen places", async () => {
				await fs.createDirectory(abs("src/Empty"));
				const warnings = await warningsFor(
					[
						"src/Notes/readme.md",
						"src/Notes.meta.json",
						"src/Legacy/A.luau",
						"src/Legacy.meta.json",
						"src/Empty.meta.json",
					],
					{ ignored: [toPosix(abs("src/Legacy"))] }
				);

				for (const name of ["Empty", "Legacy", "Notes"])
					expect(
						messageAt(warnings, `src/${name}.meta.json`)
					).toContain(`A folder's meta is ${name}/init.meta.json.`);
			});

			it("should name the meta Rojo reads for a script's full stem", async () => {
				const warnings = await warningsFor([
					"src/Save.server.luau",
					"src/Save.server.meta.json",
				]);

				expect(
					messageAt(warnings, "src/Save.server.meta.json")
				).toContain("Rojo reads Save.meta.json.");
			});

			it("should say a model file takes no meta", async () => {
				const warnings = await warningsFor([
					"src/Tree.rbxm",
					"src/Tree.meta.json",
				]);

				expect(messageAt(warnings, "src/Tree.meta.json")).toContain(
					"Tree.rbxm takes no meta."
				);
			});
		});

		describe("summary", () => {
			it("should count each source path's files, exclusions and skipped links", async () => {
				await fs.writeFile(abs("src/A.luau"), "");
				await fs.writeFile(abs("src/B.luau"), "");
				await fs.writeFile(abs("src/Old.luau"), "");
				await fs.writeFile(abs("lib/C.luau"), "");

				const result = await prepare(
					configOf({
						sourcePaths: [abs("src"), abs("lib")],
						ignored: [toPosix(abs("src/Old.luau"))],
					})
				);

				expect(result.unwrap().summary.roots).toEqual([
					{
						sourcePath: abs("src"),
						files: 2,
						ignored: 1,
						mounted: 0,
						skippedLinks: 0,
					},
					{
						sourcePath: abs("lib"),
						files: 1,
						ignored: 0,
						mounted: 0,
						skippedLinks: 0,
					},
				]);
			});

			it("should count each path the tree mounts that exists, once", async () => {
				await fs.writeFile(abs("src/Vendor/Lib.luau"), "");
				await fs.writeFile(abs("src/Save.luau"), "");

				const result = await prepare(
					configOf({
						project: {
							name: "game",
							tree: {
								$className: "DataModel",
								ReplicatedStorage: {
									Vendor: { $path: "src/Vendor" },
									Gone: { $path: "src/Gone" },
								},
							},
						},
					})
				);

				expect(result.unwrap().summary.roots).toEqual([
					{
						sourcePath: abs("src"),
						files: 1,
						ignored: 0,
						mounted: 1,
						skippedLinks: 0,
					},
				]);
			});

			it("should count the files each route places, in declared order", async () => {
				await fs.writeFile(abs("src/A.server.luau"), "");
				await fs.writeFile(abs("src/B.luau"), "");
				await fs.writeFile(abs("src/C.luau"), "");

				const result = await prepare(
					configOf({
						routes: {
							server: "ServerScriptService",
							client: "StarterPlayer/StarterPlayerScripts",
							"*": "ReplicatedStorage/shared",
						},
					})
				);

				expect(result.unwrap().summary.routes).toEqual([
					{ key: "server", target: "ServerScriptService", files: 1 },
					{
						key: "client",
						target: "StarterPlayer/StarterPlayerScripts",
						files: 0,
					},
					{ key: "*", target: "ReplicatedStorage/shared", files: 2 },
				]);
			});

			it("should count a split folder's init script once, at its own route", async () => {
				await fs.writeFile(abs("src/Net/init.luau"), "");
				await fs.writeFile(abs("src/Net/Util.luau"), "");
				await fs.writeFile(abs("src/Net/server/Remote.luau"), "");
				await fs.writeFile(abs("src/Net/client/Hud.luau"), "");

				const result = await prepare(
					configOf({
						routes: {
							server: "ServerScriptService",
							client: "StarterPlayer/StarterPlayerScripts",
							"*": "ReplicatedStorage/shared",
						},
					})
				);

				expect(
					result.unwrap().summary.routes.map(({ files }) => files)
				).toEqual([1, 1, 2]);
			});

			it("should count the files no route governs", async () => {
				await fs.writeFile(abs("src/A.luau"), "");
				await fs.writeFile(abs("src/B.client.luau"), "");

				const result = await prepare(
					configOf({ routes: { server: "ServerScriptService" } })
				);

				expect(result.unwrap().summary.unrouted).toBe(2);
			});

			it("should count the files a later source path replaced", async () => {
				await fs.writeFile(abs("src/A.luau"), "");
				await fs.writeFile(abs("lib/A.luau"), "");

				const result = await prepare(
					configOf({ sourcePaths: [abs("src"), abs("lib")] })
				);

				expect(result.unwrap().summary.replaced).toBe(1);
			});

			it("should count a file the tree displaced, and not under its route", async () => {
				await fs.writeFile(abs("src/A.luau"), "");
				await fs.writeFile(abs("src/B.luau"), "");

				const result = await prepare(
					configOf({
						project: {
							name: "repo",
							tree: {
								$className: "DataModel",
								ReplicatedStorage: {
									A: { $path: "A.luau" },
								},
							},
						},
					})
				);

				const { summary } = result.unwrap();
				expect(summary.displaced).toBe(1);
				expect(summary.routes).toMatchObject([{ key: "*", files: 1 }]);
			});

			it("should count a file the last source path replaced", async () => {
				await fs.writeFile(abs("src/A.luau"), "");
				await fs.writeFile(abs("lib/A.luau"), "");

				const result = await prepare(
					configOf({ sourcePaths: [abs("src"), abs("lib")] })
				);

				expect(result.unwrap().summary.replaced).toBe(1);
			});
		});

		it("should fail on an invalid folder meta file", async () => {
			await fs.writeFile(abs("src/A.luau"), "");
			await fs.writeFile(abs("src/init.meta.json"), "[]");

			const result = preparedOf(
				await pipelineOf(fs, await indexOf(fs, [abs("src")])).run(
					configOf()
				)
			);

			expect(result.isErr() && result.error.diagnostics).toMatchObject([
				{ code: "meta.notAnObject" },
			]);
		});

		it("should check the compiled path only when nothing is known of it", async () => {
			await fs.writeFile(abs("src/A.luau"), "");
			const config = configOf({ compiledPath: abs("dist") });
			const pipeline = pipelineOf(
				fs,
				await indexOf(fs, config.sourcePaths)
			);

			const checked = preparedOf(await pipeline.run(config));
			const known = preparedOf(
				await pipeline.run(config, SyncWarnings.known([]))
			);

			expect(checked.unwrap().findings.sync).toMatchObject({
				kind: "known",
				warnings: [{ code: "output.nothingEmitted" }],
			});
			expect(known.unwrap().findings.sync).toEqual(
				SyncWarnings.known([])
			);
		});

		it("should leave the compiled path to check after the write when deferred", async () => {
			await fs.writeFile(abs("src/A.luau"), "");
			const config = configOf({ compiledPath: abs("dist") });
			const pipeline = pipelineOf(
				fs,
				await indexOf(fs, config.sourcePaths)
			);

			const deferred = preparedOf(
				await pipeline.run(config, SyncWarnings.deferred)
			);

			expect(deferred.unwrap().findings.sync).toEqual({
				kind: "deferred",
			});
		});
	});

	describe("a compiler that leaves sources out", () => {
		const lobby = () =>
			configOf({
				sourcePaths: [abs("common/src"), abs("lobby/src")],
				compiledPath: abs("out/lobby"),
				routes: { server: "ServerScriptService" },
			});

		beforeEach(async () => {
			await fs.writeFile(
				abs("tsconfig.lobby.json"),
				JSON.stringify({
					compilerOptions: { rootDir: ".", outDir: "out/lobby" },
					include: ["common/src", "lobby/src"],
					exclude: ["common/src/**/*.spec.ts"],
				})
			);
			await fs.writeFile(abs("common/src/server/a.ts"), "");
			await fs.writeFile(abs("common/src/server/a.spec.ts"), "");
			await fs.writeFile(abs("common/src/feature/server/b.ts"), "");
			await fs.createDirectory(abs("lobby/src"));
		});

		it("should neither list nor stand in for a source it leaves out", async () => {
			const prepared = (await prepare(lobby())).unwrap();
			const service = Object.keys(
				prepared.projectFile.tree.ServerScriptService as object
			);

			expect(service).toEqual(expect.arrayContaining(["a", "feature"]));
			expect(service).not.toContain("a.spec");
			expect(prepared.placeholders.map(({ path }) => path)).toEqual(
				expect.arrayContaining([
					abs("out/lobby/common/src/server/a.luau"),
				])
			);
			expect(prepared.placeholders.map(({ path }) => path)).not.toContain(
				abs("out/lobby/common/src/server/a.spec.luau")
			);
		});

		it("should keep a left-out source the compiler wrote anyway, as for an import", async () => {
			await fs.writeFile(
				abs("out/lobby/common/src/server/a.spec.luau"),
				"return {}"
			);

			const prepared = (await prepare(lobby())).unwrap();

			expect(
				Object.keys(
					prepared.projectFile.tree.ServerScriptService as object
				)
			).toContain("a.spec");
		});

		it("should still keep Rojo from a left-out source's output that globIgnorePaths names", async () => {
			const prepared = (
				await prepare(
					configOf({
						sourcePaths: [abs("common/src")],
						compiledPath: abs("out/lobby"),
						routes: { server: "ServerScriptService" },
						ignored: [abs("common/src/server/a.spec.ts")],
					})
				)
			).unwrap();

			expect(prepared.projectFile.globIgnorePaths).toEqual(
				expect.arrayContaining([expect.stringContaining("a.spec.luau")])
			);
		});

		it("should read the tsconfig as one of the files the write reads", async () => {
			const prepared = (await prepare(lobby())).unwrap();

			expect(prepared.readFiles).toContain(abs("tsconfig.lobby.json"));
		});
	});
});
