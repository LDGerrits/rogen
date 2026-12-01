import { jest } from "@jest/globals";
import path from "path";
import { MemoryFileSystemService } from "../../../platform/file-system/memory-file-system-service.js";
import {
	FileSystemService,
	FileType,
} from "../../../platform/file-system/file-system-service.js";
import { instantiationOf } from "../../../platform/instantiation/__tests__/instantiation-of.js";
import { UndoLog } from "../undo-log.js";

describe("UndoLog", () => {
	const root = path.resolve("/repo");
	let fileSystem: MemoryFileSystemService;
	let log: UndoLog;
	const at = (file: string) => path.join(root, file);

	beforeEach(async () => {
		fileSystem = new MemoryFileSystemService();
		await fileSystem.createDirectory(root);
		log = instantiationOf([FileSystemService, fileSystem]).createInstance(
			UndoLog,
			root
		);
	});

	it("should name the new name of a rename it can't put back", async () => {
		await fileSystem.writeFile(at("A.luau"), "");
		await log.rename(at("A.luau"), at("B.luau"));
		await fileSystem.delete(at("B.luau"));

		expect(await log.undo()).toEqual(["B.luau"]);
	});

	it("should take everything in a folder that wasn't there before as added", async () => {
		const made = at("starter");

		await log.recordAdded(made, () =>
			fileSystem.writeFile(path.join(made, "package.json"), "{}")
		);
		const left = await log.undo();

		expect(left).toEqual([]);
		expect(await fileSystem.exists(path.join(made, "package.json"))).toBe(
			false
		);
	});

	it("should keep a file whole when writing it fails half-way", async () => {
		await fileSystem.writeFile(at("AGENTS.md"), "# Rules\n");
		const write = fileSystem.writeFile.bind(fileSystem);
		jest.spyOn(fileSystem, "writeFile").mockImplementation(
			async (file, content) => {
				await write(file, "");
				throw new Error("disk full");
			}
		);

		await expect(log.writeFile(at("AGENTS.md"), "more")).rejects.toThrow(
			"disk full"
		);

		expect(await fileSystem.readFile(at("AGENTS.md"))).toBe("# Rules\n");
		expect(await fileSystem.readDirectory(root)).toEqual([
			["AGENTS.md", FileType.File],
		]);
	});

	it("should write a new file through a staged copy, and leave none behind", async () => {
		await log.writeFile(at("default.rogen.json"), "{}");

		expect(await fileSystem.readDirectory(root)).toEqual([
			["default.rogen.json", FileType.File],
		]);
		expect(await log.undo()).toEqual([]);
		expect(await fileSystem.exists(at("default.rogen.json"))).toBe(false);
	});

	it("should write through a link instead of replacing it", async () => {
		await fileSystem.writeFile(at("CLAUDE.md"), "# Rules\n");
		await fileSystem.createSymbolicLink(at("CLAUDE.md"), at("AGENTS.md"));

		await log.writeFile(at("AGENTS.md"), "# More\n");

		expect(await fileSystem.readFile(at("CLAUDE.md"))).toBe("# More\n");
		expect(
			(await fileSystem.readDirectory(root)).find(
				([name]) => name === "AGENTS.md"
			)![1] & FileType.SymbolicLink
		).not.toBe(0);
	});

	it("should put a changed file back byte for byte, whatever its encoding", async () => {
		const bytes = Uint8Array.from([0x43, 0x61, 0x66, 0xe9, 0x0a]);
		await fileSystem.writeFileBytes(at("AGENTS.md"), bytes);

		await log.writeFile(at("AGENTS.md"), "changed");
		const left = await log.undo();

		expect(left).toEqual([]);
		expect(await fileSystem.readFileBytes(at("AGENTS.md"))).toEqual(bytes);
	});
});
