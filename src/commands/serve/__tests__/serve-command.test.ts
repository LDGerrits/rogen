import path from "path";
import { jest } from "@jest/globals";
import "../serve-command.js";
import { commandHarness } from "../../__tests__/command-harness.js";

import { Result, err } from "../../../base/result.js";
import { CoreServeService } from "../../../domain/serve/core-serve-service.js";
import { DiagnosticsError } from "../../../platform/diagnostics/diagnostics-error.js";
import { errorDiagnostic } from "../../../platform/diagnostics/diagnostic.js";
import { exitCode, exitCodeOf } from "../../../platform/commands/exit-code.js";
import { CommandLine } from "../../../platform/environment/args.js";
import { MemoryFileSystemService } from "../../../platform/file-system/memory-file-system-service.js";
import { MockLifecycleService } from "../../../platform/lifecycle/__tests__/mock-lifecycle-service.js";
import { MockLogService } from "../../../platform/log/__tests__/mock-log-service.js";
import { NullLogService } from "../../../platform/log/null-log-service.js";
import { LogLevel } from "../../../platform/log/log-service.js";
import { MockProcessService } from "../../../platform/process/__tests__/mock-process-service.js";
import { MockRequestService } from "../../../platform/request/__tests__/mock-request-service.js";
import { recordFile } from "../../../domain/serve/__tests__/record-fixtures.js";
import { CoreWriteService } from "../../../domain/write/core-write-service.js";
import { RojoCompatibility } from "../../../domain/runner/rojo-compatibility.js";
import { MemoryWatcher } from "../../../platform/watcher/memory-watcher.js";
import { ReportedError } from "../../../base/errors.js";

const ROJO_URL = "http://127.0.0.1:34872/api/rojo";

describe("serve command", () => {
	let memFs: MemoryFileSystemService;
	let watcher: MemoryWatcher;
	let processes: MockProcessService;
	let requests: MockRequestService;
	let lifecycle: MockLifecycleService;
	let logService: MockLogService;
	let running: Promise<Result<void, Error>> | undefined;

	const settle = async () => {
		for (let i = 0; i < 20; i++) await jest.advanceTimersByTimeAsync(100);
	};

	const serve = async (
		positionals: string[] = [],
		options: CommandLine["options"] = {}
	) => {
		const harness = commandHarness({
			fs: memFs,
			log: logService,
			lifecycle,
			watcher,
			processes,
			requests,
		});
		running = harness.run("serve", {
			positionals,
			options,
		});
		await settle();
		return running;
	};

	const printed = () =>
		logService.texts("result").map((text) => JSON.parse(text));

	const failureOf = async (result: Promise<Result<void, Error>>) => {
		const settled = await result;
		if (settled.isOk()) throw new Error("expected a failure");
		return settled.error;
	};

	beforeEach(async () => {
		jest.useFakeTimers();
		memFs = new MemoryFileSystemService();
		await memFs.createDirectory("/repo/src");
		await memFs.writeFile("/repo/src/A.luau", "");
		await memFs.writeFile(
			"/repo/rokit.toml",
			'[tools]\nrojo = "rojo-rbx/rojo@7.7.1"\n'
		);
		await memFs.writeFile(
			"/repo/default.rogen.json",
			JSON.stringify({
				sourcePaths: ["src"],
				routes: { "*": "ReplicatedStorage" },
			})
		);
		watcher = new MemoryWatcher(memFs, new NullLogService());
		processes = new MockProcessService(
			new Map([["rojo", "/bin/rojo"]]),
			new Map([
				["/bin/rojo", { code: 0, stdout: "Rojo 7.7.1", stderr: "" }],
			])
		);
		requests = new MockRequestService();
		lifecycle = new MockLifecycleService();
		logService = new MockLogService();
		running = undefined;
	});

	afterEach(async () => {
		lifecycle.shutdown();
		await settle();
		await running;
		await watcher.stop();
		jest.restoreAllMocks();
		jest.useRealTimers();
	});

	it("should write, serve, and say when the server answers", async () => {
		void serve();
		await settle();
		requests.answer(ROJO_URL, {
			projectName: "repo",
			serverVersion: "7.7.1",
			sessionId: "s1",
		});
		await settle();

		expect(logService.lines).toEqual([
			"intro: rogen serve · default.rogen.json",
			expect.stringMatching(/^step: \d\d:\d\d:\d\d · initial write$/),
			"success: Wrote default.project.json.",
			"success: Serving repo at localhost:34872 · http://localhost:34872/\n  In Studio, press Connect in the Rojo plugin.",
		]);
		expect(logService.on("stdout")).toEqual(logService.lines);
	});

	it("should refuse to serve a config with errors, and write nothing", async () => {
		await memFs.writeFile(
			"/repo/default.rogen.json",
			JSON.stringify({ bogus: "base" })
		);

		const error = await failureOf(serve());

		expect(error.message).toContain("bogus");
		expect(await memFs.exists("/repo/default.project.json")).toBe(false);
	});

	it("should warn which config it took when a name is both a folder and a file", async () => {
		await memFs.writeFile(
			"/repo/lobby/default.rogen.json",
			JSON.stringify({
				sourcePaths: ["../src"],
				routes: { "*": "ReplicatedStorage" },
			})
		);
		await memFs.writeFile("/repo/lobby.rogen.json", "{}");

		void serve(["lobby"]);
		await settle();

		expect(logService.texts("warn")).toContain(
			'"lobby" is a folder with a default config and also lobby.rogen.json: using the folder. To use the file, name it: lobby.rogen.json.'
		);
	});

	it("should report a rewrite that throws once it serves, and go on serving", async () => {
		void serve();
		await settle();
		logService.clear();
		jest.spyOn(CoreWriteService.prototype, "rewrite").mockRejectedValueOnce(
			new Error("disk on fire")
		);
		jest.spyOn(CoreWriteService.prototype, "recheck").mockRejectedValueOnce(
			new Error("disk on fire")
		);

		await memFs.writeFile("/repo/src/B.luau", "");
		await settle();

		expect(logService.texts("error")).toEqual(["disk on fire"]);
		expect(processes.spawned[0].terminated).toBe(false);
	});

	it("should fail when the session can't start", async () => {
		jest.spyOn(CoreServeService.prototype, "serve").mockReturnValueOnce(
			err(
				new DiagnosticsError([
					errorDiagnostic(
						"x.err",
						{ resource: "/repo/default.rogen.json" },
						"Can't watch."
					),
				])
			)
		);

		const error = await failureOf(serve());

		expect(error.message).toContain("Can't watch.");
		expect(processes.spawned).toEqual([]);
	});

	it("should print the agent files it updated as an agentRules line first under --json", async () => {
		await memFs.createDirectory("/repo/.git");
		await memFs.writeFile(
			"/repo/AGENTS.md",
			"<!-- rogen -->\n## Rogen\n\nOld.\n<!-- /rogen -->\n"
		);
		void serve([], { json: true });
		await settle();

		expect(printed()[0]).toEqual({
			agentRules: [path.resolve("/repo/AGENTS.md")],
		});
	});

	it("should name the Rojo that serves only with --verbose", async () => {
		logService.setLevel(LogLevel.Debug);
		void serve();
		await settle();
		requests.answer(ROJO_URL, {
			projectName: "repo",
			serverVersion: "7.7.1",
			sessionId: "s1",
		});
		await settle();

		expect(logService.lines).toContain(
			"debug: Rojo 7.7.1 serves repo (session s1)."
		);
	});

	it("should say nothing of a change that leaves the project file as it was", async () => {
		void serve();
		await settle();
		logService.clear();

		await memFs.writeFile("/repo/src/A.luau", "print()");
		await settle();

		expect(logService.lines).toEqual([]);
	});

	it("should say nothing of an initial write that leaves the project file as it was", async () => {
		void serve();
		await settle();
		lifecycle.shutdown();
		await settle();
		await running;
		logService.clear();
		lifecycle = new MockLifecycleService();

		void serve();
		await settle();

		expect(logService.lines).toEqual([
			"intro: rogen serve · default.rogen.json",
		]);
	});

	it("should still say a change that rewrites the project file", async () => {
		void serve();
		await settle();
		logService.clear();

		await memFs.writeFile(
			"/repo/default.rogen.json",
			JSON.stringify({
				sourcePaths: ["src"],
				routes: { "*": "ServerStorage" },
			})
		);
		await settle();

		expect(logService.lines).toEqual([
			expect.stringMatching(
				/^step: \d\d:\d\d:\d\d · default\.rogen\.json changed · reloaded$/
			),
			"success: Wrote default.project.json.",
		]);
	});

	it("should drop the server's banner, since the Serving line says where it listens", async () => {
		void serve();
		await settle();
		logService.clear();

		processes.spawned[0].print(
			[
				"Rojo server listening:",
				"  Address: localhost",
				"  Port:    34872",
				"",
				"Visit http://localhost:34872/ in your browser for more information.",
				"",
			].join("\n")
		);
		await settle();

		expect(logService.lines).toEqual([]);
	});

	it("should say Rojo's warning that the network reaches the server as one warning", async () => {
		void serve([], { address: "0.0.0.0" });
		await settle();
		requests.answer(ROJO_URL, {
			projectName: "repo",
			serverVersion: "7.7.1",
			sessionId: "s1",
		});
		await settle();
		logService.clear();

		processes.spawned[0].print(
			[
				"Rojo server listening:",
				"  Address: \u001b[0m\u001b[1m\u001b[32m0.0.0.0",
				"\u001b[0m  Port:    \u001b[0m\u001b[1m\u001b[32m34872",
				"",
				"\u001b[0m\u001b[1m\u001b[33mWARNING: This server is bound to 0.0.0.0, which is reachable from the network.",
				"The serve API is unauthenticated, so anyone who can reach 0.0.0.0:34872 can read",
				"and modify your project's source.",
				"\u001b[0m",
				"\u001b[0mVisit \u001b[0m\u001b[1m\u001b[32mhttp://0.0.0.0:34872/\u001b[0m in your browser for more information.",
				"",
			].join("\n")
		);
		await settle();

		expect(logService.lines).toEqual([
			"warn: Rojo: This server is bound to 0.0.0.0, which is reachable from the network. The serve API is unauthenticated, so anyone who can reach 0.0.0.0:34872 can read and modify your project's source.",
		]);
	});

	it("should show what the server says as its own lines, besides its banner", async () => {
		void serve();
		await settle();
		requests.answer(ROJO_URL, {
			projectName: "repo",
			serverVersion: "7.7.1",
			sessionId: "s1",
		});
		await settle();

		processes.spawned[0].printError(
			[
				`[ERROR librojo::change_processor] File is not a valid JSON model: ${path.resolve("/repo/src/Bad.model.json")}: JSONC parse error`,
				"        ",
				"        Caused by:",
				"            Expected colon on line 2 column 1",
				`[WARN  librojo::snapshot] Unknown file: ${path.resolve("/repo/src/notes.xyz")}`,
				"",
			].join("\n")
		);
		await settle();

		expect(logService.lines.slice(-2)).toEqual([
			"error: Rojo: File is not a valid JSON model: src/Bad.model.json: JSONC parse error\n  Caused by: Expected colon on line 2 column 1",
			"warn: Rojo: Unknown file: src/notes.xyz",
		]);
	});

	it("should stop the server and exit 0 when asked to shut down", async () => {
		const result = serve();
		await settle();

		lifecycle.shutdown();

		expect((await result).isOk()).toBe(true);
		expect(processes.spawned[0].terminated).toBe(true);
		expect(logService.lines.at(-1)).toBe("outro: Stopped serving.");
	});

	it.each([
		["SIGINT", 130],
		["SIGTERM", 143],
		["SIGHUP", 129],
	] as const)(
		"should exit with 128 plus the number of %s, which is %i, as the shell reports a Rojo that it stopped",
		async (signal, code) => {
			const result = serve();
			await settle();

			lifecycle.shutdown(signal);

			const ended = await result;
			expect(exitCode(ended, lifecycle.signal)).toBe(code);
			expect(logService.lines.at(-1)).toBe("outro: Stopped serving.");
		}
	);

	it.each([
		["the server's exit comes before the signal", true],
		["the signal comes before the server's exit", false],
	] as const)(
		"should exit 130 and print the shutdown line when %s",
		async (_, exitFirst) => {
			const result = serve([], { json: true });
			await settle();

			const interrupt = () =>
				processes.spawned[0].exit({
					code: 130,
					signal: null,
					interrupted: true,
				});
			if (exitFirst) {
				interrupt();
				await jest.advanceTimersByTimeAsync(100);
				lifecycle.shutdown("SIGINT");
			} else {
				lifecycle.shutdown("SIGINT");
				interrupt();
			}

			const ended = await result;
			expect(exitCode(ended, lifecycle.signal)).toBe(130);
			expect(printed().slice(1)).toEqual([
				{
					stopped: {
						config: "default.rogen.json",
						reason: "shutdown",
					},
				},
			]);
		}
	);

	it("should print a failure that came before a signal, then the shutdown, and exit 130", async () => {
		const result = serve();
		await settle();
		const stop = watcher.stop.bind(watcher);
		jest.spyOn(watcher, "stop").mockImplementation(async () => {
			lifecycle.shutdown("SIGINT");
			return stop();
		});

		processes.spawned[0].exit({ code: 3, signal: null });

		const ended = await result;
		expect(exitCode(ended, lifecycle.signal)).toBe(130);
		expect(logService.lines).toContainEqual(
			"diagnosticError: /repo/default.rogen.json - error: Rojo stopped serving repo with exit code 3, without saying why. (serve.serverExited)"
		);
		expect(logService.lines.at(-1)).toBe("outro: Stopped serving.");
	});

	it("should print one stopped line for a server that failed before a signal, and exit 130", async () => {
		const result = serve([], { json: true });
		await settle();
		const stop = watcher.stop.bind(watcher);
		jest.spyOn(watcher, "stop").mockImplementation(async () => {
			lifecycle.shutdown("SIGINT");
			return stop();
		});

		processes.spawned[0].exit({ code: 1, signal: null });

		const ended = await result;
		expect(exitCode(ended, lifecycle.signal)).toBe(130);
		expect(printed().slice(1)).toEqual([
			{
				stopped: {
					config: "default.rogen.json",
					reason: "exited",
					code: 1,
					signal: null,
				},
			},
			{
				diagnostics: [
					expect.objectContaining({ code: "serve.serverExited" }),
				],
			},
		]);
	});

	it("should end as stopped by the signal in text when the server's exit comes first", async () => {
		const result = serve();
		await settle();

		processes.spawned[0].exit({
			code: 130,
			signal: null,
			interrupted: true,
		});
		await jest.advanceTimersByTimeAsync(100);
		lifecycle.shutdown("SIGINT");

		const ended = await result;
		expect(exitCode(ended, lifecycle.signal)).toBe(130);
		expect(logService.lines.at(-1)).toBe("outro: Stopped serving.");
	});

	describe("as the server ends", () => {
		const answer = async (session: string) => {
			requests.answer(ROJO_URL, {
				projectName: "repo",
				serverVersion: "7.7.1",
				sessionId: session,
			});
			await settle();
		};
		const crash = async (index: number) => {
			requests.responses.delete(ROJO_URL);
			processes.spawned[index].exit({ code: 1, signal: null });
			await settle();
		};
		const endings = {
			stopped: {
				end: async () => {
					processes.spawned[0].exit({ code: 0, signal: null });
				},
				code: 0,
				text: [
					"info: Rojo stopped serving default.rogen.json.",
					"outro: Stopped serving.",
				],
				json: [
					{
						stopped: {
							config: "default.rogen.json",
							reason: "exited",
							code: 0,
							signal: null,
						},
					},
				],
			},
			interrupted: {
				end: async () => {
					processes.spawned[0].exit({
						code: 130,
						signal: null,
						interrupted: true,
					});
					await settle();
				},
				code: 0,
				text: ["outro: Stopped serving."],
				json: [
					{
						stopped: {
							config: "default.rogen.json",
							reason: "exited",
							code: 130,
							signal: null,
						},
					},
				],
			},
			failed: {
				end: async () => {
					processes.spawned[0].exit({ code: 3, signal: null });
				},
				code: 1,
				text: [
					"diagnosticError: /repo/default.rogen.json - error: Rojo stopped serving repo with exit code 3, without saying why. (serve.serverExited)",
					"outro: serve failed.",
				],
				json: [
					{
						stopped: {
							config: "default.rogen.json",
							reason: "exited",
							code: 3,
							signal: null,
						},
					},
					{
						diagnostics: [
							expect.objectContaining({
								code: "serve.serverExited",
							}),
						],
					},
				],
			},
			crashed: {
				end: async () => {
					await answer("s1");
					await crash(0);
					await answer("s2");
					await crash(1);
					await crash(2);
				},
				code: 1,
				text: [
					"diagnosticError: /repo/default.rogen.json - error: Rojo crashed again right after a restart, so Rogen stopped serving repo (exit code 1). (rojo.crashed)",
					"outro: serve failed.",
				],
				json: [
					{
						stopped: {
							config: "default.rogen.json",
							reason: "crashed",
							code: 1,
							signal: null,
						},
					},
					{
						diagnostics: [
							expect.objectContaining({ code: "rojo.crashed" }),
						],
					},
				],
			},
			"served-elsewhere": {
				end: async () => {
					processes.running.add(5000);
					await memFs.writeFile(
						...recordFile(
							34872,
							"repo",
							"/repo/default.project.json",
							{ owner: 5000 }
						)
					);
					requests.answer(ROJO_URL, {
						projectName: "repo",
						serverVersion: "7.7.1",
						sessionId: "s1",
					});
					processes.spawned[0].exit({ code: 1, signal: null });
				},
				code: 0,
				text: [
					"info: default.rogen.json is already served by another rogen serve: Rojo 7.7.1 serves a project named repo at localhost:34872 (session s1).",
					"outro: Another rogen serve started serving this project first, so this one stops.",
				],
				json: [
					{
						serving: {
							config: "default.rogen.json",
							version: "7.7.1",
							project: "repo",
							host: "127.0.0.1",
							port: 34872,
							session: "s1",
							reportsConnections: false,
							alreadyRunning: true,
						},
					},
				],
			},
		};
		const end = async (
			kind: keyof typeof endings,
			options: CommandLine["options"]
		) => {
			const result = serve([], options);
			await settle();
			await endings[kind].end();
			const ended = await result;
			return exitCode(ended, lifecycle.signal);
		};

		describe.each(Object.keys(endings) as (keyof typeof endings)[])(
			"when it ends as %s",
			(kind) => {
				const { code, text, json } = endings[kind];

				it("should say so in text", async () => {
					expect(await end(kind, {})).toBe(code);
					expect(logService.lines.slice(-text.length)).toEqual(text);
				});

				it("should print the same as JSON lines", async () => {
					expect(await end(kind, { json: true })).toBe(code);
					expect(printed().slice(-json.length)).toEqual(json);
				});
			}
		);
	});

	it("should exit 130 for a SIGINT that comes while it prepares", async () => {
		const result = serve();
		lifecycle.shutdown("SIGINT");

		const ended = await result;
		expect(exitCode(ended, lifecycle.signal)).toBe(130);
		expect(processes.spawned).toEqual([]);
	});

	it("should start nothing when asked to shut down while it prepares", async () => {
		const result = serve();
		lifecycle.shutdown();

		expect((await result).isOk()).toBe(true);
		expect(processes.spawned).toEqual([]);
		expect(await memFs.exists("/repo/default.project.json")).toBe(false);
	});

	it("should exit 1 when the server stops on its own with an error", async () => {
		const result = serve();
		await settle();

		processes.spawned[0].exit({ code: 3, signal: null });
		const error = await failureOf(result);

		expect(error).toBeInstanceOf(ReportedError);
		expect(exitCodeOf(error)).toBe(1);
		expect(logService.lines.slice(-2)).toEqual([
			"diagnosticError: /repo/default.rogen.json - error: Rojo stopped serving repo with exit code 3, without saying why. (serve.serverExited)",
			"outro: serve failed.",
		]);
	});

	it("should start nothing and exit 0 when another serve already serves the project", async () => {
		await memFs.createDirectory("/repo/.git");
		const old = "<!-- rogen -->\n## Rogen\n\nOld.\n<!-- /rogen -->\n";
		await memFs.writeFile("/repo/AGENTS.md", old);
		processes.running.add(5000);
		await memFs.writeFile(
			...recordFile(34872, "repo", "/repo/default.project.json", {
				owner: 5000,
			})
		);
		requests.answer(ROJO_URL, {
			projectName: "repo",
			serverVersion: "7.7.1",
			sessionId: "s1",
		});

		const result = await serve();

		expect(result.isOk()).toBe(true);
		expect(processes.spawned).toEqual([]);
		expect(await memFs.exists("/repo/default.project.json")).toBe(false);
		expect(await memFs.readFile("/repo/AGENTS.md")).toBe(old);
		expect(logService.lines).toEqual([
			"intro: rogen serve · default.rogen.json",
			"info: default.rogen.json is already served by another rogen serve: Rojo 7.7.1 serves a project named repo at localhost:34872 (session s1).",
			"outro: Nothing to start: another rogen serve already serves this project, so nothing is written or watched here.",
		]);
	});

	it("should exit 0 and name the server when another serve started one for the project first", async () => {
		const result = serve([], { json: true });
		await settle();
		processes.running.add(5000);
		await memFs.writeFile(
			...recordFile(34872, "repo", "/repo/default.project.json", {
				owner: 5000,
			})
		);
		requests.answer(ROJO_URL, {
			projectName: "repo",
			serverVersion: "7.7.1",
			sessionId: "s1",
		});

		processes.spawned[0].print("[ERROR librojo] Address already in use");
		processes.spawned[0].exit({ code: 1, signal: null });

		expect((await result).isOk()).toBe(true);
		expect(printed().slice(1)).toEqual([
			{
				serving: {
					config: "default.rogen.json",
					version: "7.7.1",
					project: "repo",
					host: "127.0.0.1",
					port: 34872,
					session: "s1",
					reportsConnections: false,
					alreadyRunning: true,
				},
			},
		]);
	});

	it("should say in text that another serve started serving the project first", async () => {
		const result = serve();
		await settle();
		processes.running.add(5000);
		await memFs.writeFile(
			...recordFile(34872, "repo", "/repo/default.project.json", {
				owner: 5000,
			})
		);
		requests.answer(ROJO_URL, {
			projectName: "repo",
			serverVersion: "7.7.1",
			sessionId: "s1",
		});

		processes.spawned[0].exit({ code: 1, signal: null });

		expect((await result).isOk()).toBe(true);
		expect(logService.lines.slice(-2)).toEqual([
			"info: default.rogen.json is already served by another rogen serve: Rojo 7.7.1 serves a project named repo at localhost:34872 (session s1).",
			"outro: Another rogen serve started serving this project first, so this one stops.",
		]);
	});

	describe("when a serve that ended left its server running", () => {
		beforeEach(async () => {
			await memFs.writeFile(
				...recordFile(34872, "repo", "/repo/default.project.json", {
					owner: 5000,
					pid: 5001,
				})
			);
			requests.answer(ROJO_URL, {
				projectName: "repo",
				serverVersion: "7.7.1",
				sessionId: "s1",
			});
			processes.running.add(5001);
		});

		it("should say as its own line that it ended that server", async () => {
			void serve();
			await settle();

			expect(logService.lines).toContain(
				"info: Ended the Rojo (process 5001) that a rogen serve (process 5000) left running when it stopped without ending it."
			);
		});

		it("should print it as an orphan line with --json", async () => {
			void serve([], { json: true });
			await settle();

			expect(printed()).toContainEqual({
				orphan: {
					config: "default.rogen.json",
					pid: 5001,
					owner: 5000,
					ended: true,
				},
			});
			expect(printed().some((line) => "output" in line)).toBe(false);
		});
	});

	it("should print one JSON object per line", async () => {
		void serve([], { json: true });
		await settle();
		requests.answer(ROJO_URL, {
			projectName: "repo",
			serverVersion: "7.7.1",
			sessionId: "s1",
		});
		await settle();

		expect(printed()).toEqual([
			{
				write: {
					config: "default.rogen.json",
					projectFile: "/repo/default.project.json",
					outcome: "wrote",
					diagnostics: [],
				},
			},
			{
				serving: {
					config: "default.rogen.json",
					version: "7.7.1",
					project: "repo",
					host: "127.0.0.1",
					port: 34872,
					session: "s1",
					reportsConnections: true,
				},
			},
		]);
		expect(
			logService.entries.filter(({ kind }) => kind !== "result")
		).toEqual([]);
	});

	describe("as Studio connects", () => {
		const websocket = (what: string) =>
			`[DEBUG librojo::web::api] WebSocket subscription ${what}\n`;
		const answered = async (options: CommandLine["options"] = {}) => {
			void serve([], options);
			await settle();
			requests.answer(ROJO_URL, {
				projectName: "repo",
				serverVersion: "7.7.1",
				sessionId: "s1",
			});
			await settle();
		};

		it("should say when Studio connects and leaves", async () => {
			await answered();

			processes.spawned[0].print(websocket("established for session s1"));
			await settle();
			processes.spawned[0].print(websocket("established for session s2"));
			await settle();
			processes.spawned[0].print(websocket("closed by client"));
			await settle();
			processes.spawned[0].print(websocket("closed by client"));
			await settle();

			expect(
				logService.lines.filter((line) =>
					line.startsWith("info: Studio")
				)
			).toEqual([
				"info: Studio connected to default.rogen.json.",
				"info: Studio connected to default.rogen.json (2 connected).",
				"info: Studio disconnected from default.rogen.json, 1 still connected.",
				"info: Studio disconnected from default.rogen.json.",
			]);
		});

		it("should print each connection as a JSON line, with how many are connected", async () => {
			await answered({ json: true });

			processes.spawned[0].print(websocket("established for session s1"));
			await settle();
			processes.spawned[0].print(websocket("closed by client"));
			await settle();

			expect(printed().slice(2)).toEqual([
				{
					connected: {
						config: "default.rogen.json",
						project: "repo",
						port: 34872,
						clients: 1,
					},
				},
				{
					disconnected: {
						config: "default.rogen.json",
						project: "repo",
						port: 34872,
						clients: 0,
					},
				},
			]);
		});

		it("should say on the serving line that this serve reports connections", async () => {
			await answered({ json: true });

			expect(printed()[1].serving).toMatchObject({
				reportsConnections: true,
			});
		});
	});

	it("should print what the server says as JSON lines, without what Rogen drops", async () => {
		void serve([], { json: true });
		await settle();
		requests.answer(ROJO_URL, {
			projectName: "repo",
			serverVersion: "7.7.1",
			sessionId: "s1",
		});
		await settle();

		processes.spawned[0].print(
			"[INFO  librojo] Listening\n[ERROR librojo] It broke\n"
		);
		await settle();

		expect(printed().filter((line) => "output" in line)).toHaveLength(1);
		expect(printed().at(-1)).toEqual({
			output: {
				config: "default.rogen.json",
				severity: "error",
				message: "It broke",
			},
		});
	});

	it("should end the JSON lines with each server stopped on shutdown", async () => {
		const result = serve([], { json: true });
		await settle();

		lifecycle.shutdown();
		await result;

		expect(printed().at(-1)).toEqual({
			stopped: { config: "default.rogen.json", reason: "shutdown" },
		});
	});

	describe("as the config changes", () => {
		const writeConfig = async (servePort: number) => {
			await memFs.writeFile(
				"/repo/default.rogen.json",
				JSON.stringify({
					servePort,
					sourcePaths: ["src"],
					routes: { "*": "ReplicatedStorage" },
				})
			);
			await settle();
		};

		it("should report a port another server holds and go on serving where it is", async () => {
			void serve();
			await settle();
			requests.answer("http://127.0.0.1:34900/api/rojo", {
				projectName: "Other",
				serverVersion: "7.7.1",
			});

			await writeConfig(34900);

			expect(
				logService.lines.some((line) =>
					line.includes("serve.portTaken")
				)
			).toBe(true);
			expect(
				processes.spawned.map(({ terminated }) => terminated)
			).toEqual([false]);
			expect(
				logService.lines.some((line) => line.startsWith("outro:"))
			).toBe(false);
		});

		it("should say a server stopped because its config is gone", async () => {
			const result = serve([], { json: true });
			await settle();

			await memFs.delete("/repo/default.rogen.json");
			await settle();
			lifecycle.shutdown();
			await result;

			expect(
				printed()
					.filter((line) => "stopped" in line)
					.map(({ stopped }) => stopped)
			).toEqual([{ config: "default.rogen.json", reason: "removed" }]);
		});

		it("should say a server moved when its config gives it another port", async () => {
			void serve();
			await settle();

			await writeConfig(34901);

			expect(logService.lines).toContainEqual(
				"info: Stopped serving default.rogen.json at localhost:34872: its address changed."
			);
			expect(processes.spawned.map(({ args }) => args)).toEqual([
				["serve", "default.project.json", "--port", "34872"],
				["serve", "default.project.json", "--port", "34901"],
			]);
		});

		it("should start a server again on its address when its config stops ignoring a path", async () => {
			const withIgnores = (globIgnorePaths: string[]) =>
				memFs.writeFile(
					"/repo/default.rogen.json",
					JSON.stringify({
						globIgnorePaths,
						sourcePaths: ["src"],
						routes: { "*": "ReplicatedStorage" },
					})
				);
			await withIgnores(["src/A.luau"]);
			void serve();
			await settle();

			await withIgnores([]);
			await settle();

			expect(logService.lines).toContainEqual(
				"info: Stopped serving default.rogen.json: it no longer ignores a path, which Rojo only drops on a restart."
			);
			expect(processes.spawned.map(({ args }) => args)).toEqual([
				["serve", "default.project.json", "--port", "34872"],
				["serve", "default.project.json", "--port", "34872"],
			]);
		});

		it("should end the JSON lines with the server running at shutdown, one moved while serving included", async () => {
			void serve([], { json: true });
			await settle();
			await writeConfig(34901);

			lifecycle.shutdown();
			await running;

			expect(
				printed()
					.filter((line) => "stopped" in line)
					.map(({ stopped }) => [stopped.config, stopped.reason])
			).toEqual([
				["default.rogen.json", "moved"],
				["default.rogen.json", "shutdown"],
			]);
		});

		it("should print a refusal as a JSON line of its own", async () => {
			void serve([], { json: true });
			await settle();
			requests.answer("http://127.0.0.1:34900/api/rojo", {
				projectName: "Other",
				serverVersion: "7.7.1",
			});

			await writeConfig(34900);

			expect(printed().at(-1)).toEqual({
				refused: {
					config: "default.rogen.json",
					diagnostics: [
						expect.objectContaining({ code: "serve.portTaken" }),
					],
				},
			});
		});
	});

	it("should print a config that broke while serving as a notice line", async () => {
		void serve([], { json: true });
		await settle();

		await memFs.writeFile(
			"/repo/default.rogen.json",
			'{"extends": "base"}'
		);
		await settle();

		expect(printed()).toContainEqual({
			notice: expect.objectContaining({
				kind: "broken",
				config: "default.rogen.json",
				keptLastValid: true,
				diagnostics: [expect.objectContaining({ severity: "error" })],
			}),
		});
	});

	it("should say that rogen serve only starts Rojo when only Argon is pinned, and fail", async () => {
		await memFs.writeFile(
			"/repo/rokit.toml",
			'[tools]\nargon = "argon-rbx/argon@2.0.0"\n'
		);
		processes.installed.clear();

		const error = await failureOf(serve());

		expect(error).toMatchObject({
			diagnostics: [
				expect.objectContaining({
					code: "rojo.notFound",
					message: expect.stringContaining(
						"Argon is pinned, but rogen serve starts only Rojo. Run 'rogen write --watch' and 'argon serve'."
					),
				}),
			],
		});
		expect(exitCodeOf(error)).toBe(1);
	});

	it("should leave a failure before it served to be reported", async () => {
		processes.installed.clear();

		const error = await failureOf(serve([], { json: true }));

		expect(error).toMatchObject({
			diagnostics: [
				expect.objectContaining({ code: "rojo.notInstalled" }),
			],
		});
		expect(exitCodeOf(error)).toBe(1);
		expect(printed()).toEqual([]);
	});

	it("should say why when the watch can't start, before it fails", async () => {
		jest.spyOn(watcher, "watch").mockRejectedValue(new Error("no access"));

		const error = await failureOf(serve());

		expect(error).toBeInstanceOf(ReportedError);
		expect(logService.texts("error")).toEqual(["no access"]);
	});

	it.each([
		["in text", {}],
		["as JSON", { json: true }],
	] as const)(
		"should say once %s why it fails when checking the first write throws",
		async (_, options) => {
			jest.spyOn(
				RojoCompatibility.prototype,
				"problemsIn"
			).mockRejectedValue(new Error("no rojo here"));

			const error = await failureOf(serve([], options));

			expect(exitCodeOf(error)).toBe(1);
			expect(processes.spawned).toEqual([]);
			expect(
				logService.lines.filter((line) => line.includes("no rojo here"))
			).toHaveLength(1);
		}
	);

	it("should print the reason once as JSON when the watch can't start", async () => {
		jest.spyOn(watcher, "watch").mockRejectedValue(new Error("no access"));

		await failureOf(serve([], { json: true }));

		expect(
			printed().filter((line) =>
				(line.error as { message?: string })?.message?.startsWith(
					"no access"
				)
			)
		).toHaveLength(1);
	});

	it("should print a stop as JSON, then the failure", async () => {
		const result = serve([], { json: true });
		await settle();

		processes.spawned[0].exit({ code: 1, signal: null });
		await result;

		expect(printed().slice(1)).toEqual([
			{
				stopped: {
					config: "default.rogen.json",
					reason: "exited",
					code: 1,
					signal: null,
				},
			},
			{
				diagnostics: [
					expect.objectContaining({ code: "serve.serverExited" }),
				],
			},
		]);
	});

	describe("when Rojo crashes", () => {
		const crashText =
			"[ERROR rojo] Rojo crashed! You are running Rojo 7.7.1.\n[ERROR rojo] Details: it broke\n";
		const answer = async (session: string) => {
			requests.answer(ROJO_URL, {
				projectName: "repo",
				serverVersion: "7.7.1",
				sessionId: session,
			});
			await settle();
		};
		const crash = async (index: number) => {
			requests.responses.delete(ROJO_URL);
			processes.spawned[index].printError(crashText);
			processes.spawned[index].exit({ code: 1, signal: null });
			await settle();
		};

		it("should restart it, say to press Connect, and keep serving", async () => {
			void serve();
			await settle();
			await answer("s1");

			await crash(0);
			await answer("s2");

			expect(processes.spawned).toHaveLength(2);
			expect(logService.lines.slice(-1)).toEqual([
				"info: Rojo crashed, so Rogen restarted it on localhost:34872.\n  In Studio, press Connect in the Rojo plugin.",
			]);
			expect(logService.lines.join("\n")).not.toContain("error");
		});

		it("should print Rojo's crash text and exit 1 when Rogen gives up on Rojo", async () => {
			const result = serve();
			await settle();
			await answer("s1");
			await crash(0);

			await crash(1);
			const error = await failureOf(result);

			expect(exitCodeOf(error)).toBe(1);
			expect(logService.lines.slice(-2)).toEqual([
				[
					"diagnosticError: /repo/default.rogen.json - error: Rojo crashed again right after a restart, so Rogen stopped serving repo: (rojo.crashed)",
					"  Rojo crashed! You are running Rojo 7.7.1.",
					"  Details: it broke",
				].join("\n"),
				"outro: serve failed.",
			]);
		});

		it("should report the write it does before the restart", async () => {
			void serve([], { json: true });
			await settle();
			await answer("s1");

			await memFs.delete("/repo/src/A.luau");
			await crash(0);
			await answer("s2");

			expect(printed().slice(2)).toEqual([
				{ write: expect.objectContaining({ outcome: "wrote" }) },
				{ write: expect.objectContaining({ outcome: "unchanged" }) },
				{ restarted: expect.objectContaining({ session: "s2" }) },
			]);
		});

		it("should print the restart and the giving up as JSON lines", async () => {
			const result = serve([], { json: true });
			await settle();
			await answer("s1");
			await crash(0);
			await answer("s2");
			await crash(1);

			await crash(2);
			await result;

			expect(
				printed()
					.slice(2)
					.filter((line) => !("write" in line))
			).toEqual([
				{
					restarted: {
						config: "default.rogen.json",
						version: "7.7.1",
						project: "repo",
						host: "127.0.0.1",
						port: 34872,
						session: "s2",
						code: 1,
					},
				},
				{
					stopped: {
						config: "default.rogen.json",
						reason: "crashed",
						code: 1,
						signal: null,
					},
				},
				{
					diagnostics: [
						expect.objectContaining({
							code: "rojo.crashed",
							details: [
								"Rojo crashed! You are running Rojo 7.7.1.",
								"Details: it broke",
							],
						}),
					],
				},
			]);
		});
	});

	it("should pass --address, --port and --allowed-hosts to the server", async () => {
		void serve([], {
			address: "0.0.0.0",
			port: "40000",
			"allowed-hosts": ["studio.local", "pc.lan"],
		});
		await settle();

		expect(processes.spawned[0].args).toEqual([
			"serve",
			"default.project.json",
			"--address=0.0.0.0",
			"--port=40000",
			"--allowed-hosts=studio.local",
			"--allowed-hosts=pc.lan",
		]);
	});

	it("should refuse a second project, as Rojo's serve does, starting none", async () => {
		await memFs.writeFile(
			"/repo/lobby/default.rogen.json",
			JSON.stringify({
				sourcePaths: ["../src"],
				routes: { "*": "Workspace" },
			})
		);

		const error = await failureOf(serve([".", "lobby"]));

		expect(error.message).toContain("'lobby' is a second");
		expect(processes.spawned).toEqual([]);
	});

	it("should serve the named project, and write only that one", async () => {
		await memFs.writeFile(
			"/repo/lobby/default.rogen.json",
			JSON.stringify({
				sourcePaths: ["../src"],
				routes: { "*": "Workspace" },
			})
		);

		void serve(["lobby"]);
		await settle();

		expect(processes.spawned[0].args).toEqual([
			"serve",
			"lobby/default.project.json",
			"--port",
			"34872",
		]);
		expect(await memFs.exists("/repo/lobby/default.project.json")).toBe(
			true
		);
		expect(await memFs.exists("/repo/default.project.json")).toBe(false);
		expect(logService.lines[0]).toEqual(
			"intro: rogen serve · lobby/default.rogen.json"
		);
	});

	it("should serve a second place on its own port from a second serve", async () => {
		await memFs.writeFile(
			"/repo/lobby/default.rogen.json",
			JSON.stringify({
				servePort: 40001,
				sourcePaths: ["../src"],
				routes: { "*": "Workspace" },
			})
		);

		void serve([]);
		await settle();
		void serve(["lobby"], { json: true });
		await settle();

		expect(processes.spawned.map(({ args }) => args)).toEqual([
			["serve", "default.project.json", "--port", "34872"],
			["serve", "lobby/default.project.json", "--port", "40001"],
		]);
	});

	const clashing = async () => {
		await memFs.writeFile(
			"/repo/default.rogen.json",
			JSON.stringify({
				sourcePaths: ["src"],
				routes: {
					server: "ServerScriptService",
					client: "StarterPlayer/StarterPlayerScripts",
				},
			})
		);
		await memFs.writeFile("/repo/src/X/@server", "");
		await memFs.writeFile("/repo/src/X/@client", "");
	};

	it("should print the write's errors once, start nothing and keep watching when the first write fails", async () => {
		await clashing();

		const result = serve();
		await settle();

		expect(processes.spawned).toEqual([]);
		expect(
			logService.lines.filter((line) =>
				line.includes("route.markerClash")
			)
		).toHaveLength(1);
		expect(logService.lines.at(-1)).not.toMatch(/^outro/);

		lifecycle.shutdown();
		expect((await result).isOk()).toBe(true);
	});

	it("should exit 1 at once, starting nothing, when the config does not load", async () => {
		await memFs.writeFile("/repo/default.rogen.json", "{ nope");

		const error = await failureOf(serve());

		expect(exitCodeOf(error)).toBe(1);
		expect(processes.spawned).toEqual([]);
	});

	it("should serve once a later write succeeds", async () => {
		await clashing();
		void serve();
		await settle();

		await memFs.delete("/repo/src/X/@client");
		await settle();
		requests.answer(ROJO_URL, {
			projectName: "repo",
			serverVersion: "7.7.1",
			sessionId: "s1",
		});
		await settle();

		expect(processes.spawned).toHaveLength(1);
		expect(logService.lines.at(-1)).toBe(
			"success: Serving repo at localhost:34872 · http://localhost:34872/\n  In Studio, press Connect in the Rojo plugin."
		);
	});

	it("should exit 1, starting nothing, when a write throws after a failed first write", async () => {
		await clashing();
		const result = serve();
		await settle();
		jest.spyOn(CoreWriteService.prototype, "rewrite").mockRejectedValue(
			new Error("disk on fire")
		);
		jest.spyOn(CoreWriteService.prototype, "recheck").mockRejectedValue(
			new Error("disk on fire")
		);

		await memFs.delete("/repo/src/X/@client");
		await settle();

		const error = await failureOf(result);
		expect(exitCodeOf(error)).toBe(1);
		expect(processes.spawned).toEqual([]);
		expect(logService.texts("error").at(-1)).toBe("disk on fire");
		expect(logService.lines.at(-1)).toBe("outro: serve failed.");
	});

	it("should refuse a Rojo that can't serve the file and exit 1 once a failed first write is fixed", async () => {
		processes.outputs.set("/bin/rojo", {
			code: 0,
			stdout: "Rojo 7.4.4",
			stderr: "",
		});
		await clashing();
		await memFs.writeFile(
			"/repo/default.rogen.json",
			JSON.stringify({
				sourcePaths: ["src"],
				routes: {
					server: "ServerScriptService",
					client: "StarterPlayer/StarterPlayerScripts",
				},
				syncRules: [{ pattern: "*.md", use: "text" }],
			})
		);
		const result = serve();
		await settle();

		await memFs.delete("/repo/src/X/@client");
		await settle();

		const error = await failureOf(result);
		expect(exitCodeOf(error)).toBe(1);
		expect(processes.spawned).toEqual([]);
		expect(
			logService.lines.filter((line) =>
				line.includes("rojo.syncRulesUnsupported")
			)
		).toHaveLength(1);
	});

	it("should print the write's errors once as JSON lines and wait for a fix when the first write fails", async () => {
		await clashing();

		void serve([], { json: true });
		await settle();

		expect(processes.spawned).toEqual([]);
		expect(
			printed().filter((line) =>
				JSON.stringify(line).includes("route.markerClash")
			)
		).toHaveLength(1);
		expect(printed().some((line) => "serving" in line)).toBe(false);
	});
});
