import { jest } from "@jest/globals";
import path from "path";

jest.unstable_mockModule("../../../base/platform.js", () => ({
	isWindows: false,
	ignoresPathCase: true,
}));

const { FileSystemService, FileType } =
	await import("../file-system-service.js");
const { instantiationOf } =
	await import("../../instantiation/__tests__/instantiation-of.js");
const { DraftFileReader } = await import("../draft-file-reader.js");
const { MemoryFileSystemService } =
	await import("../memory-file-system-service.js");

describe("DraftFileReader where the file system ignores case", () => {
	it("should list a folder renamed only in case by its new name alone", async () => {
		const root = path.resolve("/project");
		const base = new MemoryFileSystemService();
		await base.writeFile(path.join(root, "src", "server", "A.luau"), "a");
		const reader = instantiationOf([
			FileSystemService,
			base,
		]).createInstance(DraftFileReader, {
			files: new Map(),
			directories: [],
			moves: [
				{
					from: path.join(root, "src", "server"),
					to: path.join(root, "src", "Server"),
				},
			],
		});

		expect(await reader.readDirectory(path.join(root, "src"))).toEqual([
			["Server", FileType.Directory],
		]);
		expect(
			await reader.readFile(path.join(root, "src", "Server", "A.luau"))
		).toBe("a");
	});

	it("should take a file away from a move of the folder above it in another case", async () => {
		const root = path.resolve("/project");
		const base = new MemoryFileSystemService();
		await base.writeFile(path.join(root, "src", "Old.luau"), "old");
		const reader = instantiationOf([
			FileSystemService,
			base,
		]).createInstance(DraftFileReader, {
			files: new Map(),
			directories: [],
			moves: [
				{
					from: path.join(root, "SRC"),
					to: path.join(root, "lib"),
				},
			],
		});

		expect(await reader.exists(path.join(root, "src", "Old.luau"))).toBe(
			false
		);
	});
});
