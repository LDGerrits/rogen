import { jest } from "@jest/globals";
import path from "path";

jest.unstable_mockModule("../../../base/platform.js", () => ({
	isWindows: false,
	ignoresPathCase: true,
}));

const { FileSystemService } = await import("../file-system-service.js");
const { instantiationOf } =
	await import("../../instantiation/__tests__/instantiation-of.js");
const { DraftFileReader } = await import("../draft-file-reader.js");
const { MemoryFileSystemService } =
	await import("../memory-file-system-service.js");

describe("DraftFileReader where the file system ignores case", () => {
	it("should take a file away from a move that spells its path in another case", async () => {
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
					from: path.join(root, "SRC", "OLD.luau"),
					to: path.join(root, "src", "New.luau"),
				},
			],
		});

		expect(await reader.exists(path.join(root, "src", "Old.luau"))).toBe(
			false
		);
	});
});
