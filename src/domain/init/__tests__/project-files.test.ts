import path from "path";
import { MemoryFileSystemService } from "../../../platform/file-system/memory-file-system-service.js";
import { instantiationOf } from "../../../platform/instantiation/__tests__/instantiation-of.js";
import { FileSystemService } from "../../../platform/file-system/file-system-service.js";
import { ProjectFiles } from "../project-files.js";

const directory = path.resolve("/mock/game");

describe("ProjectFiles", () => {
	describe("handWritten", () => {
		it("should list the project files in the folder and below, but not the ones a config writes or those in vendored folders", async () => {
			const fileSystem = new MemoryFileSystemService();
			for (const file of [
				"default.project.json",
				"lobby.project.json",
				"src/Lib/default.project.json",
				"src/Lib/src/init.luau",
				"node_modules/x/a.project.json",
				".git/a.project.json",
				"Packages/b.project.json",
			])
				await fileSystem.writeFile(path.join(directory, file), "{}");

			const found = await instantiationOf([FileSystemService, fileSystem])
				.createInstance(ProjectFiles, directory)
				.handWritten(["default.project.json"], ["Packages"]);

			expect(found).toEqual([
				"lobby.project.json",
				"src/Lib/default.project.json",
			]);
		});

		it("should list nothing in a folder that is not there yet", async () => {
			const found = await instantiationOf([
				FileSystemService,
				new MemoryFileSystemService(),
			])
				.createInstance(ProjectFiles, directory)
				.handWritten([], []);

			expect(found).toEqual([]);
		});
	});
});
