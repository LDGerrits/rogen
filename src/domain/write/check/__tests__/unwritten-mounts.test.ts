import { DiagnosticSeverity } from "../../../../platform/diagnostics/diagnostic.js";
import { MemoryFileSystemService } from "../../../../platform/file-system/memory-file-system-service.js";
import { instantiationOf } from "../../../../platform/instantiation/__tests__/instantiation-of.js";
import { FileSystemService } from "../../../../platform/file-system/file-system-service.js";
import { abs, configOf, writeFiles } from "../../__tests__/fixtures.js";
import { UnwrittenMounts } from "../unwritten-mounts.js";

describe("UnwrittenMounts", () => {
	let fs: MemoryFileSystemService;

	const mounting = (target: string) =>
		configOf({
			routes: {},
			sourcePaths: [],
			project: {
				tree: {
					$className: "DataModel",
					ReplicatedStorage: { Lib: { $path: target } },
				},
			},
		});

	const warningsOf = (target: string) =>
		instantiationOf([FileSystemService, fs])
			.createInstance(UnwrittenMounts)
			.diagnostics(mounting(target));

	beforeEach(() => {
		fs = new MemoryFileSystemService();
	});

	it("should name the config that writes a mounted project file nobody wrote, and the write that fixes it", async () => {
		await writeFiles(fs, "lib.rogen.json");

		expect(await warningsOf("lib.project.json")).toMatchObject([
			{
				severity: DiagnosticSeverity.Warning,
				code: "output.mountedProjectMissing",
				resource: abs("default.rogen.json"),
				message:
					"the tree mounts lib.project.json, which lib.rogen.json writes and nobody has written yet, so Rojo can't read it. Run 'rogen write lib'.",
				fixes: [{ run: { command: "rogen write lib", cwd: abs() } }],
			},
		]);
	});

	it("should name a config in another folder by its path", async () => {
		await writeFiles(fs, "libs/a/default.rogen.jsonc");

		expect(await warningsOf("libs/a/default.project.json")).toMatchObject([
			{
				message:
					"the tree mounts libs/a/default.project.json, which libs/a/default.rogen.jsonc writes and nobody has written yet, so Rojo can't read it. Run 'rogen write libs/a/default.rogen.jsonc'.",
			},
		]);
	});

	it("should say nothing once the project file exists", async () => {
		await writeFiles(fs, "lib.rogen.json", "lib.project.json");

		expect(await warningsOf("lib.project.json")).toEqual([]);
	});

	it("should say nothing for a project file no config writes, which is a hand-written one that is gone", async () => {
		expect(await warningsOf("lib.project.json")).toEqual([]);
	});

	it("should say nothing for a mount that is no project file", async () => {
		await writeFiles(fs, "lib.rogen.json");

		expect(await warningsOf("lib")).toEqual([]);
	});
});
