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

		it("should not list the project file of a nested config, which Rogen writes", async () => {
			const fileSystem = new MemoryFileSystemService();
			for (const file of [
				"pkg/default.project.json",
				"pkg/default.rogen.json",
				"pkg/dev.project.json",
				"pkg/dev.rogen.jsonc",
				"pkg/hand.project.json",
			])
				await fileSystem.writeFile(path.join(directory, file), "{}");

			const found = await instantiationOf([FileSystemService, fileSystem])
				.createInstance(ProjectFiles, directory)
				.handWritten([], []);

			expect(found).toEqual(["pkg/hand.project.json"]);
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

	describe("projectFilesHint", () => {
		const hint = async (
			handWritten?: readonly string[],
			gitignore = "node_modules\n"
		) => {
			const fileSystem = new MemoryFileSystemService();
			await fileSystem.writeFile(
				path.join(directory, ".gitignore"),
				gitignore
			);
			return instantiationOf([FileSystemService, fileSystem])
				.createInstance(ProjectFiles, directory)
				.projectFilesHint(handWritten);
		};

		it("should say nothing where .gitignore already ignores them", async () => {
			expect(await hint([], "*.project.json\n")).toBeUndefined();
		});

		it("should say to ignore the project files Rogen writes", async () => {
			expect(await hint()).toBe(
				"Add *.project.json to .gitignore: Rogen writes those files, and they change with the tree. A clone runs 'rogen write' to make them."
			);
		});

		it("should name the lines that keep the hand-written project files, escaped", async () => {
			expect(
				await hint(["test.project.json", "Lib[2]/a.project.json"])
			).toBe(
				"Add *.project.json to .gitignore, then !/test.project.json and !/Lib\\[2\\]/a.project.json for the project files you wrote by hand. Rogen writes the others, and they change with the tree. A clone runs 'rogen write' to make them."
			);
		});
	});
});
