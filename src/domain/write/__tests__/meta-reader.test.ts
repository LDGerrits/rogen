import { jest } from "@jest/globals";
import { fileSystemError } from "../../../platform/file-system/file-system-service.js";
import { MemoryFileSystemService } from "../../../platform/file-system/memory-file-system-service.js";
import { ResolvedConfig } from "../../config/resolved-config.js";
import { abs, configOf, indexOf, placeFiles, syncTools } from "./fixtures.js";
import { metaReaderOf } from "./write-of.js";

describe("MetaReader", () => {
	type Read = Pick<ResolvedConfig, "sourcePaths" | "ignored">;

	describe("read", () => {
		let fs: MemoryFileSystemService;

		const read = async (overrides: Partial<Read> = {}) => {
			const config: Read = {
				sourcePaths: [abs("src")],
				ignored: [],
				...overrides,
			};
			const index = await indexOf(fs, config.sourcePaths);
			const meta = await metaReaderOf(fs).read(
				placeFiles(index, configOf(config), syncTools).unwrap()
			);
			return meta.map(({ folderMeta }) => folderMeta);
		};

		beforeEach(() => {
			fs = new MemoryFileSystemService();
		});

		it("should say a meta file that vanished while the write ran does not exist", async () => {
			await fs.writeFile(abs("src/Combat/init.meta.json"), "{}");
			jest.spyOn(fs, "readFile").mockRejectedValue(
				fileSystemError(
					"ENOENT",
					"ENOENT: no such file or directory, open 'x'"
				)
			);

			const result = await read();

			expect(result.isErr() && result.error).toMatchObject([
				{
					code: "meta.unreadable",
					message: expect.stringContaining(
						"was removed while the write ran"
					),
				},
			]);
		});

		it("should not read a meta file that is no regular file, such as a pipe, which never ends a read", async () => {
			await fs.writeFile(abs("src/Combat/init.meta.json"), "{}");
			await fs.writeFile(abs("src/Combat/A.luau"), "");
			jest.spyOn(fs, "isFile").mockResolvedValue(false);
			const reading = jest.spyOn(fs, "readFile");

			const result = await read();

			expect(result.isOk()).toBe(true);
			expect(reading).not.toHaveBeenCalledWith(
				abs("src/Combat/init.meta.json")
			);
		});

		it.each([
			["a script", "src/Save.luau", "src/Save.meta.json"],
			["a script's jsonc", "src/Save.luau", "src/Save.meta.jsonc"],
			["a folder", "src/Combat/A.luau", "src/Combat/init.meta.json"],
		])(
			"should fail on a folder where Rojo reads the meta of %s, as Rojo does",
			async (_, file, folder) => {
				await fs.writeFile(abs(file), "");
				await fs.createDirectory(abs(folder));

				const result = await read();

				expect(result.isErr() ? result.error : []).toMatchObject([
					{
						code: "meta.unreadable",
						resource: abs(folder),
						message:
							"the meta file could not be read: it is a folder.",
					},
				]);
			}
		);

		it("should build a folder named like a meta file that nothing reads, as Rojo does", async () => {
			await fs.writeFile(abs("src/Other.luau"), "");
			await fs.createDirectory(abs("src/Lonely.meta.json"));

			expect((await read()).isOk()).toBe(true);
		});

		it("should report a broken folder meta and a broken file meta together, not in two rounds", async () => {
			await fs.writeFile(abs("src/Combat/init.meta.json"), "[1]");
			await fs.writeFile(abs("src/Combat/A.luau"), "");
			await fs.writeFile(abs("src/Save.luau"), "");
			await fs.writeFile(abs("src/Save.meta.json"), '{"id": }');
			await fs.writeFile(abs("src/Load.luau"), "");
			await fs.writeFile(abs("src/Load.meta.json"), "{}");

			const result = await read();

			expect(result.isErr() ? result.error : []).toMatchObject([
				{
					code: "meta.notAnObject",
					resource: abs("src/Combat/init.meta.json"),
				},
				{
					code: "meta.invalidSyntax",
					resource: abs("src/Save.meta.json"),
				},
			]);
		});

		it("should give the reason, without a Node code, for a meta file it could not read", async () => {
			await fs.writeFile(abs("src/Combat/init.meta.json"), "{}");
			jest.spyOn(fs, "readFile").mockRejectedValue(
				fileSystemError(
					"EISDIR",
					"EISDIR: illegal operation on a directory, read"
				)
			);

			const result = await read();

			expect(result.isErr() && result.error).toMatchObject([
				{
					message:
						"the meta file could not be read: illegal operation on a directory.",
				},
			]);
		});

		it("should read every init.meta.json with its folder and fields", async () => {
			await fs.writeFile(
				abs("src/Combat/init.meta.json"),
				JSON.stringify({
					className: "Actor",
					properties: { Enabled: false },
					attributes: { Priority: 1 },
					ignoreUnknownInstances: true,
					id: "combat",
				})
			);
			await fs.writeFile(abs("src/init.meta.json"), "{}");

			const result = await read();

			expect(result.unwrap()).toEqual([
				{
					file: abs("src/Combat/init.meta.json"),
					sourcePath: abs("src"),
					dir: "Combat",
					fields: {
						className: "Actor",
						properties: { Enabled: false },
						attributes: { Priority: 1 },
						ignoreUnknownInstances: true,
						id: "combat",
					},
					merged: [],
				},
				{
					file: abs("src/init.meta.json"),
					sourcePath: abs("src"),
					dir: "",
					fields: {},
					merged: [],
				},
			]);
		});

		it("should warn of a mistyped field in a folder's meta, and of the same file once", async () => {
			await fs.writeFile(
				abs("src/Combat/init.meta.json"),
				'{ "classname": "Actor" }'
			);
			await fs.writeFile(abs("src/Combat/Hit.luau"), "");

			const index = await indexOf(fs, [abs("src")]);
			const meta = await metaReaderOf(fs).read(
				placeFiles(
					index,
					configOf({
						sourcePaths: [abs("src")],
						ignored: [],
					}),
					syncTools
				).unwrap()
			);

			expect(meta.unwrap().warnings).toMatchObject([
				{
					code: "meta.unknownField",
					resource: abs("src/Combat/init.meta.json"),
				},
			]);
		});

		it("should skip a file's meta and an ignored folder's", async () => {
			await fs.writeFile(abs("src/Save.meta.json"), "{ broken");
			await fs.writeFile(abs("src/legacy/init.meta.json"), "{ broken");

			const result = await read({ ignored: [abs("src/legacy")] });

			expect(result.unwrap()).toEqual([]);
		});

		it.each([
			["src/Save.luau", "src/Save.meta.json"],
			["src/Save.server.luau", "src/Save.meta.jsonc"],
			["src/Notes.txt", "src/Notes.meta.json"],
			["src/Strings.csv", "src/Strings.meta.json"],
			["src/Data.json", "src/Data.meta.json"],
		])(
			"should fail on the meta beside %s as on a folder's",
			async (file, metaFile) => {
				await fs.writeFile(abs(file), "");
				await fs.writeFile(abs(metaFile), '{"properties": 5}');

				const result = await read();

				expect(result.isErr() ? result.error : []).toMatchObject([
					{ code: "meta.wrongType", resource: abs(metaFile) },
				]);
			}
		);

		it.each([
			['{"id": }', "meta.invalidSyntax"],
			["[1]", "meta.notAnObject"],
			['{"properties": {"Archivable": null}}', "meta.unreadableValue"],
			['{"ignoreUnknownInstances": "yes"}', "meta.wrongType"],
		])("should fail on a script's meta of %s", async (text, code) => {
			await fs.writeFile(abs("src/Save.luau"), "");
			await fs.writeFile(abs("src/Save.meta.json"), text);

			const result = await read();

			expect(result.isErr() ? result.error : []).toMatchObject([
				{ code, resource: abs("src/Save.meta.json") },
			]);
		});

		it("should leave the meta beside a model alone, as Rojo reads none", async () => {
			await fs.writeFile(abs("src/Part.model.json"), "{}");
			await fs.writeFile(abs("src/Part.meta.json"), '{"properties": 5}');

			expect((await read()).isOk()).toBe(true);
		});

		it("should accept comments, trailing commas and unknown fields", async () => {
			await fs.writeFile(
				abs("src/Combat/init.meta.json"),
				'{\n\t// an actor\n\t"$schema": "x",\n\t"className": "Actor",\n}'
			);

			const result = await read();

			expect(result.unwrap()).toEqual([
				{
					file: abs("src/Combat/init.meta.json"),
					sourcePath: abs("src"),
					dir: "Combat",
					fields: { className: "Actor" },
					merged: [],
				},
			]);
		});

		it("should fail with the file and position when the JSONC is invalid", async () => {
			await fs.writeFile(
				abs("src/Combat/init.meta.json"),
				'{\n\t"className": }'
			);

			const result = await read();

			expect(result.isErr() ? result.error : []).toMatchObject([
				{
					code: "meta.invalidSyntax",
					resource: abs("src/Combat/init.meta.json"),
					position: { line: 2, column: 15 },
				},
			]);
		});

		it("should fail when the meta isn't an object", async () => {
			await fs.writeFile(abs("src/Combat/init.meta.json"), "[]");

			const result = await read();

			expect(result.isErr() ? result.error : []).toMatchObject([
				{
					code: "meta.notAnObject",
					resource: abs("src/Combat/init.meta.json"),
				},
			]);
		});

		it("should fail at the value when a known field has the wrong type", async () => {
			await fs.writeFile(
				abs("src/Combat/init.meta.json"),
				'{\n\t"className": 1,\n\t"attributes": []\n}'
			);

			const result = await read();

			const errors = result.isErr() ? result.error : [];
			expect(errors).toMatchObject([
				{ code: "meta.wrongType", position: { line: 2, column: 15 } },
				{ code: "meta.wrongType", position: { line: 3, column: 16 } },
			]);
			expect(errors[0].message).toBe(
				'"className": expected a string, found a number.'
			);
		});

		it.each([
			["null", "null"],
			["an array of the wrong length", "[1, 2, 3, 4, 5]"],
			["an array of mixed values", '[1, "a"]'],
			["an object of several keys", '{"a": 1, "b": 2}'],
			["a type Rojo doesn't know", '{"Vector": [1, 2, 3]}'],
			["a type in the wrong case", '{"vector3": [1, 2, 3]}'],
			[
				"attributes of a type Rojo doesn't know",
				'{"a": {"b": 1}, "c": {"d": 2}}',
			],
			[
				"colors of a name that is no terrain material",
				'{"X": [1, 2, 3], "Y": [4, 5, 6]}',
			],
			[
				"material colors that aren't whole numbers",
				'{"Grass": [0.5, 2, 3], "Slate": [4, 5, 6]}',
			],
			[
				"material colors above 255",
				'{"Grass": [256, 2, 3], "Slate": [4, 5, 6]}',
			],
			[
				"attributes and material colors in one object",
				'{"a": {"String": "x"}, "Grass": [1, 2, 3]}',
			],
		])(
			"should fail at a property Rojo can't read as a value: %s",
			async (_, value) => {
				await fs.writeFile(
					abs("src/Combat/init.meta.json"),
					`{\n\t"properties": { "WorldPivotData": ${value} }\n}`
				);

				const result = await read();

				const errors = result.isErr() ? result.error : [];
				expect(errors).toMatchObject([
					{
						code: "meta.unreadableValue",
						resource: abs("src/Combat/init.meta.json"),
						position: { line: 2, column: 36 },
					},
				]);
				expect(errors[0].message).toContain(
					'"properties.WorldPivotData"'
				);
			}
		);

		it("should fail at an attribute Rojo can't read as a value", async () => {
			await fs.writeFile(
				abs("src/Combat/init.meta.json"),
				'{"attributes": { "Level": null }}'
			);

			const result = await read();

			expect(result.isErr() ? result.error : []).toMatchObject([
				{ code: "meta.unreadableValue" },
			]);
		});

		it("should accept the values Rojo reads", async () => {
			await fs.writeFile(
				abs("src/Combat/init.meta.json"),
				JSON.stringify({
					properties: {
						A: true,
						B: "x",
						C: 1,
						D: [1, 2],
						E: [1, 2, 3],
						F: [1, 2, 3, 4],
						G: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
						H: ["a", "b"],
						I: { Vector3: [1, 2, 3] },
						J: {
							Hey: { String: "Grandma" },
							Id: { Ref: "00000000000000000000000000000000" },
						},
						K: { Grass: [0, 255, 3], CrackedLava: [4, 5, 6] },
						L: { Hey: { String: "Grandma" } },
						M: { Grass: [1, 2, 3] },
						N: {},
					},
				})
			);

			expect((await read()).isOk()).toBe(true);
		});

		it("should fail when a ModuleScript's meta sets a RunContext, its own or its folder's", async () => {
			await fs.writeFile(abs("src/Save.luau"), "");
			await fs.writeFile(
				abs("src/Save.meta.json"),
				'{"properties": {"RunContext": "Server"}}'
			);
			await fs.writeFile(abs("src/Net/init.luau"), "");
			await fs.writeFile(
				abs("src/Net/init.meta.json"),
				'{"properties": {"RunContext": "Client"}}'
			);

			const result = await read();

			expect(
				result.isErr()
					? result.error.map(({ code, resource }) => [code, resource])
					: []
			).toEqual([
				["meta.runContextOnModule", abs("src/Net/init.meta.json")],
				["meta.runContextOnModule", abs("src/Save.meta.json")],
			]);
		});

		it("should fail when the meta of a folder with an init script sets a className, which only a Folder takes", async () => {
			await fs.writeFile(abs("src/Net/init.luau"), "");
			await fs.writeFile(
				abs("src/Net/init.meta.json"),
				'{"className": "Folder"}'
			);
			await fs.writeFile(abs("src/Plain/A.luau"), "");
			await fs.writeFile(
				abs("src/Plain/init.meta.json"),
				'{"className": "Actor"}'
			);

			const result = await read();

			expect(
				result.isErr()
					? result.error.map(({ code, resource }) => [code, resource])
					: []
			).toEqual([
				["meta.classNameOnScript", abs("src/Net/init.meta.json")],
			]);
		});

		it("should read an init.meta.json and an init.meta.jsonc of one folder as one meta, the .jsonc over the .json", async () => {
			await fs.writeFile(abs("src/Combat/A.luau"), "");
			await fs.writeFile(
				abs("src/Combat/init.meta.json"),
				'{"className": "Actor", "properties": {"Name": "x"}, "attributes": {"a": 1}}'
			);
			await fs.writeFile(
				abs("src/Combat/init.meta.jsonc"),
				'{"properties": {"Archivable": false}, "attributes": {"b": 2}}'
			);

			const result = await read();

			const metas = result.isOk() ? result.value : [];
			expect(metas).toHaveLength(1);
			expect(metas[0].file).toEqual(abs("src/Combat/init.meta.jsonc"));
			expect(metas[0].files).toEqual([
				abs("src/Combat/init.meta.jsonc"),
				abs("src/Combat/init.meta.json"),
			]);
			expect(metas[0].fields).toEqual({
				className: "Actor",
				properties: { Name: "x", Archivable: false },
				attributes: { b: 2 },
			});
		});

		it("should find a RunContext in the .meta.json of a script that has a .meta.jsonc too", async () => {
			await fs.writeFile(abs("src/Save.luau"), "");
			await fs.writeFile(
				abs("src/Save.meta.json"),
				'{"properties": {"RunContext": "Server"}}'
			);
			await fs.writeFile(abs("src/Save.meta.jsonc"), "{}");

			const result = await read();

			expect(
				result.isErr()
					? result.error.map(({ code, resource }) => [code, resource])
					: []
			).toEqual([["meta.runContextOnModule", abs("src/Save.meta.json")]]);
		});

		it("should accept a RunContext in the meta of a Script", async () => {
			await fs.writeFile(abs("src/Save.server.luau"), "");
			await fs.writeFile(
				abs("src/Save.meta.json"),
				'{"properties": {"RunContext": "Server"}}'
			);
			await fs.writeFile(abs("src/Net/init.client.luau"), "");
			await fs.writeFile(
				abs("src/Net/init.meta.json"),
				'{"properties": {"RunContext": "Client"}}'
			);

			const result = await read();

			expect(result.isOk()).toBe(true);
		});

		it("should report every invalid meta file at once", async () => {
			await fs.writeFile(abs("src/A/init.meta.json"), "{ broken");
			await fs.writeFile(abs("src/B/init.meta.json"), '{"id": true}');

			const result = await read();

			expect(
				new Set(
					result.isErr()
						? result.error.map(({ resource }) => resource)
						: []
				)
			).toEqual(
				new Set([
					abs("src/A/init.meta.json"),
					abs("src/B/init.meta.json"),
				])
			);
		});
	});
});
