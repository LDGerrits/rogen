import path from "path";
import { FileSystemService } from "../../../platform/file-system/file-system-service.js";
import { MemoryFileSystemService } from "../../../platform/file-system/memory-file-system-service.js";
import { instantiationOf } from "../../../platform/instantiation/__tests__/instantiation-of.js";
import { ProjectReader } from "../project-reader.js";

const directory = path.resolve("/mock/game");

describe("ProjectReader", () => {
	let fileSystem: MemoryFileSystemService;
	let reader: ProjectReader;

	const write = (file: string, text: string) =>
		fileSystem.writeFile(path.join(directory, file), text);

	beforeEach(() => {
		fileSystem = new MemoryFileSystemService();
		reader = instantiationOf([
			FileSystemService,
			fileSystem,
		]).createInstance(ProjectReader, directory);
	});

	describe("commentsIn", () => {
		it("should count the comments of a project file", async () => {
			await write(
				"default.project.json",
				'{\n  // one\n  "name": "n", /* two */\n  "tree": {}\n}'
			);

			expect(await reader.commentsIn("default.project.json")).toBe(2);
		});

		it.each([
			["a file that isn't there", undefined],
			["a file that isn't JSON", "{ not json"],
		])("should count none in %s", async (_, text) => {
			if (text !== undefined) await write("default.project.json", text);

			expect(await reader.commentsIn("default.project.json")).toBe(0);
		});
	});

	describe("mountedBy", () => {
		it("should list what each project file mounts, below the folder of the file", async () => {
			await write(
				"vendor/lib/lib.project.json",
				JSON.stringify({ name: "Lib", tree: { $path: "src" } })
			);

			expect(
				await reader.mountedBy(["vendor/lib/lib.project.json"])
			).toEqual(["vendor/lib/src"]);
		});

		it("should leave out a target that isn't a project file, one that isn't there and one that isn't valid", async () => {
			await write("bad.project.json", "{ not json");

			expect(
				await reader.mountedBy([
					"src/server",
					"missing.project.json",
					"bad.project.json",
				])
			).toEqual([]);
		});

		it("should follow a project file that mounts another, and stop at one it has read", async () => {
			await write(
				"a.project.json",
				JSON.stringify({ name: "A", tree: { $path: "b.project.json" } })
			);
			await write(
				"b.project.json",
				JSON.stringify({ name: "B", tree: { $path: "a.project.json" } })
			);

			expect(await reader.mountedBy(["a.project.json"])).toEqual([
				"b.project.json",
				"a.project.json",
			]);
		});
	});
});
