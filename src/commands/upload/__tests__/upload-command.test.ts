import path from "path";
import "../upload-command.js";
import { commandHarness } from "../../__tests__/command-harness.js";
import { ResultError } from "../../../base/result.js";
import {
	MockConfigService,
	brokenEntry,
	mockEntry,
} from "../../../domain/config/__tests__/mock-config-service.js";
import { errorDiagnostic } from "../../../platform/diagnostics/diagnostic.js";
import { CommandLine } from "../../../platform/environment/args.js";
import { MemoryFileSystemService } from "../../../platform/file-system/memory-file-system-service.js";
import { MockLogService } from "../../../platform/log/__tests__/mock-log-service.js";
import { MockProcessService } from "../../../platform/process/__tests__/mock-process-service.js";

const abs = (...segments: string[]) => path.resolve("/repo", ...segments);

describe("upload command", () => {
	let fs: MemoryFileSystemService;
	let processes: MockProcessService;

	const validEntry = (folder = "", overrides = {}) =>
		mockEntry(
			{
				name: folder || "repo",
				sourcePaths: [abs(folder, "src")],
				routes: { "*": "ReplicatedStorage" },
				...overrides,
			},
			abs(folder, "default.rogen.json")
		);

	const start = (
		config: MockConfigService,
		options: CommandLine["options"] = { "asset-id": "123" },
		positionals: string[] = []
	) => {
		const log = new MockLogService();
		const running = commandHarness({
			fs,
			log,
			config,
			processes,
		}).run("upload", { positionals, options });
		return { log, running };
	};

	const spawnedCount = async (count: number) => {
		for (let i = 0; i < 50 && processes.spawned.length < count; i++)
			await new Promise((resolve) => setImmediate(resolve));
		return processes.spawned;
	};

	beforeEach(async () => {
		fs = new MemoryFileSystemService();
		await fs.createDirectory("/repo");
		await fs.writeFile(abs("src/A.luau"), "");
		processes = new MockProcessService();
		processes.installed.set("rojo", "/bin/rojo");
		processes.outputs.set("/bin/rojo", {
			code: 0,
			stdout: "Rojo 7.7.1\n",
			stderr: "",
		});
	});

	it("should write the project file, then upload it with the flags as every Rojo since 7.5.0 spells them", async () => {
		const { running } = start(new MockConfigService([validEntry()]), {
			"asset-id": "123",
			"api-key": "key",
			"universe-id": "45",
			cookie: "cookie",
			"skip-publish": true,
		});
		const [rojo] = await spawnedCount(1);
		rojo.exit({ code: 0, signal: null });

		expect((await running).isOk()).toBe(true);
		expect(await fs.exists(abs("default.project.json"))).toBe(true);
		expect(rojo.args).toEqual([
			"upload",
			"default.project.json",
			"--asset_id=123",
			"--api_key=key",
			"--universe_id=45",
			"--cookie=cookie",
			"--skip-publish",
		]);
		expect(rojo.options.cwd).toEqual("/repo");
	});

	it("should ask for --asset-id before it writes anything", async () => {
		const { running } = start(new MockConfigService([validEntry()]), {});

		expect(((await running) as ResultError<Error>).error.message).toBe(
			"--asset-id names the place or model to upload to, and Rojo needs it."
		);
		expect(await fs.exists(abs("default.project.json"))).toBe(false);
		expect(processes.spawned).toEqual([]);
	});

	it("should refuse a second project, as Rojo's upload does, before it writes anything", async () => {
		const { running } = start(
			new MockConfigService([validEntry("places/lobby")]),
			{ "asset-id": "123" },
			["places/lobby", "places/arena"]
		);

		expect(((await running) as ResultError<Error>).error.message).toContain(
			"upload takes one [PROJECT], and 'places/arena' is a second"
		);
		expect(await fs.exists(abs("places/lobby/default.project.json"))).toBe(
			false
		);
		expect(processes.spawned).toEqual([]);
	});

	it("should not upload when the project files have errors", async () => {
		const { running } = start(
			new MockConfigService([
				brokenEntry([
					errorDiagnostic(
						"config.invalidSyntax",
						{ resource: abs("default.rogen.json") },
						"bad"
					),
				]),
			])
		);

		const result = await running;

		expect(result.isErr()).toBe(true);
		expect(processes.spawned).toEqual([]);
	});

	it("should say in one line each, on stdout, that it wrote the project file and uploaded it", async () => {
		const { log, running } = start(new MockConfigService([validEntry()]));
		const [rojo] = await spawnedCount(1);
		rojo.print("Building project 'repo'\n");
		rojo.exit({ code: 0, signal: null });
		await running;

		expect(log.on("stdout")).toEqual(log.lines);
		expect(log.lines).toEqual([
			"success: Wrote default.project.json.",
			"outro: Uploaded to asset 123.",
		]);
	});

	it("should show Rojo's warnings, and a line Rogen doesn't know", async () => {
		const { log, running } = start(new MockConfigService([validEntry()]));
		const [rojo] = await spawnedCount(1);
		rojo.print("Something new\n[WARN rojo] odd file\n");
		rojo.exit({ code: 0, signal: null });
		await running;

		expect(log.lines).toContain("info: Rojo: Something new");
		expect(log.texts("warn")).toContain("Rojo: odd file");
	});

	it("should report the failure when Rojo fails", async () => {
		const { running } = start(new MockConfigService([validEntry()]));
		const [rojo] = await spawnedCount(1);
		rojo.print("[ERROR rojo] --universe_id must be provided\n");
		rojo.exit({ code: 1, signal: null });

		expect(((await running) as ResultError<Error>).error.message).toContain(
			"Rojo couldn't upload this project: (rojo.commandFailed)\n  --universe_id must be provided"
		);
	});

	it("should print one document with --json, without the credentials", async () => {
		const { log, running } = start(new MockConfigService([validEntry()]), {
			"asset-id": "123",
			"api-key": "secret",
			json: true,
		});
		const [rojo] = await spawnedCount(1);
		rojo.exit({ code: 0, signal: null });
		await running;

		expect(log.json()).toMatchObject({
			changed: true,
			rojo: {
				command: "upload",
				outcome: "uploaded",
				projectFile: abs("default.project.json"),
			},
		});
		expect(JSON.stringify(log.json())).not.toContain("secret");
	});

	it("should fail before it writes anything when the named config is not there", async () => {
		const result = await commandHarness({ fs, processes }).run("upload", {
			positionals: ["missing"],
			options: { "asset-id": "123" },
		});

		expect(result.isErr()).toBe(true);
		expect(processes.spawned).toEqual([]);
	});
});
