import { DiagnosticSeverity } from "../../../../platform/diagnostics/diagnostic.js";
import { MemoryFileSystemService } from "../../../../platform/file-system/memory-file-system-service.js";
import { instantiationOf } from "../../../../platform/instantiation/__tests__/instantiation-of.js";
import { FileSystemService } from "../../../../platform/file-system/file-system-service.js";
import { abs, configOf, writeFiles } from "../../__tests__/fixtures.js";
import { ConfigChecks } from "../../../config/config-checks.js";
import { ConfigService } from "../../../config/config-service.js";
import { CoreConfigService } from "../../../config/core-config-service.js";
import { MockEnvironmentService } from "../../../../platform/environment/__tests__/mock-environment-service.js";
import { EnvironmentService } from "../../../../platform/environment/environment-service.js";
import { SyncDescriptor } from "../../../../platform/instantiation/sync-descriptor.js";
import { UnwrittenMounts } from "../unwritten-mounts.js";

describe("UnwrittenMounts", () => {
	let fs: MemoryFileSystemService;
	let cwd: string;

	const mounting = (target: string | { optional: string }) =>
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

	const warningsOf = (target: string | { optional: string }) =>
		instantiationOf(
			[FileSystemService, fs],
			[EnvironmentService, new MockEnvironmentService(cwd)],
			[
				ConfigService,
				new SyncDescriptor(CoreConfigService, [new ConfigChecks()]),
			]
		)
			.createInstance(UnwrittenMounts)
			.diagnostics(mounting(target));

	beforeEach(() => {
		fs = new MemoryFileSystemService();
		cwd = abs();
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
					"the tree mounts libs/a/default.project.json, which libs/a/default.rogen.jsonc writes and nobody has written yet, so Rojo can't read it. Run 'rogen write libs/a'.",
			},
		]);
	});

	it("should say nothing once the project file exists", async () => {
		await writeFiles(fs, "lib.rogen.json", "lib.project.json");

		expect(await warningsOf("lib.project.json")).toEqual([]);
	});

	it("should say that Rojo can't read a mount that doesn't exist and that no config writes", async () => {
		expect(await warningsOf("lib.project.json")).toMatchObject([
			{
				severity: DiagnosticSeverity.Warning,
				code: "tree.mountMissing",
				resource: abs("default.rogen.json"),
				message:
					"the tree mounts lib.project.json, which doesn't exist, so Rojo can't build or serve the project until it does. Install or compile what makes it, or remove the mount.",
			},
		]);
		expect(await warningsOf("Packages")).toMatchObject([
			{ code: "tree.mountMissing" },
		]);
	});

	it("should say nothing for an optional mount that doesn't exist", async () => {
		expect(await warningsOf({ optional: "Packages" })).toEqual([]);
	});

	it("should say nothing for an optional mount, which Rojo skips when it is not there", async () => {
		await writeFiles(fs, "lib.rogen.json");

		expect(await warningsOf({ optional: "lib.project.json" })).toEqual([]);
	});

	it("should say nothing for a .project.jsonc, which no config writes", async () => {
		await writeFiles(fs, "lib.rogen.json", "lib.project.jsonc");

		expect(await warningsOf("lib.project.jsonc")).toEqual([]);
	});

	it("should name the config of a mounted folder that has no project file yet, and the write of the folder", async () => {
		await writeFiles(fs, "sub/default.rogen.json", "sub/x/X.luau");

		expect(await warningsOf("sub")).toMatchObject([
			{
				code: "output.mountedProjectMissing",
				message:
					"the tree mounts the folder sub, whose project file sub/default.rogen.json writes and nobody has written yet, so Rojo reads the folder as plain files, default.rogen.json among them. Run 'rogen write sub'.",
				fixes: [{ run: { command: "rogen write sub", cwd: abs() } }],
			},
		]);
	});

	it("should not nest single quotes when the folder needs them", async () => {
		await writeFiles(fs, "my sub/default.rogen.json", "my sub/x/X.luau");

		expect(await warningsOf("my sub")).toMatchObject([
			{
				message: expect.stringContaining(`Run "rogen write 'my sub'".`),
				fixes: [{ run: { command: "rogen write 'my sub'" } }],
			},
		]);
	});

	it("should give the write from the folder it is asked in, and name what it mounts from there", async () => {
		await writeFiles(fs, "sub/default.rogen.json", "sub/x/X.luau");
		cwd = abs("sub/x");

		expect(await warningsOf("sub")).toMatchObject([
			{
				message:
					"the tree mounts the folder .., whose project file ../default.rogen.json writes and nobody has written yet, so Rojo reads the folder as plain files, default.rogen.json among them. Run 'rogen write ..'.",
				fixes: [
					{ run: { command: "rogen write ..", cwd: abs("sub/x") } },
				],
			},
		]);
	});

	it("should say nothing for a mounted folder once its project file exists, or when it holds no config", async () => {
		await writeFiles(
			fs,
			"sub/default.rogen.json",
			"sub/default.project.json"
		);
		await writeFiles(fs, "plain/X.luau");

		expect(await warningsOf("sub")).toEqual([]);
		expect(await warningsOf("plain")).toEqual([]);
	});

	it("should say nothing for a mount of the folder of the config itself", async () => {
		await writeFiles(fs, "default.rogen.json");

		expect(await warningsOf(".")).toEqual([]);
	});

	it("should say nothing for a mount that is no project file", async () => {
		await writeFiles(fs, "lib.rogen.json", "lib/X.luau");

		expect(await warningsOf("lib")).toEqual([]);
	});
});
