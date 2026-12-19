import { jest } from "@jest/globals";
import path from "path";
import { MemoryFileSystemService } from "../../../platform/file-system/memory-file-system-service.js";
import { MockLifecycleService } from "../../../platform/lifecycle/__tests__/mock-lifecycle-service.js";
import { MockPromptService } from "../../../platform/prompt/__tests__/mock-prompt-service.js";
import { InitChoices, InitWritten } from "../init-service.js";
import {
	SEAM_DIRECTORY,
	errorLines,
	initSeamOf,
	loadProject,
	scrubbed,
	writtenLines,
} from "./init-seam.js";

const CASES = path.resolve(import.meta.dirname, "../../../../e2e/cases");

const tree = async (files: MemoryFileSystemService): Promise<string[]> => {
	const listed: string[] = [];
	const walk = async (folder: string): Promise<void> => {
		for (const [name, type] of await files.readDirectory(folder)) {
			const at = path.join(folder, name);
			listed.push(path.relative(SEAM_DIRECTORY, at));
			if (type === 2) await walk(at);
		}
	};
	await walk(SEAM_DIRECTORY);
	return listed.sort();
};

describe("CoreInitService write", () => {
	let files: MemoryFileSystemService;
	let lifecycle: MockLifecycleService;

	const planAndWrite = async (
		project: string,
		choices: InitChoices = {},
		profile: "rojo" | "none" = "rojo"
	) => {
		await loadProject(
			files,
			path.join(CASES, project, "project"),
			SEAM_DIRECTORY
		);
		const seam = initSeamOf(
			new MockPromptService([], false),
			files,
			profile,
			SEAM_DIRECTORY,
			lifecycle
		);
		const planned = (await seam.service.plan({ choices })).unwrap()!;
		const written: InitWritten[] = [];
		const before = await tree(files);
		const result = await seam.service.write(planned, (item) =>
			written.push(item)
		);
		return { result, written, before, after: await tree(files) };
	};

	beforeEach(() => {
		files = new MemoryFileSystemService();
		lifecycle = new MockLifecycleService();
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	it("should write every planned file and report each one", async () => {
		const { result, written, before, after } =
			await planAndWrite("init/sample-luau");

		expect(result.isOk()).toBe(true);
		expect(before).toEqual(["keep"]);
		expect(after).toContain("default.rogen.json");
		expect(writtenLines(written)).toMatchSnapshot();
	});

	it("should put the folder back when a file can't be written", async () => {
		const writeFile = files.writeFile.bind(files);
		jest.spyOn(files, "writeFile").mockImplementation(async (at, text) => {
			if (at.includes("default.rogen.json")) throw new Error("disk full");
			return writeFile(at, text);
		});

		const { result, written, before, after } = await planAndWrite(
			"init/sample-luau",
			{ skipGit: true }
		);

		expect(after).toEqual(before);
		expect(written).toEqual([]);
		expect(
			scrubbed(
				errorLines(result.isErr() ? result.error : new Error("")).join(
					"\n"
				)
			)
		).toMatchSnapshot();
	});

	it("should put the folder back when a rename fails during a migration", async () => {
		const rename = files.rename.bind(files);
		let renames = 0;
		jest.spyOn(files, "rename").mockImplementation(
			async (from, to, ...rest) => {
				if (++renames === 2) throw new Error("locked");
				return rename(from, to, ...rest);
			}
		);

		const { result, before, after } = await planAndWrite(
			"init/migrate-v1-project"
		);

		expect(after).toEqual(before);
		expect(
			scrubbed(
				errorLines(result.isErr() ? result.error : new Error(""))
					.join("\n")
					.replaceAll("\\", "/")
			)
		).toMatchSnapshot();
	});

	it("should stop and put the folder back when shut down in the middle", async () => {
		const writeFile = files.writeFile.bind(files);
		jest.spyOn(files, "writeFile").mockImplementation(async (at, text) => {
			await writeFile(at, text);
			if (at.includes(".gitignore.")) lifecycle.shutdown("SIGINT");
		});

		const { result, before, after } =
			await planAndWrite("init/sample-luau");

		expect(after).toEqual(before);
		expect(
			scrubbed(
				errorLines(result.isErr() ? result.error : new Error("")).join(
					"\n"
				)
			)
		).toMatchSnapshot();
	});

	it("should write nothing in a dry run, and still list what it would write", async () => {
		await loadProject(
			files,
			path.join(CASES, "init/sample-luau/project"),
			SEAM_DIRECTORY
		);
		const seam = initSeamOf(
			new MockPromptService([], false),
			files,
			"rojo",
			SEAM_DIRECTORY,
			lifecycle
		);
		const planned = (await seam.service.plan({ choices: {} })).unwrap()!;
		const written: InitWritten[] = [];

		const result = await seam.service.write(
			planned,
			(item) => written.push(item),
			true
		);

		expect(result.isOk()).toBe(true);
		expect(await tree(files)).toEqual(["keep"]);
		expect(writtenLines(written)).toMatchSnapshot();
	});
});
