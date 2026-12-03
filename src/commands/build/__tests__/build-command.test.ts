import { UsageError } from "../../../base/errors.js";
import path from "path";
import "../build-command.js";
import {
	commandHarness,
	CommandHarnessOptions,
} from "../../__tests__/command-harness.js";
import { ResultError } from "../../../base/result.js";
import { errorDiagnostic } from "../../../platform/diagnostics/diagnostic.js";
import {
	MockConfigService,
	brokenEntry,
	mockEntry,
} from "../../../domain/config/__tests__/mock-config-service.js";
import { ResolvedConfigSpec } from "../../../domain/config/__tests__/mock-config-service.js";
import { CommandLine } from "../../../platform/environment/args.js";
import { IndexService } from "../../../platform/file-system/index-service.js";
import { MemoryFileSystemService } from "../../../platform/file-system/memory-file-system-service.js";

import { LogLevel, LogService } from "../../../platform/log/log-service.js";
import { NullLogService } from "../../../platform/log/null-log-service.js";
import { MockLogService } from "../../../platform/log/__tests__/mock-log-service.js";
import { ReportedError } from "../../../base/errors.js";
import {
	MockChildProcess,
	MockProcessService,
} from "../../../platform/process/__tests__/mock-process-service.js";
import { MockLifecycleService } from "../../../platform/lifecycle/__tests__/mock-lifecycle-service.js";
import { SpawnOptions } from "../../../platform/process/process-service.js";

const abs = (...segments: string[]) => path.resolve("/repo", ...segments);

const toFile = { output: "game.rbxl" };

class RojoThatBuilds extends MockProcessService {
	override spawn(
		file: string,
		args: readonly string[],
		options: SpawnOptions
	): MockChildProcess {
		const child = super.spawn(file, args, options);
		setImmediate(() => child.exit({ code: 0, signal: null }));
		return child;
	}
}

const harness = <L extends LogService = MockLogService>(
	options: CommandHarnessOptions<L> & { readonly log?: L } = {}
) => {
	const processes = new RojoThatBuilds();
	processes.installed.set("rojo", "/bin/rojo");
	processes.outputs.set("/bin/rojo", {
		code: 0,
		stdout: "Rojo 7.7.1\n",
		stderr: "",
	});
	return commandHarness<L>({
		processes,
		...options,
	} as CommandHarnessOptions<L> & { readonly log: L });
};

describe("build command", () => {
	let fs: MemoryFileSystemService;

	beforeEach(async () => {
		fs = new MemoryFileSystemService();
		await fs.createDirectory("/repo");
	});

	const run = async (
		config: MockConfigService,
		log: LogService,
		line: CommandLine = { positionals: [], options: toFile },
		index?: IndexService
	) => harness({ fs, log, config, index }).run("build", line);

	const validEntry = (overrides: ResolvedConfigSpec = {}, folder = "") =>
		mockEntry(
			{
				name: folder || "repo",
				sourcePaths: [abs(folder, "src")],
				routes: { "*": "ReplicatedStorage" },
				...overrides,
			},
			abs(folder, "default.rogen.json")
		);

	it("should refuse a second project, as Rojo's build does, and write nothing", async () => {
		await fs.writeFile(abs("src/A.luau"), "");

		const result = await run(
			new MockConfigService([validEntry()]),
			new MockLogService(),
			{ positionals: ["a", "b"], options: toFile }
		);

		expect((result as ResultError<Error>).error.message).toContain(
			"build takes one [PROJECT], and 'b' is a second"
		);
		expect(await fs.exists(abs("default.project.json"))).toBe(false);
	});

	it("should write the project file for a config", async () => {
		await fs.writeFile(abs("src/A.luau"), "");
		const logService = new MockLogService();

		const result = await run(
			new MockConfigService([validEntry()]),
			logService
		);

		expect(result.isOk()).toBe(true);
		expect(
			JSON.parse(await fs.readFile(abs("default.project.json")))
		).toMatchObject({
			tree: {
				ReplicatedStorage: {
					A: { $path: { optional: "src/A.luau" } },
				},
			},
		});
		expect(logService.texts("success")).toContain(
			"Wrote default.project.json."
		);
	});

	describe("with several configs in the folder", () => {
		const config = (fields: Record<string, unknown> = {}) =>
			JSON.stringify({
				name: "Game",
				sourcePaths: ["src"],
				routes: { "*": "ReplicatedStorage" },
				...fields,
			});

		beforeEach(async () => {
			await fs.writeFile(abs("src/A.luau"), "");
			await fs.writeFile(abs("default.rogen.json"), config());
			await fs.writeFile(
				abs("dist.rogen.json"),
				config({ compiledPath: "dist" })
			);
		});

		it("should write only the project file of the default with no argument", async () => {
			const { run } = harness({ fs });

			const result = await run("build", {
				positionals: [],
				options: toFile,
			});

			expect(result.isOk()).toBe(true);
			expect(await fs.exists(abs("default.project.json"))).toBe(true);
			expect(await fs.exists(abs("dist.project.json"))).toBe(false);
		});

		it("should write only the project file of the config named", async () => {
			const { run } = harness({ fs });

			const result = await run("build", {
				positionals: ["dist"],
				options: toFile,
			});

			expect(result.isOk()).toBe(true);
			expect(await fs.exists(abs("dist.project.json"))).toBe(true);
			expect(await fs.exists(abs("default.project.json"))).toBe(false);
		});

		it("should build the named config though a sibling you did not name is broken", async () => {
			await fs.writeFile(abs("release.rogen.json"), "{ broken");
			const { run } = harness({ fs });

			const result = await run("build", {
				positionals: ["dist"],
				options: toFile,
			});

			expect(result.isOk()).toBe(true);
			expect(await fs.exists(abs("dist.project.json"))).toBe(true);
		});

		it("should warn that a folder wins over the file of the same name", async () => {
			await fs.writeFile(abs("dist/default.rogen.json"), config());
			await fs.writeFile(abs("dist/src/B.luau"), "");
			const { run, log } = harness({ fs });

			await run("build", { positionals: ["dist"], options: toFile });

			expect(log.texts("warn")).toContain(
				'"dist" is a folder with a default config and also dist.rogen.json: using the folder. To use the file, name it: dist.rogen.json.'
			);
		});
	});

	it("should write nothing when the config fails to build", async () => {
		await fs.writeFile(abs("bad/Combat/A.luau"), "");
		await fs.writeFile(abs("bad/Combat/init.meta.json"), '{"id": 1}');
		await fs.writeFile(
			abs("default.rogen.json"),
			JSON.stringify({
				sourcePaths: ["bad"],
				routes: { "*": "ReplicatedStorage" },
			})
		);
		const { run } = harness({ fs });

		const result = await run("build", { positionals: [], options: toFile });

		expect(result.isErr()).toBe(true);
		expect(await fs.exists(abs("default.project.json"))).toBe(false);
	});

	it("should fail for a name that is no folder or project file, and write nothing", async () => {
		await fs.writeFile(abs("src/A.luau"), "");
		const { run } = harness({ fs });

		const result = await run("build", {
			positionals: ["nope"],
			options: toFile,
		});

		expect((result as ResultError<Error>).error.message).toContain(
			'"nope" not found.'
		);
		expect(await fs.exists(abs("default.project.json"))).toBe(false);
	});

	it("should open with a header, group each config in a step and close with a result", async () => {
		await fs.writeFile(abs("lobby/src/A.luau"), "");
		await fs.writeFile(abs("arena/src/A.luau"), "");
		const logService = new MockLogService();

		await run(
			new MockConfigService([
				validEntry({}, "lobby"),
				validEntry({}, "arena"),
			]),
			logService
		);

		expect(logService.lines).toEqual([
			"intro: rogen build · lobby/default.rogen.json, arena/default.rogen.json",
			"step: lobby/default.rogen.json",
			"success: Wrote lobby/default.project.json.",
			"step: arena/default.rogen.json",
			"success: Wrote arena/default.project.json.",
			expect.stringMatching(/^outro: /),
		]);
	});

	it("should print a warning after the result of its config", async () => {
		await fs.writeFile(abs("src/A.luau"), "");
		const logService = new MockLogService();

		await run(
			new MockConfigService([
				validEntry({ routes: { server: "ServerScriptService" } }),
			]),
			logService
		);

		expect(logService.entries.map(({ kind }) => kind)).toEqual([
			"success",
			"diagnosticWarning",
			"outro",
		]);
	});

	it("should name each config it didn't write, as watch does", async () => {
		await fs.writeFile(abs("lobby/src/A.luau"), "");
		await fs.writeFile(abs("bad/src/Combat/A.luau"), "");
		await fs.writeFile(abs("bad/src/Combat/init.meta.json"), '{"id": 1}');
		const logService = new MockLogService();

		await run(
			new MockConfigService([
				validEntry({}, "lobby"),
				validEntry({}, "bad"),
			]),
			logService
		);

		expect(logService.texts("error")).toEqual([
			"lobby/default.project.json · not written · bad/default.rogen.json failed",
			"bad/default.project.json · not written",
		]);
	});

	describe("on GitHub Actions", () => {
		const annotatedRun = async (
			entries: ReturnType<typeof validEntry>[],
			line: CommandLine = { positionals: [], options: toFile }
		) => {
			const logService = new MockLogService({
				cwd: "/repo",
				annotationsIn: "/repo",
			});
			const result = await harness({
				fs,
				log: logService,
				config: new MockConfigService(entries),
			}).run("build", line);
			return { logService, result };
		};

		it("should annotate every warning of a build, though the text lists only some of them", async () => {
			for (let i = 1; i <= 12; i++)
				await fs.writeFile(abs(`src/F${i}.client.luau`), "");

			const { logService } = await annotatedRun([
				validEntry({
					routes: {
						"*": "ReplicatedStorage",
						Server: "ServerScriptService",
					},
				}),
			]);

			expect(logService.texts("annotation")).toHaveLength(12);
			expect(logService.texts("annotation")).toContain(
				'::warning file=src/F9.client.luau,title=tree.deadScript::a LocalScript never runs in ReplicatedStorage: no route is named "client", so ".client" routes nothing'
			);
			expect(
				logService.texts("diagnosticWarning").join("\n")
			).not.toContain("F9.client");
		});

		it("should annotate an error that fails the build", async () => {
			await fs.writeFile(abs("src/Combat/A.luau"), "");
			await fs.writeFile(abs("src/Combat/init.meta.json"), '{"id": 1}');

			const { logService } = await annotatedRun([validEntry()]);

			expect(logService.texts("annotation")).toEqual([
				'::error file=src/Combat/init.meta.json,line=1,col=8,title=meta.wrongType::"id": expected a string, found a number.',
			]);
		});
	});

	it("should report a config that doesn't load as part of the build, and fail", async () => {
		const logService = new MockLogService();
		const entry = brokenEntry([
			errorDiagnostic(
				"config.unknownField",
				{ resource: "/repo/default.rogen.json" },
				"boom."
			),
		]);

		const result = await run(new MockConfigService([entry]), logService);

		expect(result.isErr() && result.error).toBeInstanceOf(ReportedError);
		expect(logService.lines).toEqual([
			"error: default.rogen.json · not loaded",
			"diagnosticError: /repo/default.rogen.json - error: boom. (config.unknownField)",
		]);
	});

	describe("a warning", () => {
		const withWarning = async () => {
			await fs.writeFile(abs("src/A.luau"), "");
			return new MockConfigService([
				validEntry({ routes: { server: "ServerScriptService" } }),
			]);
		};

		it("should exit 0, and write the project file", async () => {
			const logService = new MockLogService();

			const result = await run(await withWarning(), logService);

			expect(result.isOk()).toBe(true);
			expect(await fs.exists(abs("default.project.json"))).toBe(true);
			expect(logService.lines.at(-1)).toMatch(/1 warning\.$/);
		});

		it("should keep its severity and code under --json", async () => {
			const logService = new MockLogService();

			const result = await run(await withWarning(), logService, {
				positionals: [],
				options: { ...toFile, json: true },
			});

			expect(result.isOk()).toBe(true);
			const document = logService.json<{
				configs: { diagnostics: unknown[] }[];
			}>();
			expect(document.configs[0].diagnostics).toEqual([
				expect.objectContaining({
					severity: "warning",
					code: "route.unrouted",
				}),
			]);
		});
	});

	describe("--json", () => {
		const buildJson = async (
			configService: MockConfigService,
			logService = new MockLogService()
		) => {
			const result = await run(configService, logService, {
				positionals: [],
				options: { ...toFile, json: true },
			});
			return {
				result,
				logService,
				document:
					logService.texts("result").length === 0
						? undefined
						: logService.json(),
			};
		};

		it("should list a warning several configs share under each of them", async () => {
			await fs.writeFile(abs("src/A.luau"), "");
			const routes = { server: "ServerScriptService" };

			const { document } = await buildJson(
				new MockConfigService([
					validEntry({ routes, sourcePaths: [abs("src")] }, "lobby"),
					validEntry({ routes, sourcePaths: [abs("src")] }, "arena"),
				])
			);

			const codes = document.configs.map(
				({ diagnostics }: { diagnostics: { code: string }[] }) =>
					diagnostics.map(({ code }) => code)
			);
			expect(codes[0]).toHaveLength(1);
			expect(codes[1]).toEqual(codes[0]);
		});

		it("should print what each config wrote", async () => {
			await fs.writeFile(abs("src/A.luau"), "");

			const { result, document } = await buildJson(
				new MockConfigService([validEntry()])
			);

			expect(result.isOk()).toBe(true);
			expect(document).toEqual({
				changed: true,
				configs: [
					{
						config: "default.rogen.json",
						projectFile: "/repo/default.project.json",
						outcome: "wrote",
						diagnostics: [],
					},
				],
				rojo: {
					command: "build",
					outcome: "built",
					projectFile: "/repo/default.project.json",
					output: "/repo/game.rbxl",
					messages: [],
				},
			});
			expect(await fs.exists(abs("default.project.json"))).toBe(true);
		});

		it("should say unchanged for a project file that was already up to date, and changed for the build Rojo wrote", async () => {
			await fs.writeFile(abs("src/A.luau"), "");
			await run(
				new MockConfigService([validEntry()]),
				new NullLogService()
			);

			const { document } = await buildJson(
				new MockConfigService([validEntry()])
			);

			expect(document.configs[0].outcome).toBe("unchanged");
			expect(document.rojo.outcome).toBe("built");
			expect(document.changed).toBe(true);
		});

		it("should print every config as not written, with its errors, and fail without reporting again", async () => {
			await fs.writeFile(abs("lobby/src/Combat/A.luau"), "");
			await fs.writeFile(
				abs("lobby/src/Combat/init.meta.json"),
				'{"id": 1}'
			);
			await fs.writeFile(abs("arena/src/B.luau"), "");

			const { result, document } = await buildJson(
				new MockConfigService([
					validEntry({}, "lobby"),
					validEntry({}, "arena"),
				])
			);

			expect(
				document.configs.map(
					({ config, outcome }: Record<string, string>) => [
						config,
						outcome,
					]
				)
			).toEqual([
				["lobby/default.rogen.json", "notWritten"],
				["arena/default.rogen.json", "notWritten"],
			]);
			expect(document.configs[0].diagnostics).toEqual([
				expect.objectContaining({
					file: abs("lobby/src/Combat/init.meta.json"),
					severity: "error",
				}),
			]);
			expect(document.configs[1].diagnostics).toEqual([]);
			expect(result.isErr() && result.error).toBeInstanceOf(
				ReportedError
			);
			expect(await fs.exists(abs("lobby/default.project.json"))).toBe(
				false
			);
			expect(await fs.exists(abs("arena/default.project.json"))).toBe(
				false
			);
		});

		it("should print nothing but the document", async () => {
			await fs.writeFile(abs("src/A.luau"), "");

			const { logService } = await buildJson(
				new MockConfigService([validEntry()])
			);

			expect(
				logService.entries.filter(({ kind }) => kind !== "result")
			).toEqual([]);
		});

		it("should print a config that doesn't load as an entry that wasn't written", async () => {
			const entry = brokenEntry([
				errorDiagnostic(
					"config.unknownField",
					{ resource: "/repo/default.rogen.json" },
					"boom."
				),
			]);

			const { result, document } = await buildJson(
				new MockConfigService([entry])
			);

			expect(result.isErr() && result.error).toBeInstanceOf(
				ReportedError
			);
			expect(document).toEqual({
				changed: false,
				configs: [
					{
						config: "default.rogen.json",
						projectFile: null,
						outcome: "notWritten",
						diagnostics: [
							expect.objectContaining({
								code: "config.unknownField",
							}),
						],
					},
				],
				rojo: {
					command: "build",
					outcome: "notRun",
					projectFile: null,
					output: "/repo/game.rbxl",
					messages: [],
				},
			});
		});

		it("should name the configs that blocked a config that was not written", async () => {
			await fs.writeFile(abs("lobby/src/A.luau"), "");
			const broken = brokenEntry([], "/repo/broken/default.rogen.json");

			const { document } = await buildJson(
				new MockConfigService([validEntry({}, "lobby"), broken])
			);

			expect(document.configs[0]).toMatchObject({
				outcome: "notWritten",
				blockedBy: ["broken/default.rogen.json"],
			});
			expect(Object.keys(document.configs[0])).toEqual([
				"config",
				"projectFile",
				"outcome",
				"blockedBy",
				"diagnostics",
			]);
		});
	});

	describe("-o and -p", () => {
		let processes: MockProcessService;

		const withRojo = async (
			options: CommandLine["options"],
			config = new MockConfigService([validEntry()])
		) => {
			await fs.writeFile(abs("src/A.luau"), "");
			const log = new MockLogService();
			const running = commandHarness({
				fs,
				log,
				config,
				processes,
			}).run("build", { positionals: [], options });
			return { log, running };
		};

		const rojoStarted = async () => {
			for (let i = 0; i < 50 && processes.spawned.length === 0; i++)
				await new Promise((resolve) => setImmediate(resolve));
			return processes.spawned[0];
		};

		beforeEach(() => {
			processes = new MockProcessService();
			processes.installed.set("rojo", "/bin/rojo");
			processes.outputs.set("/bin/rojo", {
				code: 0,
				stdout: "Rojo 7.7.1\n",
				stderr: "",
			});
		});

		it("should write the project file, then run Rojo's build on it with --output", async () => {
			const { running } = await withRojo({ output: "game.rbxl" });
			const rojo = await rojoStarted();
			rojo.exit({ code: 0, signal: null });

			expect((await running).isOk()).toBe(true);
			expect(rojo.file).toBe("/bin/rojo");
			expect(rojo.args).toEqual([
				"build",
				"default.project.json",
				"--output=game.rbxl",
			]);
			expect(await fs.exists(abs("default.project.json"))).toBe(true);
		});

		it("should say in one line each that it wrote the project file and built, in place of Rojo's lines", async () => {
			const { log, running } = await withRojo({ output: "game.rbxl" });
			const rojo = await rojoStarted();
			rojo.print("Building project 'repo'\nBuilt project to game.rbxl\n");
			rojo.exit({ code: 0, signal: null });
			await running;

			expect(log.on("stdout")).toEqual(log.lines);
			expect(log.lines).toEqual([
				"success: Wrote default.project.json.",
				"outro: Built game.rbxl.",
			]);
		});

		it("should say nothing of a project file that was already up to date, bar under -v", async () => {
			const first = await withRojo({ output: "game.rbxl" });
			(await rojoStarted()).exit({ code: 0, signal: null });
			await first.running;
			processes.spawned.length = 0;

			const { log, running } = await withRojo({ output: "game.rbxl" });
			log.setLevel(LogLevel.Debug);
			const rojo = await rojoStarted();
			rojo.print("Building project 'repo'\nBuilt project to game.rbxl\n");
			rojo.exit({ code: 0, signal: null });
			await running;

			expect(
				log.lines.filter((line) => !line.startsWith("debug"))
			).toEqual(["outro: Built game.rbxl."]);
			expect(log.texts("debug")).toEqual(
				expect.arrayContaining([
					"rogen build · default.rogen.json",
					"default.project.json · unchanged",
					"Rojo: Building project 'repo'",
					"Rojo: Built project to game.rbxl",
				])
			);
		});

		it("should show a line Rojo prints that Rogen doesn't know", async () => {
			const { log, running } = await withRojo({ output: "game.rbxl" });
			const rojo = await rojoStarted();
			rojo.print("Something new\n");
			rojo.exit({ code: 0, signal: null });
			await running;

			expect(log.entries).toContainEqual({
				kind: "info",
				stream: "stdout",
				text: "Rojo: Something new",
			});
		});

		it("should show a line Rojo prints on stderr that Rogen doesn't know on stderr", async () => {
			const { log, running } = await withRojo({ output: "game.rbxl" });
			const rojo = await rojoStarted();
			rojo.printError("Something new\n");
			rojo.exit({ code: 0, signal: null });
			await running;

			expect(log.entries).toContainEqual({
				kind: "notice",
				stream: "stderr",
				text: "Rojo: Something new",
			});
		});

		it("should fail with Rojo's words alone when Rojo refuses the command line", async () => {
			const { log, running } = await withRojo({ output: "game.rbxl" });
			const rojo = await rojoStarted();
			rojo.printError(
				"error: Found argument '--bogus' which wasn't expected\n\nFor more information try --help\n"
			);
			rojo.exit({ code: 2, signal: null });

			const result = await running;

			expect(result.isErr() && result.error).toEqual(
				new UsageError(
					"Rojo refused the command line:\n  Found argument '--bogus' which wasn't expected"
				)
			);
			expect(log.lines.filter((line) => line.includes("Rojo:"))).toEqual(
				[]
			);
		});

		it("should pass --plugin for -p", async () => {
			const { running } = await withRojo({ plugin: "Tool.rbxm" });
			const rojo = await rojoStarted();
			rojo.exit({ code: 0, signal: null });
			await running;

			expect(rojo.args.slice(2)).toEqual(["--plugin=Tool.rbxm"]);
		});

		it("should show what Rojo said", async () => {
			const { running, log } = await withRojo({ output: "g.rbxl" });
			const rojo = await rojoStarted();
			rojo.print("[WARN rojo] a warning\n");
			rojo.exit({ code: 0, signal: null });
			await running;

			expect(log.entries).toContainEqual({
				kind: "warn",
				stream: "stderr",
				text: "Rojo: a warning",
			});
		});

		describe("when a signal stops it", () => {
			it("should print a document that says Rojo was stopped, under --json", async () => {
				const lifecycle = new MockLifecycleService();
				await fs.writeFile(abs("src/A.luau"), "");
				const log = new MockLogService();
				const running = commandHarness({
					fs,
					log,
					config: new MockConfigService([validEntry()]),
					processes,
					lifecycle,
				}).run("build", {
					positionals: [],
					options: { output: "g.rbxl", json: true },
				});
				const rojo = await rojoStarted();

				lifecycle.shutdown("SIGINT");
				const result = await running;

				expect(rojo.terminated).toBe(true);
				expect(result.isErr() && result.error).toBeInstanceOf(
					ReportedError
				);
				expect(log.json()).toMatchObject({
					changed: true,
					rojo: {
						outcome: "failed",
						error: {
							kind: "cancelled",
							message: "build was stopped before it finished.",
						},
					},
				});
			});

			it("should fail with the cancelled error when it stopped before any config was ready", async () => {
				const lifecycle = new MockLifecycleService();
				const log = new MockLogService();
				const running = commandHarness({
					fs,
					log,
					config: new MockConfigService([validEntry()]),
					processes,
					lifecycle,
				}).run("build", {
					positionals: [],
					options: { output: "g.rbxl", plugin: "P", json: true },
				});
				lifecycle.shutdown("SIGINT");

				const result = await running;

				expect(result.isErr() && result.error.name).toBe(
					"CancelledError"
				);
			});
		});

		it("should fail when Rojo fails", async () => {
			const { running } = await withRojo({ output: "g.rbxl" });
			const rojo = await rojoStarted();
			rojo.printError("ERROR: no such folder\n");
			rojo.exit({ code: 1, signal: null });

			const result = await running;

			expect((result as ResultError<Error>).error.message).toContain(
				"Rojo couldn't build this project: (rojo.commandFailed)\n  no such folder"
			);
		});

		it("should show the warnings Rojo printed before it failed, and its error once", async () => {
			const { running, log } = await withRojo({ output: "g.rbxl" });
			const rojo = await rojoStarted();
			rojo.print("[WARN rojo] odd file\n");
			rojo.printError("ERROR: no such folder\n");
			rojo.exit({ code: 1, signal: null });

			await running;

			expect(log.entries).toContainEqual({
				kind: "warn",
				stream: "stderr",
				text: "Rojo: odd file",
			});
			expect(
				log.entries.filter(({ kind }) => kind === "error")
			).toHaveLength(0);
		});

		it("should not run Rojo when the build has errors", async () => {
			const { running } = await withRojo(
				{ output: "g.rbxl" },
				new MockConfigService([
					brokenEntry([
						errorDiagnostic(
							"config.invalidSyntax",
							{
								resource: abs("default.rogen.json"),
							},
							"bad"
						),
					]),
				])
			);

			expect((await running).isErr()).toBe(true);
			expect(processes.spawned).toEqual([]);
		});

		describe("with --json", () => {
			const document = (log: MockLogService) =>
				JSON.parse(log.texts("result")[0]);

			it("should tell Rojo's build beside the configs", async () => {
				const { running, log } = await withRojo({
					output: "game.rbxl",
					json: true,
				});
				const rojo = await rojoStarted();
				rojo.print("Built project to game.rbxl\n");
				rojo.exit({ code: 0, signal: null });

				expect((await running).isOk()).toBe(true);
				expect(document(log).rojo).toEqual({
					command: "build",
					outcome: "built",
					projectFile: abs("default.project.json"),
					output: abs("game.rbxl"),
					messages: [
						{
							severity: "info",
							message: "Built project to game.rbxl",
						},
					],
				});
				expect(document(log).configs).toHaveLength(1);
			});

			it("should tell a plugin by its name", async () => {
				const { running, log } = await withRojo({
					plugin: "Tool.rbxm",
					json: true,
				});
				const rojo = await rojoStarted();
				rojo.exit({ code: 0, signal: null });
				await running;

				expect(document(log).rojo).toMatchObject({
					plugin: "Tool.rbxm",
				});
				expect(document(log).rojo.output).toBeUndefined();
			});

			it("should tell a failed Rojo with its diagnostic, and exit 1", async () => {
				const { running, log } = await withRojo({
					output: "g.rbxl",
					json: true,
				});
				const rojo = await rojoStarted();
				rojo.printError("ERROR: no such folder\n");
				rojo.exit({ code: 1, signal: null });

				const result = await running;

				expect(result.isErr()).toBe(true);
				const { rojo: entry } = document(log);
				expect(entry.outcome).toBe("failed");
				expect(entry.messages).toEqual([
					{ severity: "error", message: "no such folder" },
				]);
				expect(entry.diagnostics[0]).toMatchObject({
					code: "rojo.commandFailed",
					severity: "error",
				});
			});

			it("should carry each line of a failed Rojo's error as a detail, in its message and its diagnostic", async () => {
				const { running, log } = await withRojo({
					output: "g.rbxl",
					json: true,
				});
				const rojo = await rojoStarted();
				rojo.printError(
					"[ERROR rojo] Unresolvable property\n        \n        Caused by:\n            Wrong type\n"
				);
				rojo.exit({ code: 1, signal: null });

				await running;

				const { rojo: entry } = document(log);
				expect(entry.messages).toEqual([
					{
						severity: "error",
						message: "Unresolvable property",
						details: ["Caused by: Wrong type"],
					},
				]);
				expect(entry.diagnostics[0]).toMatchObject({
					message: "Rojo couldn't build this project:",
					details: ["Unresolvable property", "Caused by: Wrong type"],
				});
			});

			it("should say Rojo did not run when the build had errors", async () => {
				const { running, log } = await withRojo(
					{ output: "g.rbxl", json: true },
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

				await running;

				expect(document(log).rojo).toMatchObject({
					outcome: "notRun",
					projectFile: null,
					messages: [],
				});
			});
		});

		it("should refuse -o and -p together", async () => {
			const { running } = await withRojo({ output: "a", plugin: "b" });

			expect((await running).isErr()).toBe(true);
			expect(processes.spawned).toEqual([]);
			expect(await fs.exists(abs("default.project.json"))).toBe(false);
		});

		it("should name the way out when neither -o nor -p is given, and write nothing", async () => {
			const { running } = await withRojo({});

			const result = await running;

			expect(result.isErr()).toBe(true);
			expect((result as ResultError<Error>).error).toMatchObject({
				kind: "usage",
				message: expect.stringContaining("rogen write"),
			});
			expect(processes.spawned).toEqual([]);
			expect(await fs.exists(abs("default.project.json"))).toBe(false);
		});

		it("should refuse --watch without -o or -p", async () => {
			const { running } = await withRojo({ watch: true });

			expect((await running).isErr()).toBe(true);
			expect(processes.spawned).toEqual([]);
		});

		it("should close with what it built once Rojo has built it", async () => {
			const { log, running } = await withRojo({ output: "game.rbxl" });
			const rojo = await rojoStarted();
			rojo.exit({ code: 0, signal: null });
			await running;

			expect(log.lines.at(-1)).toBe("outro: Built game.rbxl.");
		});

		it("should name a plugin by its name and count the warnings", async () => {
			const { log, running } = await withRojo(
				{ plugin: "Tool.rbxm" },
				new MockConfigService([
					validEntry({ routes: { server: "ServerScriptService" } }),
				])
			);
			const rojo = await rojoStarted();
			rojo.exit({ code: 0, signal: null });
			await running;

			expect(log.lines.at(-1)).toBe(
				"outro: Built plugin Tool.rbxm with 1 warning."
			);
		});

		it("should print no success line when Rojo fails", async () => {
			const { log, running } = await withRojo({ output: "g.rbxl" });
			const rojo = await rojoStarted();
			rojo.printError("ERROR: no such folder\n");
			rojo.exit({ code: 1, signal: null });
			await running;

			expect(log.texts("outro")).toEqual([]);
		});

		it("should print no success line when Rojo is not installed", async () => {
			processes.installed.clear();
			const { log, running } = await withRojo({ output: "g.rbxl" });

			const result = await running;

			expect(result.isErr()).toBe(true);
			expect(log.texts("outro")).toEqual([]);
		});
	});
});
