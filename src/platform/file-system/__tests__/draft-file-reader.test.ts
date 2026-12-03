import { jest } from "@jest/globals";
import { FileSystemService } from "../file-system-service.js";
import { instantiationOf } from "../../instantiation/__tests__/instantiation-of.js";
import path from "path";
import { DraftFileReader } from "../draft-file-reader.js";
import { FileType } from "../file-system-service.js";
import { MemoryFileSystemService } from "../memory-file-system-service.js";

describe("DraftFileReader", () => {
	const root = path.resolve("/project");
	const at = (...parts: string[]) => path.join(root, ...parts);
	let base: MemoryFileSystemService;

	beforeEach(async () => {
		base = new MemoryFileSystemService();
		await base.writeFile(at("src", "Old.luau"), "old");
		await base.writeFile(at("src", "Kept.luau"), "kept");
	});

	const draftOf = (
		draft: Partial<ConstructorParameters<typeof DraftFileReader>[0]>
	) =>
		instantiationOf([FileSystemService, base]).createInstance(
			DraftFileReader,
			{
				files: new Map(),
				directories: [],
				moves: [],
				...draft,
			}
		);

	it("should list a folder of the disk once, and give each caller its own list", async () => {
		const reader = draftOf({
			files: new Map([[at("src", "New.luau"), "new"]]),
		});
		const listing = jest.spyOn(base, "readDirectory");

		const first = await reader.readDirectory(at("src"));
		first.pop();
		const second = await reader.readDirectory(at("src"));

		expect(second.map(([name]) => name)).toEqual([
			"Kept.luau",
			"New.luau",
			"Old.luau",
		]);
		expect(listing).toHaveBeenCalledTimes(1);
	});

	it("should read a drafted file over the disk, and the folders above it", async () => {
		const reader = draftOf({
			files: new Map([
				[at("place", "Workspace", "init.meta.json"), "{}"],
			]),
		});

		expect(
			await reader.readFile(at("place", "Workspace", "init.meta.json"))
		).toBe("{}");
		expect(await reader.isDirectory(at("place"))).toBe(true);
		expect(await reader.readDirectory(root)).toEqual([
			["place", FileType.Directory],
			["src", FileType.Directory],
		]);
		expect(await base.exists(at("place"))).toBe(false);
	});

	it("should list a drafted folder that the disk doesn't have as empty", async () => {
		const reader = draftOf({ directories: [at("lib")] });

		expect(await reader.readDirectory(at("lib"))).toEqual([]);
		await expect(reader.readDirectory(at("missing"))).rejects.toThrow(
			"ENOENT"
		);
	});

	it("should read a moved file at its new path only", async () => {
		const reader = draftOf({
			moves: [{ from: at("src", "Old.luau"), to: at("src", "New.luau") }],
		});

		expect(await reader.readFile(at("src", "New.luau"))).toBe("old");
		expect(await reader.exists(at("src", "Old.luau"))).toBe(false);
		expect(await reader.readDirectory(at("src"))).toEqual([
			["Kept.luau", FileType.File],
			["New.luau", FileType.File],
		]);
	});

	it("should make its moves in order, so a file renamed inside a folder moves with the folder renamed after it", async () => {
		const reader = draftOf({
			moves: [
				{ from: at("src", "Old.luau"), to: at("src", "New.luau") },
				{ from: at("src"), to: at("lib") },
			],
		});

		expect(await reader.readFile(at("lib", "New.luau"))).toBe("old");
		expect(await reader.readDirectory(at("lib"))).toEqual([
			["Kept.luau", FileType.File],
			["New.luau", FileType.File],
		]);
		expect(await reader.exists(at("src"))).toBe(false);
	});

	it("should follow a file through moves that bring it back to a path and take it away again", async () => {
		const reader = draftOf({
			moves: [
				{ from: at("src", "Old.luau"), to: at("src", "Tmp.luau") },
				{ from: at("src", "Tmp.luau"), to: at("src", "Old.luau") },
				{ from: at("src", "Old.luau"), to: at("src", "New.luau") },
			],
		});

		expect(await reader.readFile(at("src", "New.luau"))).toBe("old");
		expect(await reader.exists(at("src", "Old.luau"))).toBe(false);
		expect(await reader.exists(at("src", "Tmp.luau"))).toBe(false);
		expect(await reader.readDirectory(at("src"))).toEqual([
			["Kept.luau", FileType.File],
			["New.luau", FileType.File],
		]);
	});

	it("should read a file renamed after its folder moved at the new path only", async () => {
		const reader = draftOf({
			moves: [
				{ from: at("src"), to: at("lib") },
				{ from: at("lib", "Old.luau"), to: at("lib", "New.luau") },
			],
		});

		expect(await reader.readFile(at("lib", "New.luau"))).toBe("old");
		expect(await reader.exists(at("lib", "Old.luau"))).toBe(false);
		expect(await reader.exists(at("src", "Old.luau"))).toBe(false);
	});

	it("should read a file renamed and then carried off with its folder at the folder's new path", async () => {
		const reader = draftOf({
			moves: [
				{ from: at("src", "Old.luau"), to: at("src", "Mid.luau") },
				{ from: at("src"), to: at("lib") },
			],
		});

		expect(await reader.readFile(at("lib", "Mid.luau"))).toBe("old");
		expect(await reader.exists(at("src", "Old.luau"))).toBe(false);
	});

	it("should land a file where the first move of it or of its folder takes it", async () => {
		const reader = draftOf({
			moves: [
				{ from: at("src", "Old.luau"), to: at("src", "Mid.luau") },
				{ from: at("src"), to: at("lib") },
				{ from: at("src", "Mid.luau"), to: at("src", "Z.luau") },
			],
		});

		expect(await reader.readFile(at("lib", "Mid.luau"))).toBe("old");
		expect(await reader.exists(at("src", "Z.luau"))).toBe(false);
	});

	it("should leave out what it removes", async () => {
		const reader = draftOf({ removed: [at("src", "Old.luau")] });

		expect(await reader.exists(at("src", "Old.luau"))).toBe(false);
		expect(await reader.readDirectory(at("src"))).toEqual([
			["Kept.luau", FileType.File],
		]);
	});

	it("should read the bytes of a drafted file, of a file on disk and of a moved file", async () => {
		const reader = draftOf({
			files: new Map([[at("place", "a.txt"), "drafted"]]),
			moves: [{ from: at("src", "Old.luau"), to: at("src", "New.luau") }],
		});
		const text = async (file: string) =>
			new TextDecoder().decode(await reader.readFileBytes(file));

		expect(await text(at("place", "a.txt"))).toBe("drafted");
		expect(await text(at("src", "Kept.luau"))).toBe("kept");
		expect(await text(at("src", "New.luau"))).toBe("old");
		await expect(
			reader.readFileBytes(at("src", "Old.luau"))
		).rejects.toThrow("ENOENT");
	});

	it("should date what it drafts now, and what it doesn't as the disk does", async () => {
		const before = Date.now();
		const reader = draftOf({
			files: new Map([[at("place", "a.txt"), "drafted"]]),
			moves: [{ from: at("src", "Old.luau"), to: at("src", "New.luau") }],
		});

		expect(
			await reader.lastModified(at("place", "a.txt"))
		).toBeGreaterThanOrEqual(before);
		expect(await reader.lastModified(at("place"))).toBeGreaterThanOrEqual(
			before
		);
		expect(await reader.lastModified(at("src", "New.luau"))).toBe(
			await base.lastModified(at("src", "Old.luau"))
		);
		await expect(
			reader.lastModified(at("src", "Old.luau"))
		).rejects.toThrow("ENOENT");
	});

	it("should not read a file it moved away", async () => {
		const reader = draftOf({
			moves: [{ from: at("src", "Old.luau"), to: at("src", "New.luau") }],
		});

		await expect(reader.readFile(at("src", "Old.luau"))).rejects.toThrow(
			"ENOENT"
		);
	});

	it("should follow a link of the disk and fail on a path it doesn't have", async () => {
		await base.createSymbolicLink(at("src", "Old.luau"), at("Link"));
		const reader = draftOf({});

		expect(await reader.realPath(at("Link"))).toBe(
			await base.realPath(at("src", "Old.luau"))
		);
		await expect(reader.realPath(at("Nope"))).rejects.toMatchObject({
			code: "ENOENT",
		});
		await expect(
			draftOf({ removed: [at("Link")] }).realPath(at("Link"))
		).rejects.toMatchObject({ code: "ENOENT" });
	});

	it("should give a file of the draft as it is", async () => {
		const reader = draftOf({
			files: new Map([[at("New.luau"), "return 1"]]),
		});

		expect(await reader.realPath(at("New.luau"))).toBe(at("New.luau"));
	});

	it("should refuse every write", async () => {
		const reader = draftOf({});
		const file = at("src", "Kept.luau");

		for (const write of [
			() => reader.createDirectory(),
			() => reader.writeFileBytes(),
			() => reader.copyFile(),
			() => reader.copyPermissions(),
			() => reader.writeFile(),
			() => reader.createFile(),
			() => reader.delete(),
			() => reader.rename(),
		])
			await expect(write()).rejects.toThrow(
				"A draft of files is read-only."
			);
		expect(await base.readFile(file)).toBe("kept");
	});

	it("should list a drafted folder inside one it removes", async () => {
		const reader = draftOf({
			removed: [at("src")],
			directories: [at("src", "lib")],
		});

		expect(await reader.readDirectory(at("src"))).toEqual([
			["lib", FileType.Directory],
		]);
	});

	it("should leave out a moved file that a later change removes or that is not on disk", async () => {
		const reader = draftOf({
			moves: [
				{ from: at("src", "Old.luau"), to: at("lib", "Old.luau") },
				{ from: at("src", "Ghost.luau"), to: at("lib", "Ghost.luau") },
			],
			removed: [at("lib", "Old.luau")],
			directories: [at("lib")],
		});

		expect(await reader.readDirectory(at("lib"))).toEqual([]);
	});

	it("should pass on a failure to list the disk other than a missing folder", async () => {
		const reader = draftOf({});

		await expect(
			reader.readDirectory(at("src", "Kept.luau"))
		).rejects.toThrow("ENOTDIR");
	});

	it("should plan many moves in time linear in the moves, not quadratic", async () => {
		const count = 1000;
		const moves = Array.from({ length: count }, (_, index) => ({
			from: at("src", `F${index % 10}`, `M${index}Server.luau`),
			to: at("src", `F${index % 10}`, `M${index}.server.luau`),
		}));
		const relative = jest.spyOn(path, "relative");

		const reader = draftOf({ moves });
		for (let folder = 0; folder < 10; folder++)
			await reader.readDirectory(at("src", `F${folder}`));
		await reader.exists(at("src", "F1", "M1.server.luau"));

		expect(relative.mock.calls.length).toBeLessThan(count * 40);
		relative.mockRestore();
	});
});
