import { jest } from "@jest/globals";

jest.unstable_mockModule("../../../base/platform.js", () => ({
	isWindows: false,
	ignoresPathCase: true,
}));

const { CaseBlindFileSystem } =
	await import("../../config/__tests__/case-blind-file-system.js");
const { instantiationOf } =
	await import("../../../platform/instantiation/__tests__/instantiation-of.js");
const { FileSystemService } =
	await import("../../../platform/file-system/file-system-service.js");
const { ConfigSpelling } = await import("../check/config-spelling.js");
const { abs, configOf, locateIn, writeFiles, writeServiceOf } =
	await import("./fixtures.js");

describe("a config that spells a folder in another case than the disk", () => {
	let fs: InstanceType<typeof CaseBlindFileSystem>;

	const diagnosticsOf = (spec: Parameters<typeof configOf>[0]) =>
		instantiationOf([FileSystemService, fs])
			.createInstance(ConfigSpelling)
			.diagnostics(configOf(spec));

	beforeEach(async () => {
		fs = new CaseBlindFileSystem();
		await writeFiles(fs, "src/Shop/A.luau", "src/packages/Lib.luau");
	});

	it("should warn that a source path is spelled in another case on disk, which fails where case matters", async () => {
		expect(
			await diagnosticsOf({ sourcePaths: [abs("SRC")] })
		).toMatchObject([
			{
				code: "scan.portableName",
				resource: abs("SRC"),
				message:
					'the source path "SRC" is spelled "src" on disk. That works where the file system ignores case, and fails on one that doesn\'t, such as Linux. Spell it "src".',
			},
		]);
	});

	it("should warn about a mount of a folder in another case, once for each spelling", async () => {
		const project = {
			name: "game",
			tree: {
				$className: "DataModel",
				ReplicatedStorage: {
					A: { $path: "src/Packages" },
					B: { $path: "src/Packages" },
				},
			},
		};

		expect(await diagnosticsOf({ project })).toMatchObject([
			{
				code: "scan.portableName",
				resource: abs("default.rogen.json"),
				message: expect.stringContaining(
					'the mount "src/Packages" is spelled "src/packages" on disk'
				),
			},
		]);
	});

	it("should say nothing for paths spelled as on disk, or for the folder of the config itself", async () => {
		const project = {
			name: "game",
			tree: {
				$className: "DataModel",
				ReplicatedStorage: {
					A: { $path: "src/packages" },
					B: { $path: "." },
				},
			},
		};

		expect(await diagnosticsOf({ project })).toEqual([]);
	});

	it("should answer a path in the case of its folder on disk for a source path that the config spells otherwise", async () => {
		const located = (
			await locateIn(
				writeServiceOf(fs),
				configOf({ sourcePaths: [abs("SRC")] }),
				{ args: [abs("src/Shop/A.luau")], cwd: abs() }
			)
		).unwrap();

		expect(located.files).toMatchObject([
			{
				status: "placed",
				source: abs("SRC/Shop/A.luau").replace(/\\/g, "/"),
				instancePath: ["ReplicatedStorage", "Shop", "A"],
			},
		]);
	});
});
