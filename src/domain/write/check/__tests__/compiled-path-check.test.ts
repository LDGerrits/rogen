import { exampleMessage } from "../../../../__tests__/diagnostic-examples.js";
import { jest } from "@jest/globals";
import { DisposableStore } from "../../../../base/disposable.js";
import { Diagnostic } from "../../../../platform/diagnostics/diagnostic.js";
import { FileType } from "../../../../platform/file-system/file-system-service.js";
import { MemoryFileSystemService } from "../../../../platform/file-system/memory-file-system-service.js";
import { ResolvedConfigSpec } from "../../../config/__tests__/mock-config-service.js";
import { ResolvedConfig } from "../../../config/resolved-config.js";
import { CompilerScope, SyncTool } from "../../../toolchain/toolchain.js";
import { PLACEHOLDER_SOURCE } from "../../compiled-layout.js";
import {
	abs,
	absPosix,
	configOf as baseConfigOf,
	indexOf,
	placeFiles,
	syncTools,
	writeFiles,
} from "../../__tests__/fixtures.js";
import { compiledPathCheckOf } from "../../__tests__/write-of.js";
import { Placer } from "../../placer.js";

describe("CompiledPathCheck", () => {
	describe("check", () => {
		const emittedConfigOf = (
			overrides: ResolvedConfigSpec = {}
		): ResolvedConfig =>
			baseConfigOf({ compiledPath: abs("out"), ...overrides });

		describe("nothing emitted", () => {
			let fs: MemoryFileSystemService;
			let store: DisposableStore;

			const check = async (
				fs: MemoryFileSystemService,
				config: ResolvedConfig
			): Promise<Diagnostic[]> => {
				const index = await indexOf(fs, config.sourcePaths);
				const warnings = await compiledPathCheckOf(fs).check(
					placeFiles(index, config, syncTools).unwrap()
				);
				return warnings.filter(
					({ code }) => code === "output.nothingEmitted"
				);
			};

			beforeEach(async () => {
				fs = new MemoryFileSystemService();
				store = new DisposableStore();
			});

			afterEach(() => {
				store[Symbol.dispose]();
			});

			it("should find the output of a folder named like a file a tool renames", async () => {
				await writeFiles(fs, "src/net.ts/a.ts", "out/net.ts/a.luau");

				expect(await check(fs, emittedConfigOf())).toEqual([]);
			});

			describe("rule", () => {
				it("should report nothing without a compiledPath", async () => {
					await fs.writeFile(abs("src/Inventory/A.luau"), "");

					expect(
						await check(
							fs,
							emittedConfigOf({ compiledPath: undefined })
						)
					).toEqual([]);
				});

				it("should report nothing when the emitted paths exist", async () => {
					await fs.writeFile(abs("src/Inventory/A.ts"), "");
					await fs.writeFile(abs("out/Inventory/A.luau"), "");

					expect(await check(fs, emittedConfigOf())).toEqual([]);
				});

				it("should report nothing when only some of a source path's paths exist", async () => {
					await fs.writeFile(abs("src/Inventory/A.ts"), "");
					await fs.writeFile(abs("src/Combat/B.ts"), "");
					await fs.writeFile(abs("out/Combat/B.luau"), "");

					expect(await check(fs, emittedConfigOf())).toEqual([]);
				});

				it("should skip a source path that does not exist", async () => {
					expect(await check(fs, emittedConfigOf())).toEqual([]);
				});

				it("should skip a source path with nothing in it", async () => {
					await fs.createDirectory(abs("src"));

					expect(await check(fs, emittedConfigOf())).toEqual([]);
				});

				it("should warn once on the compiled path when it does not exist, whatever the source paths", async () => {
					await fs.writeFile(abs("src/Inventory/A.ts"), "");
					await fs.writeFile(abs("tests/Inventory.spec.ts"), "");

					const warnings = await check(
						fs,
						emittedConfigOf({
							sourcePaths: [abs("src"), abs("tests")],
						})
					);

					expect(warnings).toHaveLength(1);
					expect(warnings[0]).toMatchObject({
						code: "output.nothingEmitted",
						resource: abs("out"),
						message:
							'the compiled path "out" doesn\'t exist yet. Run your compiler or processor first.',
					});
				});

				it("should leave out the nearest path when the expected path itself exists", async () => {
					await fs.writeFile(abs("src/Inventory/A.ts"), "");
					await fs.createDirectory(abs("out"));

					const warnings = await check(fs, emittedConfigOf());

					expect(warnings).toMatchObject([
						{
							code: "output.nothingEmitted",
							resource: abs("src"),
							message:
								'source path "src" has no output under "out". Has your compiler or processor run?',
						},
					]);
				});

				it("should leave out the nearest path when each source path's folder holds only empty folders", async () => {
					await fs.writeFile(abs("src/Inventory/A.ts"), "");
					await fs.writeFile(abs("tests/Inventory.spec.ts"), "");
					await fs.createDirectory(abs("out/src/Inventory"));
					await fs.createDirectory(abs("out/tests"));

					const warnings = await check(
						fs,
						emittedConfigOf({
							sourcePaths: [abs("src"), abs("tests")],
						})
					);

					expect(warnings.map(({ message }) => message)).toEqual([
						'source path "src" has no output under "out/src". Has your compiler or processor run?',
						'source path "tests" has no output under "out/tests". Has your compiler or processor run?',
					]);
				});

				it("should take a compiled path that holds only empty folders as nothing emitted", async () => {
					await fs.writeFile(abs("src/Inventory/A.ts"), "");
					await fs.createDirectory(abs("out/Inventory"));

					const warnings = await check(fs, emittedConfigOf());

					expect(warnings).toMatchObject([
						{ code: "output.nothingEmitted", resource: abs("src") },
					]);
				});

				it("should take a compiled path that holds only placeholder scripts as nothing emitted", async () => {
					await fs.writeFile(abs("src/Save.server.ts"), "");
					await fs.writeFile(
						abs("out/Save.server.luau"),
						PLACEHOLDER_SOURCE
					);

					const warnings = await check(fs, emittedConfigOf());

					expect(warnings).toMatchObject([
						{ code: "output.nothingEmitted", resource: abs("src") },
					]);
				});

				it("should warn once for the source path whose paths went missing and stay quiet for the other", async () => {
					await fs.writeFile(abs("src/Inventory/A.ts"), "");
					await fs.writeFile(abs("tests/Inventory.spec.ts"), "");
					await fs.writeFile(abs("out/Inventory/A.luau"), "");
					await fs.writeFile(
						abs("out/tests/Inventory.spec.luau"),
						""
					);

					const warnings = await check(
						fs,
						emittedConfigOf({
							sourcePaths: [abs("src"), abs("tests")],
						})
					);

					expect(warnings).toHaveLength(1);
					expect(warnings[0].resource).toEqual(abs("src"));
					expect(warnings[0].message).toContain('source path "src"');
					expect(warnings[0].message).toContain('under "out/src"');
					expect(warnings[0].message).toContain(
						'Found "out/Inventory"'
					);
				});

				it("should find output rooted one level deeper than expected", async () => {
					await fs.writeFile(abs("src/Inventory/A.ts"), "");
					await fs.writeFile(abs("out/src/Inventory/A.luau"), "");

					const warnings = await check(fs, emittedConfigOf());

					expect(warnings).toHaveLength(1);
					expect(warnings[0].message).toContain('under "out"');
					expect(warnings[0].message).toContain(
						'Found "out/src/Inventory" — is the output of your compiler or processor rooted differently?'
					);
				});

				it("should warn about a missing compiled path when only one source path has files", async () => {
					await fs.writeFile(abs("src/Inventory/A.ts"), "");
					await fs.createDirectory(abs("tests"));

					const warnings = await check(
						fs,
						emittedConfigOf({
							sourcePaths: [abs("src"), abs("tests")],
						})
					);

					expect(warnings).toHaveLength(1);
					expect(warnings[0].resource).toEqual(abs("out"));
				});

				it("should skip a source path that holds only dotfiles", async () => {
					await fs.writeFile(abs("src/.gitkeep"), "");

					expect(await check(fs, emittedConfigOf())).toEqual([]);
				});

				it("should name the compiled path as the nearest path when the source path's folder under it is missing", async () => {
					await fs.writeFile(abs("src/Inventory/A.ts"), "");
					await fs.writeFile(abs("tests/Inventory.spec.ts"), "");
					await fs.createDirectory(abs("out"));

					const warnings = await check(
						fs,
						emittedConfigOf({
							sourcePaths: [abs("src"), abs("tests")],
						})
					);

					expect(warnings.map(({ resource }) => resource)).toEqual([
						abs("src"),
						abs("tests"),
					]);
					for (const { message } of warnings)
						expect(message).toContain(
							'nearest path that exists is "out"'
						);
				});

				it.each([
					[
						"a level up",
						"out/server/Inventory/A.luau",
						"out/server/Inventory",
					],
					["two levels up", "out/Inventory/A.luau", "out/Inventory"],
				])(
					"should find output rooted %s from where it was expected",
					async (_where, written, found) => {
						await fs.writeFile(
							abs("src/server/Inventory/A.ts"),
							""
						);
						await fs.writeFile(abs("tests/unit/A.spec.ts"), "");
						await fs.writeFile(abs(written), "");

						const warnings = await check(
							fs,
							emittedConfigOf({
								sourcePaths: [
									abs("src/server"),
									abs("tests/unit"),
								],
							})
						);

						expect(
							warnings.find(
								({ resource }) => resource === abs("src/server")
							)?.message
						).toContain(`Found "${found}"`);
					}
				);

				it("should ignore dotfiles such as marker files", async () => {
					await fs.writeFile(abs("src/@server"), "");
					await fs.writeFile(abs("src/Inventory/A.luau"), "");
					await fs.writeFile(abs("out/Inventory/A.luau"), "");

					expect(await check(fs, emittedConfigOf())).toEqual([]);
				});
			});
		});

		const distConfigOf = (
			overrides: ResolvedConfigSpec = {}
		): ResolvedConfig =>
			baseConfigOf({ compiledPath: abs("dist"), ...overrides });

		describe("data file converted", () => {
			let fs: MemoryFileSystemService;
			let store: DisposableStore;

			const write = (...paths: string[]) => writeFiles(fs, ...paths);

			const check = async (
				overrides: ResolvedConfigSpec = {},
				tools: readonly SyncTool[] = syncTools
			) => {
				const config = distConfigOf(overrides);
				const index = await indexOf(fs, config.sourcePaths);
				const warnings = await compiledPathCheckOf(fs).check(
					placeFiles(index, config, tools).unwrap()
				);
				return warnings.filter(
					({ code }) => code === "output.dataFileConverted"
				);
			};

			beforeEach(() => {
				fs = new MemoryFileSystemService();
				store = new DisposableStore();
			});

			afterEach(() => {
				store[Symbol.dispose]();
			});

			it("should warn when dist/Note.lua stands where dist/Note.txt is expected", async () => {
				await write(
					"src/Note.txt",
					"src/Other.luau",
					"dist/Note.lua",
					"dist/Other.luau"
				);

				const [warning, ...others] = await check();

				expect(others).toEqual([]);
				expect(warning).toMatchObject({
					code: "output.dataFileConverted",
					resource: abs("default.project.json"),
				});
				expect(warning.message).toContain(
					`1 data file became a Lua module under "dist" (src/Note.txt -> dist/Note.lua)`
				);
				expect(warning.message).toContain(
					"Darklua converts data files"
				);
			});

			it("should check every data extension", async () => {
				await write(
					"src/A.json",
					"src/B.toml",
					"src/C.yaml",
					"src/Other.luau",
					"dist/A.lua",
					"dist/B.lua",
					"dist/C.lua",
					"dist/Other.luau"
				);

				const [warning] = await check();

				expect(warning.message).toContain("3 data files became");
			});

			it("should find the .lua of a .model.json by its stem", async () => {
				await write(
					"src/D.model.json",
					"src/Other.luau",
					"dist/D.model.lua",
					"dist/Other.luau"
				);

				const [warning] = await check();

				expect(warning.message).toContain(
					"src/D.model.json -> dist/D.model.lua"
				);
			});

			it("should list the first few and elide the rest", async () => {
				const names = ["A", "B", "C", "D", "E"];
				await write(
					"src/Other.luau",
					"dist/Other.luau",
					...names.flatMap((name) => [
						`src/${name}.txt`,
						`dist/${name}.lua`,
					])
				);

				const [warning] = await check();

				expect(warning.message).toContain("5 data files became");
				expect(warning.message).toContain("…)");
			});

			it("should not warn about a data file that exists under the compiled path", async () => {
				await write(
					"src/Note.txt",
					"src/Other.luau",
					"dist/Note.txt",
					"dist/Note.lua",
					"dist/Other.luau"
				);

				expect(await check()).toEqual([]);
			});

			it("should not warn about a data file with no .lua beside its missing copy", async () => {
				await write(
					"src/Note.txt",
					"src/Other.luau",
					"dist/Other.luau"
				);

				expect(await check()).toEqual([]);
			});

			it("should not warn without a compiled path or before the compiler has run", async () => {
				await write("src/Note.txt", "dist/Note.lua");

				expect(await check({ compiledPath: undefined })).toEqual([]);
				expect(await check()).toEqual([]);
			});

			it("should check nothing when no tool converts data files", async () => {
				await write(
					"src/Note.txt",
					"src/Other.luau",
					"dist/Note.lua",
					"dist/Other.luau"
				);

				expect(await check({}, [])).toEqual([]);
			});

			it("should look for the module a tool says it writes, and give that tool's note", async () => {
				await write(
					"src/Note.txt",
					"src/Other.luau",
					"dist/Note.txt.luau",
					"dist/Other.luau"
				);

				const [warning] = await check({}, [
					{
						id: "other",
						dataReplacement: {
							suffix: ".txt.luau",
							note: "Other converts them.",
						},
					},
				]);

				expect(warning.message).toContain("-> dist/Note.txt.luau");
				expect(warning.message).toContain("Other converts them.");
			});
		});

		describe("meta not synced", () => {
			let fs: MemoryFileSystemService;
			let store: DisposableStore;

			const write = (...paths: string[]) => writeFiles(fs, ...paths);

			const check = async (
				overrides: ResolvedConfigSpec = {},
				tools: readonly SyncTool[] = syncTools
			) => {
				const config = distConfigOf(overrides);
				const index = await indexOf(fs, config.sourcePaths);
				const warnings = await compiledPathCheckOf(fs).check(
					placeFiles(index, config, tools).unwrap()
				);
				return warnings.filter(
					({ code }) => code === "output.metaNotSynced"
				);
			};

			beforeEach(() => {
				fs = new MemoryFileSystemService();
				store = new DisposableStore();
			});

			afterEach(() => {
				store[Symbol.dispose]();
			});

			describe("checkSyncMeta", () => {
				const mounting = (mounted: string) => ({
					project: {
						tree: {
							$className: "DataModel",
							ServerStorage: { Boot: { $path: mounted } },
						},
					},
				});

				it("should report nothing without a compiledPath", async () => {
					await write("src/Save.server.luau", "src/Save.meta.json");

					expect(await check({ compiledPath: undefined })).toEqual(
						[]
					);
				});

				it("should report nothing when every meta file was copied", async () => {
					await write(
						"src/Inventory/Save.server.ts",
						"src/Inventory/Save.meta.json",
						"src/Inventory/init.meta.json",
						"dist/Inventory/Save.server.luau",
						"dist/Inventory/Save.meta.json",
						"dist/Inventory/init.meta.json"
					);

					expect(await check()).toEqual([]);
				});

				it("should report nothing for the meta file of a file the tree mounts, which Rojo reads beside it", async () => {
					await write(
						"src/Vendor/Boot.luau",
						"src/Vendor/Boot.meta.json",
						"src/Keep.luau",
						"dist/Keep.luau"
					);

					expect(
						await check(mounting("src/Vendor/Boot.luau"))
					).toEqual([]);
				});

				it("should still warn about the meta file of a routed file beside a mounted one", async () => {
					await write(
						"src/Vendor/Boot.luau",
						"src/Vendor/Other.luau",
						"src/Vendor/Other.meta.json",
						"dist/Vendor/Other.luau"
					);

					const [warning, ...rest] = await check(
						mounting("src/Vendor/Boot.luau")
					);

					expect(rest).toEqual([]);
					expect(warning.message).toContain(
						`1 meta file has no copy under "dist" (${absPosix("src/Vendor/Other.meta.json")})`
					);
				});

				it("should still warn about a meta file named like a file mounted from another folder", async () => {
					await write(
						"src/Vendor/Boot.luau",
						"src/Other/Boot.luau",
						"src/Other/Boot.meta.json",
						"dist/Other/Boot.luau"
					);

					expect(
						await check(mounting("src/Vendor/Boot.luau"))
					).toMatchObject([{ code: "output.metaNotSynced" }]);
				});

				it("should warn once for the meta files missing from the compiled path", async () => {
					await write(
						"src/Inventory/Save.server.luau",
						"src/Inventory/Save.meta.json",
						"src/Inventory/init.meta.json",
						"dist/Inventory/Save.server.luau"
					);

					const warnings = await check();

					expect(warnings).toHaveLength(1);
					expect(warnings[0]).toMatchObject({
						code: "output.metaNotSynced",
						resource: abs("default.project.json"),
					});
					expect(warnings[0].message).toContain(
						`2 meta files have no copy under "dist" (${absPosix("src/Inventory/Save.meta.json")}, ${absPosix("src/Inventory/init.meta.json")})`
					);
					expect(warnings[0].message).not.toContain(".meta.lua");
				});

				it("should give the note of the processor that converted a meta file", async () => {
					await write(
						"src/Inventory/Save.server.luau",
						"src/Inventory/Save.meta.json",
						"dist/Inventory/Save.server.luau",
						"dist/Inventory/Save.meta.lua"
					);

					const warnings = await check();

					expect(warnings).toHaveLength(1);
					expect(warnings[0].message).toContain(
						"Darklua converts every .meta.json."
					);
					expect(
						warnings[0].message.replace(
							absPosix("src/Inventory/Save.meta.json"),
							"src/Inventory/Save.meta.json"
						)
					).toBe(exampleMessage("output.metaNotSynced"));
				});

				it("should find the module a processor made of a .meta.jsonc", async () => {
					await write(
						"src/Inventory/Save.server.luau",
						"src/Inventory/Save.meta.jsonc",
						"dist/Inventory/Save.server.luau",
						"dist/Inventory/Save.meta.lua"
					);

					const warnings = await check();

					expect(warnings).toHaveLength(1);
					expect(warnings[0].message).toContain("Save.meta.jsonc)");
					expect(warnings[0].message).toContain(
						"Darklua converts every .meta.json."
					);
				});

				it("should describe whatever conversion a processor contributes", async () => {
					await write(
						"src/Inventory/Save.server.luau",
						"src/Inventory/Save.meta.json",
						"dist/Inventory/Save.server.luau",
						"dist/Inventory/Save.meta.yaml"
					);

					const warnings = await check({}, [
						{
							id: "yaml",
							metaReplacement: {
								suffix: ".meta.yaml",
								note: "Yaml it is.",
							},
						},
					]);

					expect(warnings[0].message).toContain("Yaml it is.");
				});

				it("should not mention a conversion when no processor contributes one", async () => {
					await write(
						"src/Inventory/Save.server.luau",
						"src/Inventory/Save.meta.json",
						"dist/Inventory/Save.server.luau",
						"dist/Inventory/Save.meta.lua"
					);

					const warnings = await check({}, []);

					expect(warnings[0].message).not.toContain(
						"Darklua converts"
					);
				});

				it("should leave out meta that no file claims", async () => {
					await write(
						"src/Inventory/Save.server.luau",
						"src/Inventory/Save.server.meta.json",
						"dist/Inventory/Save.server.luau"
					);

					expect(await check()).toEqual([]);
				});

				it("should skip a source path with no output under the compiled path", async () => {
					await write(
						"src/Inventory/Save.server.luau",
						"src/Inventory/Save.meta.json"
					);

					expect(await check()).toEqual([]);
				});

				it("should count a meta file the ignore globs match, which Rojo still applies", async () => {
					await write(
						"src/Inventory/Save.server.luau",
						"src/Inventory/Save.meta.json",
						"dist/Inventory/Save.server.luau"
					);

					expect(
						await check({
							ignored: [abs("src/Inventory/Save.meta.json")],
						})
					).toMatchObject([{ code: "output.metaNotSynced" }]);
				});
			});
		});

		describe("placeholders left", () => {
			let fs: MemoryFileSystemService;

			const check = async () => {
				const config = distConfigOf();
				const index = await indexOf(fs, config.sourcePaths);
				const warnings = await compiledPathCheckOf(fs).check(
					placeFiles(index, config, syncTools).unwrap()
				);
				return warnings.filter(
					({ code }) => code === "output.placeholderLeft"
				);
			};

			beforeEach(() => {
				fs = new MemoryFileSystemService();
			});

			it("should warn about a placeholder the compiler passed over", async () => {
				await writeFiles(fs, "src/A/Real.ts", "src/A/Skipped.ts");
				await fs.writeFile(
					abs("dist/A/Skipped.luau"),
					PLACEHOLDER_SOURCE
				);
				await writeFiles(fs, "dist/A/Real.luau");

				expect(await check()).toEqual([
					expect.objectContaining({
						code: "output.placeholderLeft",
						resource: abs("default.project.json"),
						message:
							"dist/A/Skipped.luau still holds Rogen's placeholder, though newer files were compiled. If the compiler leaves its source out, add it to globIgnorePaths; else check the compiler's errors.",
					}),
				]);
			});

			it("should not warn while the compiler hasn't run since the source changed", async () => {
				await writeFiles(fs, "src/A/Real.ts", "dist/A/Real.luau");
				await writeFiles(fs, "src/A/New.ts");
				await fs.writeFile(abs("dist/A/New.luau"), PLACEHOLDER_SOURCE);

				expect(await check()).toEqual([]);
			});

			it("should name every placeholder the compiler passed over", async () => {
				await writeFiles(
					fs,
					"src/A/Real.ts",
					"src/A/One.ts",
					"src/A/Two.ts"
				);
				await fs.writeFile(abs("dist/A/One.luau"), PLACEHOLDER_SOURCE);
				await fs.writeFile(abs("dist/A/Two.luau"), PLACEHOLDER_SOURCE);
				await writeFiles(fs, "dist/A/Real.luau");

				expect(await check()).toMatchObject([
					{
						message:
							"dist/A/One.luau, dist/A/Two.luau still hold Rogen's placeholders, though newer files were compiled. If the compiler leaves their sources out, add them to globIgnorePaths; else check the compiler's errors.",
					},
				]);
			});

			it("should not count a newer file no source of the config makes", async () => {
				await writeFiles(fs, "src/A/Real.ts", "dist/A/Real.luau");
				await writeFiles(fs, "src/A/New.ts");
				await fs.writeFile(abs("dist/A/New.luau"), PLACEHOLDER_SOURCE);
				await writeFiles(fs, "dist/include/RuntimeLib.luau");

				expect(await check()).toEqual([]);
			});

			it("should not count another placeholder as the compiler's work", async () => {
				await writeFiles(fs, "src/A/One.ts", "src/A/Two.ts");
				await fs.writeFile(abs("dist/A/One.luau"), PLACEHOLDER_SOURCE);
				await fs.writeFile(abs("dist/A/Two.luau"), PLACEHOLDER_SOURCE);

				expect(await check()).toEqual([]);
			});
		});

		describe("orphan compiled files", () => {
			let fs: MemoryFileSystemService;

			const write = (...paths: string[]) => writeFiles(fs, ...paths);

			const check = async (overrides: ResolvedConfigSpec = {}) => {
				const config = distConfigOf(overrides);
				const index = await indexOf(fs, config.sourcePaths);
				const warnings = await compiledPathCheckOf(fs).check(
					placeFiles(index, config, syncTools).unwrap()
				);
				return warnings.filter(
					({ code }) => code === "compiled.orphan"
				);
			};

			beforeEach(() => {
				fs = new MemoryFileSystemService();
			});

			it("should warn about a compiled file no source makes, naming its folder", async () => {
				await write(
					"src/A/Real.luau",
					"dist/A/Real.luau",
					"dist/A/Old.luau"
				);

				const [warning, ...others] = await check();

				expect(others).toEqual([]);
				expect(warning).toMatchObject({
					code: "compiled.orphan",
					resource: abs("dist/A"),
					message:
						"dist/A/Old.luau is in the compiled path and no source file makes it. Delete it, or compile again from a clean folder.",
				});
			});

			it("should warn about the output of a source the compiler leaves out", async () => {
				await write(
					"src/A/Real.ts",
					"src/A/Real.spec.ts",
					"dist/A/Real.luau"
				);
				await fs.writeFile(
					abs("dist/A/Real.spec.luau"),
					PLACEHOLDER_SOURCE
				);
				const config = distConfigOf();
				const placement = new Placer(
					await indexOf(fs, config.sourcePaths),
					config,
					syncTools,
					new Map(),
					new CompilerScope(
						(source) => !source.endsWith(".spec.ts"),
						[]
					)
				)
					.place()
					.unwrap();

				const warnings = await compiledPathCheckOf(fs).check(placement);

				expect(warnings).toMatchObject([
					{
						code: "compiled.orphan",
						resource: abs("dist/A"),
						message: expect.stringContaining(
							"dist/A/Real.spec.luau"
						),
					},
				]);
			});

			it("should not warn about a compiled file the tree mounts", async () => {
				await write(
					"src/A/Real.luau",
					"dist/A/Real.luau",
					"dist/runtime.luau"
				);

				expect(
					await check({
						project: {
							tree: {
								$className: "DataModel",
								ReplicatedStorage: {
									$className: "ReplicatedStorage",
									Runtime: { $path: "dist/runtime.luau" },
								},
							},
						},
					})
				).toEqual([]);
			});

			it("should not warn about a compiled file inside a folder the tree mounts", async () => {
				await write(
					"src/A/Real.luau",
					"dist/A/Real.luau",
					"dist/lib/runtime.luau"
				);

				expect(
					await check({
						project: {
							tree: {
								$className: "DataModel",
								ReplicatedStorage: {
									$className: "ReplicatedStorage",
									Lib: { $path: "dist/lib" },
								},
							},
						},
					})
				).toEqual([]);
			});

			it("should not warn about a cache file the compiler writes for itself", async () => {
				await write(
					"src/A/Real.luau",
					"dist/A/Real.luau",
					"dist/rbxts.copyfiles.json"
				);

				expect(await check()).toEqual([]);
			});

			it("should still warn about a cache file's name below the compiled path's root", async () => {
				await write(
					"src/A/Real.luau",
					"dist/A/Real.luau",
					"dist/A/rbxts.copyfiles.json"
				);

				const [warning] = await check();

				expect(warning.message).toContain(
					"dist/A/rbxts.copyfiles.json"
				);
			});

			it("should warn in a folder that cannot collapse", async () => {
				await write(
					"src/A/Real.server.luau",
					"src/A/Other.luau",
					"dist/A/Real.server.luau",
					"dist/A/Other.luau",
					"dist/A/Old.luau"
				);
				await fs.writeFile(abs("src/A/Other.meta.json"), "{}");
				await fs.writeFile(abs("dist/A/Other.meta.json"), "{}");

				const [warning] = await check();

				expect(warning.message).toContain("dist/A/Old.luau");
			});

			it("should warn once per folder and list a few of its files", async () => {
				await write(
					"src/A/Real.luau",
					"dist/A/Real.luau",
					"dist/A/O1.luau",
					"dist/A/O2.luau",
					"dist/A/O3.luau",
					"dist/A/O4.luau",
					"dist/B/Gone.luau",
					"src/B/Kept.luau",
					"dist/B/Kept.luau"
				);

				const warnings = await check();

				expect(warnings.map(({ resource }) => resource)).toEqual([
					abs("dist/A"),
					abs("dist/B"),
				]);
				expect(warnings[0].message).toEqual(
					"dist/A/O1.luau, dist/A/O2.luau, dist/A/O3.luau, … are in the compiled path and no source file makes them. Delete them, or compile again from a clean folder."
				);
			});

			it("should find an orphan in a nested folder", async () => {
				await write(
					"src/A/B/Real.luau",
					"dist/A/B/Real.luau",
					"dist/A/B/Old.luau"
				);

				const [warning] = await check();

				expect(warning.resource).toEqual(abs("dist/A/B"));
			});

			it("should not warn about a compiled file that has its source", async () => {
				await write(
					"src/A/Real.luau",
					"dist/A/Real.luau",
					"src/A/Server.server.luau",
					"dist/A/Server.server.luau",
					"src/A/Plain.lua",
					"dist/A/Plain.luau"
				);

				expect(await check()).toEqual([]);
			});

			it("should warn inside a source path named like a file a tool renames", async () => {
				await write(
					"lib.ts/A.ts",
					"src/B.ts",
					"dist/lib.ts/A.luau",
					"dist/lib.ts/Old.luau",
					"dist/src/B.luau"
				);

				const [warning] = await check({
					sourcePaths: [abs("lib.ts"), abs("src")],
				});

				expect(warning.message).toContain("dist/lib.ts/Old.luau");
			});

			it("should match a roblox-ts source to the .luau it compiles to", async () => {
				await write(
					"src/A/Real.ts",
					"src/A/Comp.tsx",
					"src/A/Tool.server.ts",
					"src/A/index.ts",
					"src/types.d.ts",
					"dist/A/Real.luau",
					"dist/A/Comp.luau",
					"dist/A/Tool.server.luau",
					"dist/A/init.luau"
				);

				expect(await check()).toEqual([]);
			});

			it("should warn about a roblox-ts output no .ts makes", async () => {
				await write(
					"src/A/Real.ts",
					"dist/A/Real.luau",
					"dist/A/Old.luau"
				);

				const [warning] = await check();

				expect(warning.message).toContain("dist/A/Old.luau");
			});

			it("should not warn about a file Rojo does not sync", async () => {
				await write(
					"src/A/Real.ts",
					"dist/A/Real.luau",
					"dist/A/Lib.d.ts",
					"dist/tsconfig.tsbuildinfo",
					"dist/A/notes.md"
				);

				expect(await check()).toEqual([]);
			});

			it("should still warn about an orphan Rojo syncs beside files it does not", async () => {
				await write(
					"src/A/Real.ts",
					"dist/A/Real.luau",
					"dist/A/Lib.d.ts",
					"dist/A/Old.luau"
				);

				const [warning] = await check();

				expect(warning.message).toContain("dist/A/Old.luau");
				expect(warning.message).not.toContain("Lib.d.ts");
			});

			it("should match the Lua modules a processor makes from data and meta files", async () => {
				await write(
					"src/A/Real.luau",
					"dist/A/Real.luau",
					"src/A/Rates.json",
					"dist/A/Rates.lua",
					"src/A/Model.model.json",
					"dist/A/Model.model.lua",
					"src/A/Real.meta.json",
					"dist/A/Real.meta.lua"
				);

				expect(await check()).toEqual([]);
			});

			it("should count a source Rogen leaves out as making its compiled file", async () => {
				await write(
					"src/A/Real.luau",
					"dist/A/Real.luau",
					"src/A/Spec.spec.luau",
					"dist/A/Spec.spec.luau"
				);

				expect(await check({ ignored: ["**/*.spec.luau"] })).toEqual(
					[]
				);
			});

			it("should report nothing without a compiled path", async () => {
				await write("src/A/Real.luau", "dist/A/Old.luau");

				expect(await check({ compiledPath: undefined })).toEqual([]);
			});

			it("should leave a compiled file outside the source paths' folders alone", async () => {
				await write(
					"src/A/Real.luau",
					"tests/T.luau",
					"dist/src/A/Real.luau",
					"dist/tests/T.luau",
					"dist/other/X.luau"
				);

				expect(
					await check({ sourcePaths: [abs("src"), abs("tests")] })
				).toEqual([]);
			});

			it("should report nothing when nothing is emitted for the source path", async () => {
				await write("src/A/Real.luau", "dist/Shifted/Real.luau");

				expect(await check()).toEqual([]);
			});

			it("should pass over a link or an entry that is neither file nor folder in the compiled path", async () => {
				await write("src/A/Real.luau", "dist/A/Real.luau");
				await fs.createSymbolicLink(
					abs("dist/A/Real.luau"),
					abs("dist/A/Link.luau")
				);
				const readDirectory = fs.readDirectory.bind(fs);
				jest.spyOn(fs, "readDirectory").mockImplementation(
					async (dir) => [
						...(await readDirectory(dir)),
						...(dir === abs("dist/A")
							? [
									["Pipe.luau", FileType.Unknown] as [
										string,
										FileType,
									],
								]
							: []),
					]
				);

				expect(await check()).toEqual([]);
			});

			it("should ignore hidden compiled files", async () => {
				await write(
					"src/A/Real.luau",
					"dist/A/Real.luau",
					"dist/A/.gitkeep"
				);

				expect(await check()).toEqual([]);
			});
		});

		describe("a compiled path that is the project's own folder", () => {
			let fs: MemoryFileSystemService;

			const write = (...paths: string[]) => writeFiles(fs, ...paths);

			const check = async (code: string) => {
				const config = baseConfigOf({
					file: abs("game/default.rogen.json"),
					sourcePaths: [abs("src")],
					compiledPath: abs("game"),
				});
				const index = await indexOf(fs, config.sourcePaths);
				const warnings = await compiledPathCheckOf(fs).check(
					placeFiles(index, config, syncTools).unwrap()
				);
				return warnings
					.filter((warning) => warning.code === code)
					.map(({ message }) => message);
			};

			beforeEach(async () => {
				fs = new MemoryFileSystemService();
				await write("game/default.rogen.json");
			});

			it("should name it . when nothing was emitted into it", async () => {
				await write("src/A.ts");

				expect(await check("output.nothingEmitted")).toEqual([
					expect.stringContaining('has no output under ".".'),
				]);
			});

			it("should name it . when meta files have no copy in it", async () => {
				await write(
					"src/A.server.luau",
					"src/A.meta.json",
					"game/A.server.luau"
				);

				expect(await check("output.metaNotSynced")).toEqual([
					expect.stringContaining(
						'1 meta file has no copy under "."'
					),
				]);
			});

			it("should name it . when a data file became a module in it", async () => {
				await write(
					"src/Note.txt",
					"src/A.luau",
					"game/Note.lua",
					"game/A.luau"
				);

				expect(await check("output.dataFileConverted")).toEqual([
					expect.stringContaining(
						'1 data file became a Lua module under "."'
					),
				]);
			});
		});
	});
});
