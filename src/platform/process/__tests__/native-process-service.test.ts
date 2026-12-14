import { jest } from "@jest/globals";
import * as childProcess from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { pathToFileURL } from "url";
import { ProcessExit } from "../process-service.js";
import { keeperScript } from "../keeper-script.js";
import {
	NativeProcessService,
	isSingleFile,
	keeperArgs,
	launch,
} from "../native-process-service.js";

const node = process.execPath;

describe("NativeProcessService", () => {
	let dir: string;
	let service: NativeProcessService;

	beforeEach(() => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), "rogen-process-"));
		service = new NativeProcessService({
			...process.env,
			PATH: [path.dirname(node), dir].join(path.delimiter),
		});
	});

	afterEach(() => {
		fs.rmSync(dir, { recursive: true, force: true });
	});

	describe("which", () => {
		it("should find a command on the PATH", async () => {
			const found = await service.which(path.basename(node, ".exe"));

			expect(found?.toLowerCase()).toBe(node.toLowerCase());
		});

		it("should answer undefined for a command that isn't on the PATH", async () => {
			expect(await service.which("rogen-no-such-tool")).toBeUndefined();
		});

		it("should skip a file that isn't executable", async () => {
			if (process.platform === "win32") return;
			fs.writeFileSync(path.join(dir, "plain"), "");

			expect(await service.which("plain")).toBeUndefined();
		});

		it("should skip a folder named as the command", async () => {
			fs.mkdirSync(path.join(dir, "tool"));

			expect(await service.which("tool")).toBeUndefined();
		});

		it("should read the PATH that Windows spells Path", async () => {
			if (process.platform === "win32") return;
			fs.writeFileSync(path.join(dir, "tool"), "", { mode: 0o755 });
			const spelled = new NativeProcessService({ Path: dir });

			expect(await spelled.which("tool")).toBe(path.join(dir, "tool"));
		});

		it("should find nothing without a PATH", async () => {
			expect(
				await new NativeProcessService({}).which("node")
			).toBeUndefined();
		});
	});

	describe("terminateTree", () => {
		const pid = 424242;
		let signals: (string | number | undefined)[];
		let alive: (signal: string | number | undefined) => boolean;

		beforeEach(() => {
			if (process.platform === "win32") return;
			signals = [];
			jest.useFakeTimers();
			jest.spyOn(process, "kill").mockImplementation((target, signal) => {
				if (target !== -pid) throw new Error("not this test's process");
				if (signal === 0) {
					if (alive(signals[signals.length - 1])) return true;
					throw Object.assign(new Error("ESRCH"), { code: "ESRCH" });
				}
				signals.push(signal);
				return true;
			});
		});

		afterEach(() => {
			jest.useRealTimers();
			jest.restoreAllMocks();
		});

		it("should kill a process group that outlives its grace period", async () => {
			if (process.platform === "win32") return;
			alive = (last) => last !== "SIGKILL";

			const done = service.terminateTree(pid);
			await jest.advanceTimersByTimeAsync(5_000);
			await done;

			expect(signals).toEqual(["SIGTERM", "SIGKILL"]);
		});

		it("should give up on a process group that outlives being killed", async () => {
			if (process.platform === "win32") return;
			alive = () => true;

			const done = service.terminateTree(pid);
			await jest.advanceTimersByTimeAsync(7_000);
			await done;

			expect(signals).toEqual(["SIGTERM", "SIGKILL"]);
		});

		it("should do nothing more for a process that is already gone", async () => {
			if (process.platform === "win32") return;
			alive = () => false;
			jest.mocked(process.kill).mockImplementation(() => {
				throw Object.assign(new Error("ESRCH"), { code: "ESRCH" });
			});

			await expect(service.terminateTree(pid)).resolves.toBeUndefined();
		});
	});

	describe("exec", () => {
		it("should capture what the process prints and its exit code", async () => {
			const result = await service.exec(
				node,
				[
					"-e",
					"console.log('out'); console.error('err'); process.exit(3)",
				],
				{ cwd: dir, timeout: 10_000 }
			);

			expect(result.unwrap()).toEqual({
				code: 3,
				stdout: "out\n",
				stderr: "err\n",
			});
		});

		it("should pass on each line the process prints on stderr as it prints it", async () => {
			const lines: string[] = [];

			await service.exec(
				node,
				[
					"-e",
					"process.stderr.write('one\\ntw'); setTimeout(() => process.stderr.write('o\\nthree'), 50)",
				],
				{
					cwd: dir,
					timeout: 10_000,
					onStderrLine: (line) => lines.push(line),
				}
			);

			expect(lines).toEqual(["one", "two", "three"]);
		});

		it("should run in the given directory", async () => {
			const result = await service.exec(
				node,
				["-e", "console.log(process.cwd())"],
				{ cwd: dir, timeout: 10_000 }
			);

			expect(fs.realpathSync(result.unwrap().stdout.trim())).toBe(
				fs.realpathSync(dir)
			);
		});

		it("should fail when the file doesn't exist", async () => {
			const result = await service.exec(path.join(dir, "missing"), [], {
				cwd: dir,
				timeout: 10_000,
			});

			expect(result.isErr()).toBe(true);
		});

		it("should fail when the process outlives the timeout", async () => {
			const result = await service.exec(
				node,
				["-e", "setTimeout(() => {}, 60_000)"],
				{ cwd: dir, timeout: 200 }
			);

			expect(result.isErr()).toBe(true);
		});

		it("should say which signal ended a process nobody asked to stop", async () => {
			if (process.platform === "win32") return;

			const result = await service.exec(
				node,
				["-e", "process.kill(process.pid, 'SIGKILL')"],
				{ cwd: dir, timeout: 10_000 }
			);

			expect(result.isErr() && result.error.message).toBe(
				"was ended by SIGKILL"
			);
		});

		describe("a process that started another", () => {
			const parent =
				"const grandchild = require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60_000)'], { stdio: 'ignore' }); require('fs').writeFileSync(process.argv[1], String(grandchild.pid)); setTimeout(() => {}, 60_000)";

			const grandchildOf = async (file: string): Promise<number> => {
				for (;;) {
					try {
						const pid = Number(fs.readFileSync(file, "utf8"));
						if (pid > 0) return pid;
					} catch {
						// not written yet
					}
					await new Promise((resolve) => setTimeout(resolve, 20));
				}
			};

			const gone = async (pid: number): Promise<boolean> => {
				for (let tries = 0; tries < 50; tries++) {
					try {
						process.kill(pid, 0);
					} catch {
						return true;
					}
					await new Promise((resolve) => setTimeout(resolve, 20));
				}
				return false;
			};

			it("should end what it started when the signal aborts", async () => {
				if (process.platform === "win32") return;
				const file = path.join(dir, "pid");
				const controller = new AbortController();
				const done = service.exec(node, ["-e", parent, file], {
					cwd: dir,
					timeout: 60_000,
					signal: controller.signal,
				});
				const pid = await grandchildOf(file);

				controller.abort();
				const result = await done;

				expect(result.isErr()).toBe(true);
				expect(await gone(pid)).toBe(true);
			});

			it("should end what it started when everything running is killed", async () => {
				if (process.platform === "win32") return;
				const file = path.join(dir, "pid");
				const changes: boolean[] = [];
				service.onDidChangeRunning((running) => changes.push(running));
				const done = service.exec(node, ["-e", parent, file], {
					cwd: dir,
					timeout: 60_000,
				});
				const pid = await grandchildOf(file);

				service.killAll();
				const result = await done;

				expect(result.isErr()).toBe(true);
				expect(await gone(pid)).toBe(true);
				expect(changes).toEqual([true, false]);
			});

			it("should not fail to kill a process that could not start", async () => {
				const done = service.exec(path.join(dir, "missing"), [], {
					cwd: dir,
					timeout: 10_000,
				});

				service.killAll();

				expect((await done).isErr()).toBe(true);
			});

			it("should end what it started when the timeout passes", async () => {
				if (process.platform === "win32") return;
				const file = path.join(dir, "pid");

				const result = await service.exec(node, ["-e", parent, file], {
					cwd: dir,
					timeout: 1_000,
				});

				expect(result.isErr()).toBe(true);
				expect(await gone(await grandchildOf(file))).toBe(true);
			});

			it("should leave what a finished process started running when the timeout passes", async () => {
				if (process.platform === "win32") return;
				const file = path.join(dir, "pid");
				const opener =
					"const browser = require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60_000)'], { stdio: 'inherit', detached: false }); require('fs').writeFileSync(process.argv[1], String(browser.pid)); process.exit(0)";

				const result = await service.exec(node, ["-e", opener, file], {
					cwd: dir,
					timeout: 1_000,
				});
				const pid = await grandchildOf(file);

				try {
					expect(result.isOk() && result.value.code).toBe(0);
					expect(await gone(pid)).toBe(false);
				} finally {
					process.kill(pid);
				}
			});

			it("should fail a process it ended even when the process exits with a code", async () => {
				if (process.platform === "win32") return;
				const result = await service.exec(
					node,
					[
						"-e",
						"process.on('SIGTERM', () => process.exit(1)); setInterval(() => {}, 1000)",
					],
					{ cwd: dir, timeout: 1_000 }
				);

				expect(result.isErr() && result.error.message).toBe(
					"did not finish in 1 s"
				);
			});

			it("should kill what ignores the request to end once the grace period is over", async () => {
				if (process.platform === "win32") return;
				const file = path.join(dir, "ready");
				jest.useFakeTimers({
					doNotFake: ["setImmediate", "nextTick", "queueMicrotask"],
				});
				try {
					const done = service.exec(
						node,
						[
							"-e",
							"process.on('SIGTERM', () => {}); require('fs').writeFileSync(process.argv[1], 'x'); setInterval(() => {}, 1000)",
							file,
						],
						{ cwd: dir, timeout: 1_000 }
					);
					while (!fs.existsSync(file))
						await new Promise((resolve) => setImmediate(resolve));

					await jest.advanceTimersByTimeAsync(1_000);
					await jest.advanceTimersByTimeAsync(5_000);
					const result = await done;

					expect(result.isErr() && result.error.message).toBe(
						"did not finish in 1 s"
					);
				} finally {
					jest.useRealTimers();
				}
			});

			it("should fail a file that can't start even when the signal has aborted", async () => {
				const result = await service.exec(
					path.join(dir, "missing"),
					[],
					{
						cwd: dir,
						timeout: 60_000,
						signal: AbortSignal.abort(),
					}
				);

				expect(result.isErr()).toBe(true);
			});

			it("should end at once when the signal has aborted already", async () => {
				const result = await service.exec(
					node,
					["-e", "setTimeout(() => {}, 60_000)"],
					{
						cwd: dir,
						timeout: 60_000,
						signal: AbortSignal.abort(),
					}
				);

				expect(result.isErr()).toBe(true);
			});
		});
	});

	describe("spawn", () => {
		const exitOf = (child: ReturnType<NativeProcessService["spawn"]>) =>
			new Promise<ProcessExit>((resolve) => child.onDidExit(resolve));
		const pidOf = async (
			child: ReturnType<NativeProcessService["spawn"]>
		): Promise<number> => {
			while (child.pid === undefined)
				await new Promise((resolve) => setTimeout(resolve, 10));
			return child.pid;
		};

		it("should report the exit code of a process that ends", async () => {
			const child = service.spawn(node, ["-e", "process.exit(4)"], {
				cwd: dir,
			});

			expect(await exitOf(child)).toEqual({ code: 4, signal: null });
			child[Symbol.dispose]();
		});

		it.each([
			["is not set", {}, "unset+added"],
			["is set", { ROGEN_PROBE: "mine" }, "mine+added"],
		])(
			"should give the child the variable as derived from what it inherits, when it %s",
			async (_, env, expected) => {
				const owned = new NativeProcessService({
					...process.env,
					PATH: [path.dirname(node), dir].join(path.delimiter),
					...env,
				});
				const child = owned.spawn(
					node,
					["-e", "console.log(process.env.ROGEN_PROBE)"],
					{
						cwd: dir,
						env: {
							ROGEN_PROBE: (inherited) =>
								`${inherited ?? "unset"}+added`,
						},
					}
				);
				let output = "";
				child.onDidOutput(({ line }) => (output += line));

				await exitOf(child);

				expect(output.trim()).toBe(expected);
				child[Symbol.dispose]();
			}
		);

		it("should not take a signal from outside for the interruption of this process", async () => {
			if (process.platform === "win32") return;
			const child = service.spawn(
				node,
				["-e", "process.kill(process.pid, 'SIGTERM')"],
				{ cwd: dir }
			);

			expect(await exitOf(child)).toEqual({
				code: null,
				signal: "SIGTERM",
			});
			child[Symbol.dispose]();
		});

		it("should end a running process on terminate", async () => {
			const child = service.spawn(
				node,
				["-e", "setTimeout(() => {}, 60_000)"],
				{ cwd: dir }
			);
			const exited = exitOf(child);

			const exit = await child.terminate();

			expect(
				process.platform === "win32"
					? exit.code !== null
					: exit.code === 0 || exit.signal !== null
			).toBe(true);
			expect(await exited).toEqual(exit);
			expect(await child.terminate()).toEqual(exit);
			child[Symbol.dispose]();
		});

		it("should end a process the process started, with it", async () => {
			const child = service.spawn(
				node,
				[
					"-e",
					"const grandchild = require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60_000)'], { stdio: 'ignore' }); console.log(grandchild.pid); setTimeout(() => {}, 60_000)",
				],
				{ cwd: dir }
			);
			const pid = await new Promise<number>((resolve) =>
				child.onDidOutput(({ line }) => resolve(Number(line.trim())))
			);

			await child.terminate();

			const alive = async () => {
				for (let tries = 0; tries < 50; tries++) {
					try {
						process.kill(pid, 0);
					} catch {
						return false;
					}
					await new Promise((resolve) => setTimeout(resolve, 20));
				}
				return true;
			};
			expect(await alive()).toBe(false);
			child[Symbol.dispose]();
		});

		it("should end a process it started when this process is killed", async () => {
			const rogen = childProcess.spawn(
				node,
				[
					"--import",
					"tsx",
					"-e",
					`import(${JSON.stringify(pathToFileURL(path.resolve("src/platform/process/native-process-service.ts")).href)}).then(({ NativeProcessService }) => new NativeProcessService().spawn(process.execPath, ["-e", "console.log(process.pid); setInterval(() => {}, 1000)"], { cwd: process.cwd() }).onDidOutput(({ line }) => console.log(line)))`,
				],
				{ cwd: process.cwd(), stdio: ["ignore", "pipe", "inherit"] }
			);
			const pid = await new Promise<number>((resolve) =>
				rogen.stdout.once("data", (text: Buffer) =>
					resolve(Number(text.toString().trim()))
				)
			);

			rogen.kill("SIGKILL");

			const alive = async () => {
				for (let tries = 0; tries < 250; tries++) {
					if (!service.isRunning(pid)) return false;
					await new Promise((resolve) => setTimeout(resolve, 20));
				}
				return true;
			};
			expect(await alive()).toBe(false);
		}, 20_000);

		it("should end a process it started when this process is killed as it starts it", async () => {
			const started = path.join(dir, "started");
			const rogen = childProcess.spawn(
				node,
				[
					"--import",
					"tsx",
					"-e",
					`import(${JSON.stringify(pathToFileURL(path.resolve("src/platform/process/native-process-service.ts")).href)}).then(({ NativeProcessService }) => { new NativeProcessService().spawn(process.execPath, ["-e", "require('fs').writeFileSync(process.argv[1], String(process.pid)); setInterval(() => {}, 1000)", ${JSON.stringify(started)}], { cwd: process.cwd() }); process.kill(process.pid, "SIGKILL"); })`,
				],
				{ cwd: process.cwd(), stdio: "ignore" }
			);
			await new Promise((resolve) => rogen.once("exit", resolve));

			const alive = async () => {
				for (let tries = 0; tries < 250; tries++) {
					const pid = fs.existsSync(started)
						? Number(fs.readFileSync(started, "utf8"))
						: undefined;
					if (pid && !service.isRunning(pid)) return false;
					await new Promise((resolve) => setTimeout(resolve, 20));
				}
				return fs.existsSync(started);
			};
			expect(await alive()).toBe(false);
		}, 20_000);

		it("should end the process before it reports an exit, when what watches it dies alone", async () => {
			const child = service.spawn(
				node,
				[
					"-e",
					"console.log(process.ppid); setInterval(() => {}, 1000)",
				],
				{ cwd: dir }
			);
			const keeper = await new Promise<number>((resolve) =>
				child.onDidOutput(({ line }) => resolve(Number(line.trim())))
			);
			const pid = await pidOf(child);
			const exited = exitOf(child);

			process.kill(keeper, "SIGKILL");

			await exited;
			const alive = async () => {
				for (let tries = 0; tries < 50; tries++) {
					if (!service.isRunning(pid)) return false;
					await new Promise((resolve) => setTimeout(resolve, 20));
				}
				return true;
			};
			expect(await alive()).toBe(false);
			child[Symbol.dispose]();
		});

		it("should hand the process neither a channel to this one nor the keeper's variable", async () => {
			const child = service.spawn(
				node,
				[
					"-e",
					"console.log(typeof process.send, process.env.NODE_CHANNEL_FD, process.env.ROGEN_KEEPER)",
				],
				{ cwd: dir }
			);
			let output = "";
			child.onDidOutput(({ line }) => (output += line));

			await exitOf(child);

			expect(output.trim()).toBe("undefined undefined undefined");
			child[Symbol.dispose]();
		});

		it("should tell a running process from one that ended", async () => {
			const child = service.spawn(
				node,
				["-e", "setTimeout(() => {}, 60_000)"],
				{ cwd: dir }
			);
			const exited = exitOf(child);
			const pid = await pidOf(child);

			expect(service.isRunning(process.pid)).toBe(true);
			expect(service.isRunning(pid)).toBe(true);

			await child.terminate();
			await exited;

			expect(service.isRunning(pid)).toBe(false);
			child[Symbol.dispose]();
		});

		it("should end the process of an id and what it started, without its handle", async () => {
			const child = service.spawn(
				node,
				["-e", "setTimeout(() => {}, 60_000)"],
				{ cwd: dir }
			);
			const exited = exitOf(child);
			const pid = await pidOf(child);

			await service.terminateTree(pid);

			await exited;
			expect(service.isRunning(pid)).toBe(false);
			child[Symbol.dispose]();
		});

		it("should kill every process it started and what they started, at once", async () => {
			if (process.platform === "win32") return;
			const child = service.spawn(
				node,
				[
					"-e",
					"process.on('SIGTERM', () => {}); const grandchild = require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60_000)'], { stdio: 'ignore' }); console.log(grandchild.pid); setTimeout(() => {}, 60_000)",
				],
				{ cwd: dir }
			);
			const other = service.spawn(
				node,
				["-e", "setTimeout(() => {}, 60_000)"],
				{ cwd: dir }
			);
			const pid = await new Promise<number>((resolve) =>
				child.onDidOutput(({ line }) => resolve(Number(line.trim())))
			);
			await pidOf(other);
			const exits = Promise.all([exitOf(child), exitOf(other)]);

			service.killAll();

			expect(await exits).toEqual([
				{ code: null, signal: "SIGKILL" },
				{ code: null, signal: "SIGKILL" },
			]);
			const alive = async () => {
				for (let tries = 0; tries < 50; tries++) {
					if (!service.isRunning(pid)) return false;
					await new Promise((resolve) => setTimeout(resolve, 20));
				}
				return true;
			};
			expect(await alive()).toBe(false);
			child[Symbol.dispose]();
			other[Symbol.dispose]();
		});

		it("should tell when a process it started first runs and when the last has ended", async () => {
			const running: boolean[] = [];
			const subscription = service.onDidChangeRunning((value) =>
				running.push(value)
			);
			const first = service.spawn(
				node,
				["-e", "setTimeout(() => {}, 100)"],
				{ cwd: dir }
			);
			const second = service.spawn(
				node,
				["-e", "setTimeout(() => {}, 200)"],
				{ cwd: dir }
			);
			const started = [...running];

			await exitOf(first);
			const afterFirst = [...running];
			await exitOf(second);

			expect(started).toEqual([true]);
			expect(afterFirst).toEqual([true]);
			expect(running).toEqual([true, false]);
			subscription[Symbol.dispose]();
			first[Symbol.dispose]();
			second[Symbol.dispose]();
		});

		it("should tell that the last process ended once one disposed before it ended has ended", async () => {
			let subscription: Disposable | undefined;
			const ended = new Promise<boolean>((resolve) => {
				subscription = service.onDidChangeRunning((running) => {
					if (!running) resolve(running);
				});
			});
			const child = service.spawn(
				node,
				["-e", "setTimeout(() => {}, 60_000)"],
				{ cwd: dir }
			);

			child[Symbol.dispose]();

			await expect(ended).resolves.toBe(false);
			subscription?.[Symbol.dispose]();
		});

		it("should report a file that can't start as an exit with an error", async () => {
			const child = service.spawn(path.join(dir, "missing"), [], {
				cwd: dir,
			});

			const exit = await exitOf(child);

			expect(exit.code).toBeNull();
			expect(exit.error?.message).toContain("ENOENT");
			child[Symbol.dispose]();
		});

		it("should have nothing to kill in a process that can't start", async () => {
			const child = service.spawn(node, [], {
				cwd: path.join(dir, "missing"),
			});

			expect(() => service.killAll()).not.toThrow();
			expect((await exitOf(child)).error?.message).toContain("ENOENT");
			child[Symbol.dispose]();
		});

		it("should end a process it is told to kill before it has started", async () => {
			const started = path.join(dir, "started");
			const child = service.spawn(
				node,
				[
					"-e",
					"require('fs').writeFileSync(process.argv[1], String(process.pid)); setInterval(() => {}, 1000)",
					started,
				],
				{ cwd: dir }
			);

			service.killAll();

			await exitOf(child);
			const alive = async () => {
				for (let tries = 0; tries < 100; tries++) {
					const pid = fs.existsSync(started)
						? Number(fs.readFileSync(started, "utf8"))
						: undefined;
					if (pid !== undefined && !service.isRunning(pid))
						return false;
					await new Promise((resolve) => setTimeout(resolve, 20));
				}
				return fs.existsSync(started);
			};
			expect(await alive()).toBe(false);
			child[Symbol.dispose]();
		});

		it("should pass on what the process prints, on either stream, before its exit", async () => {
			const child = service.spawn(
				node,
				[
					"-e",
					"process.stdout.write('out\\n'); process.stderr.write('err\\n'); process.exit(3)",
				],
				{ cwd: dir }
			);
			const printed: string[] = [];
			child.onDidOutput(({ line }) => printed.push(line));

			expect(await exitOf(child)).toEqual({ code: 3, signal: null });
			expect(printed.sort()).toEqual(["err", "out"]);
			child[Symbol.dispose]();
		});

		it("should say which stream each line came on", async () => {
			const child = service.spawn(
				node,
				[
					"-e",
					"process.stdout.write('out\\nlast'); process.stderr.write('err\\n')",
				],
				{ cwd: dir }
			);
			const printed: string[] = [];
			child.onDidOutput(({ line, stream }) =>
				printed.push(`${stream}:${line}`)
			);

			await exitOf(child);

			expect(printed.sort()).toEqual([
				"stderr:err",
				"stdout:last",
				"stdout:out",
			]);
			child[Symbol.dispose]();
		});

		it("should pass on a line that never ended when the process exits, before its exit", async () => {
			const child = service.spawn(
				node,
				["-e", "process.stdout.write('no end')"],
				{ cwd: dir }
			);
			const events: string[] = [];
			child.onDidOutput(({ line }) => events.push(`line: ${line}`));
			child.onDidExit(() => events.push("exit"));

			await exitOf(child);

			expect(events).toEqual(["line: no end", "exit"]);
			child[Symbol.dispose]();
		});

		it("should report the exit while a process it started still holds its output open", async () => {
			const child = service.spawn(
				node,
				[
					"-e",
					"require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 3000)'], { stdio: 'inherit' }).unref()",
				],
				{ cwd: dir }
			);

			expect(await exitOf(child)).toEqual({ code: 0, signal: null });
			child[Symbol.dispose]();
		});
	});

	describe("isSingleFile", () => {
		it("should tell that this Node is no single-file build", () => {
			expect(isSingleFile()).toBe(false);
		});

		it("should ask Node's sea module", () => {
			const spy = jest
				.spyOn(process, "getBuiltinModule")
				.mockReturnValue({ isSea: () => true });

			expect(isSingleFile()).toBe(true);
			spy.mockRestore();
		});

		it("should take a Node with no getBuiltinModule for no single-file build", () => {
			const own = Object.getOwnPropertyDescriptor(
				process,
				"getBuiltinModule"
			)!;
			Object.defineProperty(process, "getBuiltinModule", {
				value: undefined,
				configurable: true,
			});

			expect(isSingleFile()).toBe(false);
			Object.defineProperty(process, "getBuiltinModule", own);
		});
	});

	describe("keeperArgs", () => {
		it("should run the keeper's script in a Node binary", () => {
			expect(keeperArgs(false)).toEqual(["-e", keeperScript]);
		});

		it("should run a single-file build as it is, which starts the keeper itself", () => {
			expect(keeperArgs(true)).toEqual([]);
		});
	});

	describe("launch", () => {
		const env = { ComSpec: "cmd.exe" };

		it("should run a batch file through cmd.exe with each argument quoted", () => {
			const run = launch(
				"C:\\tools\\rojo.cmd",
				["serve", "a b"],
				env,
				true
			);

			expect(run.unwrap()).toMatchObject({
				command: "cmd.exe",
				args: [
					"/d",
					"/s",
					"/c",
					'""C:\\tools\\rojo.cmd" "serve" "a b""',
				],
				windowsVerbatimArguments: true,
			});
		});

		it("should refuse an argument cmd.exe would expand as a variable, and say which", () => {
			const run = launch("rojo.bat", ["serve", "100%PATH%x"], env, true);

			expect(run.isErr() && run.error.message).toContain('"100%PATH%x"');
		});

		it("should refuse a batch file whose own path would be expanded", () => {
			const run = launch("C:\\%TOOLS%\\rojo.cmd", ["serve"], env, true);

			expect(run.isErr() && run.error.message).toContain("%TOOLS%");
		});

		it("should pass percent signs that are not around a name", () => {
			expect(
				launch("rojo.cmd", ["50% of 60%", "100%%"], env, true).isOk()
			).toBe(true);
		});

		it("should run a batch file through cmd.exe when ComSpec is unset", () => {
			expect(launch("rojo.cmd", [], {}, true).unwrap().command).toBe(
				"cmd.exe"
			);
		});

		it("should pass a percent sign that names no variable", () => {
			expect(launch("rojo.cmd", ["50%"], env, true).isOk()).toBe(true);
		});

		it("should pass any argument to a program that is not a batch file", () => {
			expect(
				launch("rojo.exe", ["100%PATH%x"], env, true).unwrap()
			).toEqual({
				command: "rojo.exe",
				args: ["100%PATH%x"],
				windowsVerbatimArguments: false,
			});
		});
	});
});
