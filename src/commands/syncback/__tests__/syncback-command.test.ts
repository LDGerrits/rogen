import { SyncDescriptor } from "../../../platform/instantiation/sync-descriptor.js";
import { jest } from "@jest/globals";
import path from "path";
import "../syncback-command.js";
import { commandHarness } from "../../__tests__/command-harness.js";
import { ResultError } from "../../../base/result.js";
import {
	MockConfigService,
	mockEntry,
} from "../../../domain/config/__tests__/mock-config-service.js";
import { DiagnosticsError } from "../../../platform/diagnostics/diagnostics-error.js";
import { warningDiagnostic } from "../../../platform/diagnostics/diagnostic.js";
import { CoreSyncbackService } from "../../../domain/syncback/core-syncback-service.js";
import { WriteRun } from "../../../domain/write/write.js";
import { CommandLine } from "../../../platform/environment/args.js";
import { MemoryFileSystemService } from "../../../platform/file-system/memory-file-system-service.js";
import { exitCode } from "../../../platform/commands/exit-code.js";
import { MockLifecycleService } from "../../../platform/lifecycle/__tests__/mock-lifecycle-service.js";
import { MockLogService } from "../../../platform/log/__tests__/mock-log-service.js";
import { MockProcessService } from "../../../platform/process/__tests__/mock-process-service.js";
import { MockPromptService } from "../../../platform/prompt/__tests__/mock-prompt-service.js";

const abs = (...segments: string[]) => path.resolve("/repo", ...segments);

describe("syncback command", () => {
	let fs: MemoryFileSystemService;
	let processes: MockProcessService;

	const validEntry = () =>
		mockEntry(
			{
				name: "repo",
				sourcePaths: [abs("src")],
				routes: {
					Server: "ServerScriptService",
					"*": "ReplicatedStorage",
				},
			},
			abs("default.rogen.json")
		);

	const start = (
		options: CommandLine["options"] = { input: "game.rbxl" },
		prompt = new MockPromptService([], false),
		positionals: string[] = [],
		lifecycle = new MockLifecycleService()
	) => {
		const log = new MockLogService();
		const running = commandHarness({
			fs,
			log,
			config: new SyncDescriptor(MockConfigService, [[validEntry()]]),
			processes,
			prompt,
			lifecycle,
		}).run("syncback", { positionals, options });
		return { log, running };
	};

	const checked = new WeakSet<object>();

	const rojoRuns = async (count: number) => {
		const syncbacks = () =>
			processes.spawned.filter(({ args }) => !args.includes("--dry-run"));
		for (let i = 0; i < 100 && syncbacks().length < count; i++) {
			for (const dry of processes.spawned)
				if (dry.args.includes("--dry-run") && !checked.has(dry)) {
					checked.add(dry);
					dry.exit({ code: 0, signal: null });
				}
			await new Promise((resolve) => setImmediate(resolve));
		}
		return syncbacks();
	};

	const said = (log: MockLogService) => log.entries.map(({ text }) => text);

	beforeEach(async () => {
		fs = new MemoryFileSystemService();
		await fs.createDirectory("/repo");
		await fs.writeFile(abs("src/Combat/Server/Combat.luau"), "");
		await fs.writeFile(abs("game.rbxl"), "place");
		processes = new MockProcessService();
		processes.installed.set("rojo", "/bin/rojo");
		processes.outputs.set("/bin/rojo", {
			code: 0,
			stdout: "Rojo 7.7.1\n",
			stderr: "",
		});
	});

	it("should ask for --input before it writes anything", async () => {
		const { running } = start({});

		expect(((await running) as ResultError<Error>).error.message).toBe(
			"--input names the place or model file to bring changes from, and Rojo needs it."
		);
		expect(await fs.exists(abs("default.project.json"))).toBe(false);
	});

	it.each(["a.rbxl", "dir/a.RBXLX", "a.rbxm", "a.rbxmx"])(
		"should say to pass the place file %s as --input when it is given as the project",
		async (file) => {
			const { running } = start({}, undefined, [file]);

			expect(((await running) as ResultError<Error>).error.message).toBe(
				`--input names the place or model file to bring changes from, and Rojo needs it. '${file}' is a place or model file, not a project: pass it as --input ${file}.`
			);
		}
	);

	it("should refuse a second project, as Rojo's syncback does, and run nothing", async () => {
		const { running } = start(
			{ input: "game.rbxl", "non-interactive": true },
			undefined,
			["a", "b"]
		);

		expect(((await running) as ResultError<Error>).error.message).toContain(
			"unexpected argument 'b' found: syncback takes one [PROJECT]"
		);
		expect(processes.spawned).toEqual([]);
	});

	it("should refuse to write without -y when it cannot ask", async () => {
		const { running } = start();

		expect(((await running) as ResultError<Error>).error.message).toBe(
			"syncback writes and removes files, and this run can't ask. Pass -y/--non-interactive to write without asking, or --dry-run to list what it would do."
		);
		expect(processes.spawned).toEqual([]);
		expect(await fs.exists(abs("default.project.json"))).toBe(false);
	});

	it("should run on a project with a compiled path, and list the compiled code it leaves out", async () => {
		await fs.writeFile(abs("dist/Combat/Server/Combat.luau"), "");
		const log = new MockLogService();
		const running = commandHarness({
			fs,
			log,
			config: new SyncDescriptor(MockConfigService, [
				[
					mockEntry(
						{
							name: "repo",
							sourcePaths: [abs("src")],
							routes: { Server: "ServerScriptService" },
							compiledPath: abs("dist"),
						},
						abs("default.rogen.json")
					),
				],
			]),
			processes,
			prompt: new MockPromptService([], false),
		}).run("syncback", {
			positionals: [],
			options: { input: "game.rbxl", "non-interactive": true },
		});
		const [rojo] = await rojoRuns(1);
		await fs.delete(
			abs(".rogen-syncback/mirror/ServerScriptService/Combat/Combat.luau")
		);
		rojo.exit({ code: 0, signal: null });

		expect((await running).isOk()).toBe(true);
		expect(said(log).filter((text) => text.includes("(syncback."))).toEqual(
			[
				"/repo/default.rogen.json - warning: ServerScriptService/Combat/Combat was removed from the place, but it is compiled into dist, so syncback left it out. Remove it from the source files. (syncback.compiledPath)",
			]
		);
		expect(await fs.exists(abs("dist/Combat/Server/Combat.luau"))).toBe(
			true
		);
	});

	const editMirror = async () => {
		await fs.writeFile(
			abs(".rogen-syncback/mirror/ServerScriptService/Combat/Loot.luau"),
			"return 1"
		);
		await fs.delete(
			abs(".rogen-syncback/mirror/ServerScriptService/Combat/Combat.luau")
		);
	};

	it("should list what a dry run would do, and write none of it", async () => {
		const { running, log } = start({
			input: "game.rbxl",
			"dry-run": true,
		});
		const [rojo] = await rojoRuns(1);
		await editMirror();
		rojo.exit({ code: 0, signal: null });

		expect((await running).isOk()).toBe(true);

		expect(rojo.args).toEqual([
			"syncback",
			"rogen-syncback.project.json",
			"--input",
			"game.rbxl",
			"--non-interactive",
			"--list",
		]);
		expect(said(log)).toEqual(
			expect.arrayContaining([
				"Writing src/Combat/Server/Loot.luau",
				"Removing src/Combat/Server/Combat.luau",
				"Syncback would change 2 paths (1 to write, 1 to remove).",
			])
		);
		expect(await fs.exists(abs("src/Combat/Server/Combat.luau"))).toBe(
			true
		);
		expect(await fs.exists(abs("src/Combat/Server/Loot.luau"))).toBe(false);
		expect(await fs.exists(abs("rogen-syncback.project.json"))).toBe(false);
	});

	it("should say in one line what a dry run would change, and claim no project file", async () => {
		const { running, log } = start({
			input: "game.rbxl",
			"dry-run": true,
		});
		const [rojo] = await rojoRuns(1);
		await editMirror();
		rojo.exit({ code: 0, signal: null });
		await running;

		expect(log.lines).toEqual([
			"result: Removing src/Combat/Server/Combat.luau",
			"result: Writing src/Combat/Server/Loot.luau",
			"info: Syncback would change 2 paths (1 to write, 1 to remove).",
		]);
	});

	it("should say in one line each that it wrote the project file and what syncback wrote", async () => {
		const { running, log } = start({
			input: "game.rbxl",
			"non-interactive": true,
		});
		const [rojo] = await rojoRuns(1);
		await editMirror();
		rojo.exit({ code: 0, signal: null });
		await running;

		expect(log.lines).toEqual([
			"success: Wrote default.project.json.",
			"info: Syncback wrote 2 changes.",
		]);
	});

	const refuseProjectFile = () => {
		const refused = () =>
			Promise.reject(new Error("EACCES: permission denied"));
		const projectFile = abs("default.project.json");
		for (const method of ["readFile", "writeFile", "rename"] as const) {
			const original = fs[method].bind(fs) as (
				...args: unknown[]
			) => Promise<unknown>;
			jest.spyOn(fs, method).mockImplementation(((
				file: string,
				...rest: unknown[]
			) =>
				file.startsWith(projectFile)
					? refused()
					: original(file, ...rest)) as never);
		}
	};

	it("should exit 1 with the failure in its JSON when the project file can't be written again after syncback", async () => {
		const { running, log } = start({
			input: "game.rbxl",
			"non-interactive": true,
			json: true,
		});
		const [rojo] = await rojoRuns(1);
		await editMirror();
		refuseProjectFile();
		rojo.exit({ code: 0, signal: null });
		const result = await running;

		expect(result.isErr()).toBe(true);
		const document = log.json();
		expect(document.syncback).toMatchObject({ outcome: "written" });
		expect(document.configs).toMatchObject([
			{
				outcome: "notWritten",
				diagnostics: [{ code: "output.writeFailed" }],
			},
		]);
	});

	it("should say the project file was not written, and exit 1, when the project file can't be written again after syncback", async () => {
		const { running, log } = start({
			input: "game.rbxl",
			"non-interactive": true,
		});
		const [rojo] = await rojoRuns(1);
		await editMirror();
		refuseProjectFile();
		rojo.exit({ code: 0, signal: null });
		const result = await running;

		expect(result.isErr()).toBe(true);
		expect(said(log)).toEqual([
			"default.project.json · not written",
			"/repo/default.project.json - error: the project file could not be written: permission denied. (output.writeFailed)",
			"Syncback wrote 2 changes.",
		]);
	});

	it("should say unchanged for a current project file and wouldWrite for the syncback of a dry run, by the config file", async () => {
		const { running, log } = start({
			input: "game.rbxl",
			"dry-run": true,
			json: true,
		});
		const [rojo] = await rojoRuns(1);
		await editMirror();
		rojo.exit({ code: 0, signal: null });
		await running;

		const document = log.json();
		expect(document.configs).toEqual([
			{
				config: "default.rogen.json",
				projectFile: abs("default.project.json"),
				outcome: "unchanged",
				diagnostics: [],
			},
		]);
		expect(document.syncback).toMatchObject({
			outcome: "wouldWrite",
			config: "default.rogen.json",
		});
		expect(document.syncback).not.toHaveProperty("project");
		expect(document.changed).toBe(false);
	});

	it("should name the config of a syncback that failed", async () => {
		const { running, log } = start({
			input: "game.rbxl",
			"dry-run": true,
			json: true,
		});
		const [rojo] = await rojoRuns(1);
		rojo.printError("ERROR: no such place\n");
		rojo.exit({ code: 1, signal: null });
		await running;

		expect(log.json().syncback).toMatchObject({
			outcome: "failed",
			config: "default.rogen.json",
		});
	});

	it("should say changed is false when the project file is current and syncback wrote nothing", async () => {
		const first = start({ input: "game.rbxl", "non-interactive": true });
		const [firstRojo] = await rojoRuns(1);
		firstRojo.exit({ code: 0, signal: null });
		await first.running;

		const { running, log } = start({
			input: "game.rbxl",
			"non-interactive": true,
			json: true,
		});
		const rojo = (await rojoRuns(2))[1];
		rojo.exit({ code: 0, signal: null });
		await running;

		const document = log.json();
		expect(document.syncback).toMatchObject({
			outcome: "unchanged",
			changes: [],
		});
		expect(document.changed).toBe(false);
	});

	it("should write no project file in a dry run, and leave a stale one as it was", async () => {
		const first = start({ input: "game.rbxl", "dry-run": true });
		const [rojo] = await rojoRuns(1);
		rojo.exit({ code: 0, signal: null });
		await first.running;
		expect(await fs.exists(abs("default.project.json"))).toBe(false);

		await fs.writeFile(abs("default.project.json"), "{}\n");
		processes.spawned.length = 0;
		const second = start({ input: "game.rbxl", "dry-run": true });
		const [again] = await rojoRuns(1);
		again.exit({ code: 0, signal: null });
		await second.running;

		expect(await fs.readFile(abs("default.project.json"))).toBe("{}\n");
	});

	it("should write, in one run of Rojo, when it is told to", async () => {
		const { running, log } = start({
			input: "game.rbxl",
			"non-interactive": true,
		});
		const [rojo] = await rojoRuns(1);
		await editMirror();
		rojo.exit({ code: 0, signal: null });

		expect((await running).isOk()).toBe(true);

		expect(
			processes.spawned.filter(({ args }) => !args.includes("--dry-run"))
		).toHaveLength(1);
		expect(await fs.readFile(abs("src/Combat/Server/Loot.luau"))).toBe(
			"return 1"
		);
		expect(said(log)).toContain("Syncback wrote 2 changes.");
	});

	it("should print the list on stdout, where Rojo prints it, and the rest on stderr", async () => {
		const { running, log } = start({
			input: "game.rbxl",
			"dry-run": true,
		});
		const [rojo] = await rojoRuns(1);
		await editMirror();
		rojo.exit({ code: 0, signal: null });
		await running;

		expect(log.on("stderr")).toEqual(
			log.lines.filter((line) => !line.startsWith("result: "))
		);
		expect(log.texts("result")).toEqual([
			"Removing src/Combat/Server/Combat.luau",
			"Writing src/Combat/Server/Loot.luau",
		]);
	});

	it("should run Rojo once, ask, and write what it listed, in a terminal", async () => {
		const { running, log } = start(
			{ input: "game.rbxl" },
			new MockPromptService([true], true)
		);
		const [rojo] = await rojoRuns(1);
		await editMirror();
		rojo.exit({ code: 0, signal: null });

		expect((await running).isOk()).toBe(true);

		expect(
			processes.spawned.filter(({ args }) => !args.includes("--dry-run"))
		).toHaveLength(1);
		expect(
			said(log).filter(
				(line) => line === "Writing src/Combat/Server/Loot.luau"
			)
		).toHaveLength(1);
		expect(said(log)).toContain("Syncback wrote 2 changes.");
		expect(await fs.exists(abs("src/Combat/Server/Combat.luau"))).toBe(
			false
		);
	});

	it("should warn about the compiled code it leaves out before it asks, and only then", async () => {
		await fs.writeFile(abs("dist/Combat/Server/Combat.luau"), "");
		await fs.writeFile(abs("Packages/Lib.luau"), "");
		const log = new MockLogService();
		const warning = (text: string) =>
			text.includes("(syncback.compiledPath)");
		let warnedBeforeAsking = false;
		const prompt = new MockPromptService([true], true);
		const confirm = prompt.confirm.bind(prompt);
		prompt.confirm = async (options) => {
			warnedBeforeAsking = said(log).some(warning);
			return confirm(options);
		};
		const running = commandHarness({
			fs,
			log,
			config: new SyncDescriptor(MockConfigService, [
				[
					mockEntry(
						{
							name: "repo",
							sourcePaths: [abs("src")],
							routes: { Server: "ServerScriptService" },
							compiledPath: abs("dist"),
							project: {
								tree: {
									$className: "DataModel",
									ReplicatedStorage: {
										Packages: { $path: "Packages" },
									},
								},
							},
						},
						abs("default.rogen.json")
					),
				],
			]),
			processes,
			prompt,
		}).run("syncback", {
			positionals: [],
			options: { input: "game.rbxl" },
		});
		const [rojo] = await rojoRuns(1);
		await fs.writeFile(
			abs(".rogen-syncback/mirror/ReplicatedStorage/Packages/Lib.luau"),
			"return 2"
		);
		await fs.delete(
			abs(".rogen-syncback/mirror/ServerScriptService/Combat/Combat.luau")
		);
		rojo.exit({ code: 0, signal: null });

		expect((await running).isOk()).toBe(true);
		expect(warnedBeforeAsking).toBe(true);
		expect(said(log).filter(warning)).toHaveLength(1);
		expect(await fs.readFile(abs("Packages/Lib.luau"))).toBe("return 2");
	});

	it("should ask first in a terminal, and write nothing on a no", async () => {
		const { running, log } = start(
			{ input: "game.rbxl" },
			new MockPromptService([false], true)
		);
		const [rojo] = await rojoRuns(1);
		await editMirror();
		rojo.exit({ code: 0, signal: null });

		expect((await running).isOk()).toBe(true);

		expect(
			processes.spawned.filter(({ args }) => !args.includes("--dry-run"))
		).toHaveLength(1);
		expect(said(log)).toContain("Removing src/Combat/Server/Combat.luau");
		expect(said(log)).toContain("Nothing was written.");
		expect(await fs.exists(abs("src/Combat/Server/Combat.luau"))).toBe(
			true
		);
	});

	it("should exit as a shell reports Ctrl+C, write nothing and leave no file of its own, when Ctrl+C comes while Rojo runs", async () => {
		const lifecycle = new MockLifecycleService();
		const { running } = start(
			{ input: "game.rbxl", "non-interactive": true },
			undefined,
			[],
			lifecycle
		);
		await rojoRuns(1);
		await fs.delete(
			abs(".rogen-syncback/mirror/ServerScriptService/Combat"),
			true
		);

		lifecycle.shutdown("SIGINT");

		expect(exitCode(await running, lifecycle.signal)).toBe(130);
		expect(await fs.exists(abs("src/Combat/Server/Combat.luau"))).toBe(
			true
		);
		expect(await fs.exists(abs("rogen-syncback.project.json"))).toBe(false);
		expect(await fs.exists(abs(".rogen-syncback"))).toBe(false);
	});

	it("should report what it wrote, write the project file and exit as a shell reports Ctrl+C, when Ctrl+C comes while it writes", async () => {
		const lifecycle = new MockLifecycleService();
		const { running, log } = start(
			{ input: "game.rbxl", "non-interactive": true },
			undefined,
			[],
			lifecycle
		);
		const [rojo] = await rojoRuns(1);
		await editMirror();
		const writeBytes = fs.writeFileBytes.bind(fs);
		jest.spyOn(fs, "writeFileBytes").mockImplementation(
			async (file, bytes) => {
				lifecycle.shutdown("SIGINT");
				return writeBytes(file, bytes);
			}
		);
		rojo.exit({ code: 0, signal: null });

		expect(exitCode(await running, lifecycle.signal)).toBe(130);
		expect(log.lines).toEqual([
			"success: Wrote default.project.json.",
			"info: Syncback wrote 2 changes.",
		]);
		expect(await fs.readFile(abs("src/Combat/Server/Loot.luau"))).toBe(
			"return 1"
		);
		expect(await fs.exists(abs("src/Combat/Server/Combat.luau"))).toBe(
			false
		);
		expect(await fs.exists(abs(".rogen-syncback"))).toBe(false);
	});

	it("should say when a Rojo is too old", async () => {
		processes.outputs.set("/bin/rojo", {
			code: 0,
			stdout: "Rojo 7.4.4\n",
			stderr: "",
		});
		const { running } = start({ input: "game.rbxl", "dry-run": true });

		const failed = (await running) as ResultError<DiagnosticsError>;

		expect(failed.error.diagnostics).toMatchObject([
			{ code: "rojo.commandUnsupported" },
		]);
	});

	it("should list what it leaves out and the warnings of the plan, and count what it would remove", async () => {
		const project = validEntry().config;
		jest.spyOn(CoreSyncbackService.prototype, "run").mockResolvedValueOnce({
			write: new WriteRun([]),
			changed: false,
			outcome: {
				kind: "planned",
				plan: {
					project,
					changes: [
						{
							kind: "remove",
							file: abs("src/Combat/Server/Combat.luau"),
						},
					],
					listed: [
						{
							kind: "remove",
							file: abs("src/Combat/Server/Combat.luau"),
						},
					],
					unplaced: [
						{
							instance: "Workspace.Part",
							reason: "it has no route",
						},
					],
					compiled: [],
					leftBehind: [],
				},
				warnings: [
					warningDiagnostic(
						"x.warn",
						{ resource: project.file },
						"Careful."
					),
				],
				unplaced: [
					warningDiagnostic(
						"syncback.unplaced",
						{ resource: project.file },
						"Workspace.Part was left out: it has no route."
					),
				],
				compiled: [],
				leftBehind: [],
				asked: false,
			},
		});
		const { running, log } = start({
			input: "game.rbxl",
			"dry-run": true,
		});
		await running;

		expect(said(log)).toEqual([
			"Removing src/Combat/Server/Combat.luau",
			"/repo/default.rogen.json - warning: Workspace.Part was left out: it has no route. (syncback.unplaced)",
			"/repo/default.rogen.json - warning: Careful. (x.warn)",
			"Syncback would change 1 path (1 to remove).",
		]);
	});

	it("should count the folders it lists, as the listing shows them", async () => {
		const project = validEntry().config;
		const at = (file: string) => abs(file);
		jest.spyOn(CoreSyncbackService.prototype, "run").mockResolvedValueOnce({
			write: new WriteRun([]),
			changed: false,
			outcome: {
				kind: "planned",
				plan: {
					project,
					changes: [
						{ kind: "write", file: at("src/Fold2/A.luau") },
						{ kind: "remove", file: at("src/Fold") },
					],
					listed: [
						{ kind: "write", file: at("src/Fold2/A.luau") },
						{ kind: "write", file: at("src/Fold2") },
						{ kind: "remove", file: at("src/Fold") },
					],
					unplaced: [],
					compiled: [],
					leftBehind: [],
				},
				warnings: [],
				unplaced: [],
				compiled: [],
				leftBehind: [],
				asked: false,
			},
		});
		const { running, log } = start({
			input: "game.rbxl",
			"dry-run": true,
		});
		await running;

		expect(said(log)).toContain(
			"Syncback would change 3 paths (2 to write, 1 to remove)."
		);
	});

	describe("with the configs on disk", () => {
		const run = (positionals: string[]) => {
			const log = new MockLogService();
			const running = commandHarness({
				fs,
				log,
				processes,
				prompt: new MockPromptService([], false),
			}).run("syncback", {
				positionals,
				options: { input: "game.rbxl", "dry-run": true },
			});
			return { log, running };
		};

		it("should fail and run no Rojo when the named config is not there", async () => {
			const { running } = run(["missing"]);

			expect((await running).isErr()).toBe(true);
			expect(processes.spawned).toEqual([]);
		});

		it("should warn which config it took when a name is both a folder and a file", async () => {
			const config = JSON.stringify({
				sourcePaths: ["../src"],
				routes: { "*": "ReplicatedStorage" },
			});
			await fs.writeFile(abs("lobby/default.rogen.json"), config);
			await fs.writeFile(abs("lobby.rogen.json"), config);
			const { running, log } = run(["lobby"]);
			const [rojo] = await rojoRuns(1);
			rojo.exit({ code: 0, signal: null });
			await running;

			expect(log.texts("warn")).toEqual([
				'"lobby" is a folder with a default config and also lobby.rogen.json: using the folder. To use the file, name it: lobby.rogen.json.',
			]);
		});
	});
});
