import { MemoryFileSystemService } from "../../../platform/file-system/memory-file-system-service.js";
import { processedFolderOf } from "./init-of.js";

describe("ProcessedFolder", () => {
	let fs: MemoryFileSystemService;

	const find = (
		mounted: string[],
		sourcePaths = ["src"],
		taken: string[] = []
	) => processedFolderOf(fs, "/repo").find(sourcePaths, mounted, taken);

	beforeEach(async () => {
		fs = new MemoryFileSystemService();
		await fs.writeFile("/repo/src/server/Main.server.luau", "");
		await fs.writeFile("/repo/src/shared/Util.luau", "");
	});

	it("should find the folder whose mounts repeat the source path, before it is written", async () => {
		expect(await find(["build/server", "build/shared"])).toBe("build");
	});

	it("should find a folder mounted whole that holds what the source path holds", async () => {
		await fs.writeFile("/repo/dist/server/Main.server.luau", "");

		expect(await find(["dist"])).toBe("dist");
	});

	it("should not take a folder mounted whole that it cannot compare", async () => {
		expect(await find(["dist"])).toBeUndefined();
	});

	it("should not take a folder when one of its mounts has no counterpart", async () => {
		expect(await find(["build/server", "build/assets"])).toBeUndefined();
	});

	it("should find a folder written already whose mount holds what the source path holds", async () => {
		await fs.writeFile("/repo/build/server/Main.server.luau", "");

		expect(await find(["build/server"])).toBe("build");
	});

	it("should not take a folder whose mount holds files the source path doesn't", async () => {
		await fs.writeFile("/repo/assets/server/Health.server.luau", "");

		expect(await find(["assets/server"])).toBeUndefined();
	});

	it("should not take a source path or a folder another tool writes", async () => {
		expect(await find(["src/server", "out/server"], ["src"], ["out"])).toBe(
			undefined
		);
	});

	it("should repeat several source paths under their common folder", async () => {
		await fs.writeFile("/repo/src/common/A.luau", "");
		await fs.writeFile("/repo/src/game/B.luau", "");

		expect(
			await find(["dist/common", "dist/game"], ["src/common", "src/game"])
		).toBe("dist");
	});

	it("should take none when two folders repeat the source path", async () => {
		expect(await find(["build/server", "dist/shared"])).toBeUndefined();
	});

	it("should take none when there is no source path to repeat", async () => {
		expect(await find(["build/server"], [])).toBeUndefined();
	});
});
