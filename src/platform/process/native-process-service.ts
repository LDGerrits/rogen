import * as childProcess from "child_process";
import fs from "fs/promises";
import path from "path";
import { DeferredPromise } from "../../base/async.js";
import { AbstractDisposable } from "../../base/disposable.js";
import { ErrorUtils, ToolError, onUnexpectedError } from "../../base/errors.js";
import { Emitter, Event, NullEvent } from "../../base/event.js";
import { isWindows } from "../../base/platform.js";
import { Result, err, ok } from "../../base/result.js";
import {
	END_NOW_SIGNAL,
	KEEPER_VARIABLE,
	KeeperMessage,
	KeptRun,
} from "./keep.js";
import { keeperScript } from "./keeper-script.js";
import { LineBuffer } from "./line-buffer.js";
import {
	ChildProcess,
	OutputLine,
	ExecOptions,
	ProcessExit,
	ProcessOutput,
	ProcessService,
	SpawnOptions,
	wasInterrupted,
} from "./process-service.js";

const KILL_GRACE_MS = 5_000;

const KILL_WAIT_MS = 2_000;

/**
 * How long an exited process's output may take to drain; a process it started
 * can hold the pipes open for good.
 */
const DRAIN_MS = 250;

/** Windows runs a batch file only through its shell. */
const needsShell = (file: string, windows: boolean) =>
	windows && /\.(cmd|bat)$/i.test(file);

const cmdQuoted = (arg: string) => `"${arg.replace(/"/g, '""')}"`;

/**
 * `cmd.exe` expands `%NAME%` even inside quotes, and nothing escapes it there.
 */
const expandedByShell = (arg: string) => /%[^%\s]+%/.test(arg);

const directLaunch = (file: string, args: readonly string[]): KeptRun => ({
	command: file,
	args: [...args],
	windowsVerbatimArguments: false,
});

// After `/s /c`, cmd.exe drops the first and last quote of the line and runs
// what is between them as typed.
const cmdCommandLine = (file: string, args: readonly string[]) =>
	`"${[file, ...args].map(cmdQuoted).join(" ")}"`;

const cmdLaunch = (
	file: string,
	args: readonly string[],
	env: NodeJS.ProcessEnv
): KeptRun => ({
	command: env.ComSpec ?? "cmd.exe",
	args: ["/d", "/s", "/c", cmdCommandLine(file, args)],
	windowsVerbatimArguments: true,
});

const percentExpansionRefusal = (file: string, expanded: string) =>
	new ToolError(
		`${path.basename(file)} is a batch file, which Windows runs through cmd.exe, and cmd.exe would expand the % in "${expanded}" as a variable. Run the program itself (an .exe) or leave the % out of its path and arguments.`
	);

export function launch(
	file: string,
	args: readonly string[],
	env: NodeJS.ProcessEnv,
	windows = isWindows
): Result<KeptRun, Error> {
	if (!needsShell(file, windows)) return ok(directLaunch(file, args));
	const expanded = [file, ...args].find(expandedByShell);
	if (expanded !== undefined)
		return err(percentExpansionRefusal(file, expanded));
	return ok(cmdLaunch(file, args, env));
}

/**
 * How this binary runs the keeper: a single-file build runs only its own
 * script, which starts the keeper when it finds the keeper's variable.
 */
export const keeperArgs = (singleFile: boolean): string[] =>
	singleFile ? [] : ["-e", keeperScript];

// Node before 20.16 has no getBuiltinModule, and runs no single-file build of
// Rogen.
export const isSingleFile = (): boolean =>
	process.getBuiltinModule?.("node:sea").isSea() ?? false;

const taskkillTree = (pid: number) => ["/pid", String(pid), "/T", "/F"];

// A toolchain shim starts the real program as a child that outlives it unless
// the tree ends.
function killWindowsTree(pid: number): Promise<void> {
	return new Promise<void>((resolve) =>
		childProcess.execFile(
			"taskkill",
			taskkillTree(pid),
			{ windowsHide: true },
			() => resolve()
		)
	);
}

/**
 * The child leads a process group of its own, so the signal reaches what a
 * wrapper started without handing over to it.
 */
function signalTree(pid: number, signal: NodeJS.Signals): void {
	try {
		process.kill(-pid, signal);
	} catch {
		try {
			process.kill(pid, signal);
		} catch {
			// It has ended already.
		}
	}
}

// Ends the child and what it started, then kills what outlives the grace.
function endTree(pid: number): NodeJS.Timeout | undefined {
	if (isWindows) void killWindowsTree(pid);
	else signalTree(pid, "SIGTERM");
	return setTimeout(() => signalTree(pid, "SIGKILL"), KILL_GRACE_MS);
}

/** Kills the process and what it started, at once. */
function killTree(pid: number): void {
	if (isWindows)
		childProcess.spawnSync("taskkill", taskkillTree(pid), {
			windowsHide: true,
		});
	else signalTree(pid, "SIGKILL");
}

function isAlive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "EPERM";
	}
}

function groupExists(pid: number): boolean {
	try {
		process.kill(-pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "EPERM";
	}
}

function onChildEndEvenIfDisposed(
	child: childProcess.ChildProcess,
	listener: () => void
): void {
	child.once("exit", listener);
	child.once("error", () => {
		if (child.pid === undefined) listener();
	});
}

class FailedChildProcess extends AbstractDisposable implements ChildProcess {
	readonly pid = undefined;
	private readonly _onDidExit = this._register(new Emitter<ProcessExit>());
	readonly onDidOutput: Event<OutputLine> = NullEvent;
	readonly onDidExit: Event<ProcessExit> = this._onDidExit.event;
	private readonly exit: ProcessExit;

	constructor(error: Error) {
		super();
		this.exit = { code: null, signal: null, error };
		queueMicrotask(() => this._onDidExit.fire(this.exit));
	}

	terminate(): Promise<ProcessExit> {
		return Promise.resolve(this.exit);
	}
}

class RunningChildren {
	private readonly children = new Set<{ kill(): void }>();
	private readonly _onDidChangeRunning = new Emitter<boolean>();
	readonly onDidChangeRunning: Event<boolean> =
		this._onDidChangeRunning.event;

	add(child: { kill(): void }): void {
		this.children.add(child);
		if (this.children.size === 1) this._onDidChangeRunning.fire(true);
	}

	delete(child: { kill(): void }): void {
		if (this.children.delete(child) && this.children.size === 0)
			this._onDidChangeRunning.fire(false);
	}

	killAll(): void {
		for (const child of this.children) child.kill();
	}
}

/**
 * The program a keeper runs, as Rogen knows it: starting until the keeper
 * names it or says why it couldn't start, then running, until the keeper
 * exits.
 */
type KeptProgram =
	| { readonly stage: "starting" }
	| { readonly stage: "running"; readonly pid: number }
	| { readonly stage: "refused"; readonly error: Error }
	| { readonly stage: "ended"; readonly pid: number | undefined };

class NativeChildProcess extends AbstractDisposable implements ChildProcess {
	private readonly _onDidOutput = this._register(new Emitter<OutputLine>());
	readonly onDidOutput: Event<OutputLine> = this._onDidOutput.event;

	private readonly _onDidExit = this._register(new Emitter<ProcessExit>());
	readonly onDidExit: Event<ProcessExit> = this._onDidExit.event;

	private readonly lineBuffers: {
		readonly lines: LineBuffer;
		readonly stream: OutputLine["stream"];
	}[] = [];
	private program: KeptProgram = { stage: "starting" };
	private readonly settled = new DeferredPromise<void>();
	private readonly exited: Promise<ProcessExit>;
	private terminating: Promise<ProcessExit> | undefined;

	constructor(
		private readonly keeper: childProcess.ChildProcess,
		running: RunningChildren
	) {
		super();
		running.add(this);
		onChildEndEvenIfDisposed(keeper, () => running.delete(this));
		for (const [stream, name] of [
			[keeper.stdout, "stdout"],
			[keeper.stderr, "stderr"],
		] as const) {
			const lines = new LineBuffer();
			this.lineBuffers.push({ lines, stream: name });
			stream?.setEncoding("utf8");
			stream?.on("data", (text: string) => {
				for (const line of lines.push(text)) this.output(line, name);
			});
		}
		keeper.on("message", (message: KeeperMessage) => {
			this.program =
				"pid" in message
					? { stage: "running", pid: message.pid }
					: {
							stage: "refused",
							error: Object.assign(
								new Error(message.error.message),
								{
									code: message.error.code,
								}
							),
						};
			this.settled.complete();
		});
		this.exited = new Promise((resolve) => {
			const finish = (ended: ProcessExit) => {
				const { program } = this;
				if (program.stage === "ended") return;
				const exit: ProcessExit =
					program.stage === "refused"
						? { code: null, signal: null, error: program.error }
						: ended;
				this.program = {
					stage: "ended",
					pid: program.stage === "running" ? program.pid : undefined,
				};
				this.settled.complete();
				resolve(exit);
				for (const { lines, stream } of this.lineBuffers) {
					const last = lines.flush();
					if (last !== undefined) this.output(last, stream);
				}
				this._onDidExit.fire(exit);
			};
			keeper.once("exit", (code, signal) => {
				this.killProgramLeftUnwatched();
				const exit: ProcessExit = {
					code,
					signal,
					...(isWindows &&
						wasInterrupted({ code, signal }) && {
							interrupted: true,
						}),
				};
				const timer = setTimeout(() => {
					keeper.stdout?.destroy();
					keeper.stderr?.destroy();
					finish(exit);
				}, DRAIN_MS);
				keeper.once("close", () => {
					clearTimeout(timer);
					finish(exit);
				});
			});
			keeper.once("error", (error) => {
				if (keeper.pid === undefined)
					finish({ code: null, signal: null, error });
			});
		});
	}

	get pid(): number | undefined {
		const { program } = this;
		return program.stage === "running" || program.stage === "ended"
			? program.pid
			: undefined;
	}

	private output(line: string, stream: OutputLine["stream"]): void {
		this._onDidOutput.fire({ line, stream });
	}

	terminate(): Promise<ProcessExit> {
		this.terminating ??= this.end();
		return this.terminating;
	}

	private async end(): Promise<ProcessExit> {
		await this.settled.p;
		const { program } = this;
		if (program.stage !== "running") return this.exited;
		const timer = endTree(program.pid);
		try {
			return await this.exited;
		} finally {
			clearTimeout(timer);
		}
	}

	kill(): void {
		const { program } = this;
		if (program.stage === "running") killTree(program.pid);
		else if (program.stage === "starting") this.killThroughKeeper();
	}

	private killProgramLeftUnwatched(): void {
		const { program } = this;
		if (program.stage === "running" && isAlive(program.pid))
			killTree(program.pid);
	}

	private killThroughKeeper(): void {
		const { pid } = this.keeper;
		if (pid === undefined) return;
		if (isWindows) killTree(pid);
		else this.keeper.kill(END_NOW_SIGNAL);
	}

	override [Symbol.dispose](): void {
		this.terminate().catch(onUnexpectedError);
		super[Symbol.dispose]();
	}
}

export class NativeProcessService implements ProcessService {
	declare readonly _serviceBrand: undefined;

	private readonly running = new RunningChildren();

	readonly onDidChangeRunning: Event<boolean> =
		this.running.onDidChangeRunning;

	constructor(
		private readonly env: Readonly<
			Record<string, string | undefined>
		> = process.env
	) {}

	async which(command: string): Promise<string | undefined> {
		const extensions =
			isWindows && path.extname(command) === ""
				? (this.env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD")
						.split(";")
						.filter(Boolean)
				: [""];
		const dirs = (this.env.PATH ?? this.env.Path ?? "")
			.split(path.delimiter)
			.filter(Boolean);
		for (const dir of dirs) {
			for (const extension of extensions) {
				const file = path.join(dir, command + extension);
				if (await this.isExecutable(file)) return file;
			}
		}
		return undefined;
	}

	exec(
		file: string,
		args: readonly string[],
		options: ExecOptions
	): Promise<Result<ProcessOutput, Error>> {
		const launched = launch(file, args, this.env);
		if (launched.isErr()) return Promise.resolve(launched);
		const run = launched.value;
		const { signal } = options;
		return new Promise((resolve) => {
			let stdout = "";
			let stderr = "";
			const stderrLines = new LineBuffer();
			let stopped: string | undefined;
			let killer: NodeJS.Timeout | undefined;
			const child = childProcess.spawn(run.command, run.args, {
				cwd: options.cwd,
				env: this.env,
				windowsVerbatimArguments: run.windowsVerbatimArguments,
				stdio: ["ignore", "pipe", "pipe"],
				detached: !isWindows,
				windowsHide: true,
			});
			const running = {
				kill: () => {
					if (child.pid !== undefined) killTree(child.pid);
				},
			};
			this.running.add(running);
			onChildEndEvenIfDisposed(child, () => this.running.delete(running));
			const stop = (reason: string) => {
				if (child.pid === undefined || stopped !== undefined) return;
				stopped = reason;
				killer = endTree(child.pid);
			};
			const onAbort = () => stop("was cancelled");
			let done = false;
			const finish = (result: Result<ProcessOutput, Error>) => {
				if (done) return;
				done = true;
				const last = stderrLines.flush();
				if (last !== undefined) options.onStderrLine?.(last);
				clearTimeout(timer);
				clearTimeout(killer);
				signal?.removeEventListener("abort", onAbort);
				resolve(result);
			};
			child.stdout?.setEncoding("utf8");
			child.stderr?.setEncoding("utf8");
			child.stdout?.on("data", (text: string) => (stdout += text));
			child.stderr?.on("data", (text: string) => {
				stderr += text;
				for (const line of stderrLines.push(text))
					options.onStderrLine?.(line);
			});
			child.once("error", (error) =>
				finish(err(ErrorUtils.fromUnknown(error)))
			);
			const ended = (
				code: number | null,
				by: NodeJS.Signals | null
			): Result<ProcessOutput, Error> =>
				stopped !== undefined
					? err(new Error(stopped))
					: code === null
						? err(new Error(`was ended by ${by}`))
						: ok({ code, stdout, stderr });
			let exit: [number | null, NodeJS.Signals | null] | undefined;
			child.once("exit", (code, by) => (exit = [code, by]));
			child.once("close", (code, by) => finish(ended(code, by)));
			// A child that exited but left a process holding its output, such
			// as a browser an opener started, has finished.
			const timer = setTimeout(() => {
				if (exit === undefined) {
					stop(
						`did not finish in ${Math.round(options.timeout / 1000)} s`
					);
					return;
				}
				child.stdout?.destroy();
				child.stderr?.destroy();
				finish(ended(...exit));
			}, options.timeout);
			if (signal?.aborted) onAbort();
			else signal?.addEventListener("abort", onAbort, { once: true });
		});
	}

	spawn(
		file: string,
		args: readonly string[],
		options: SpawnOptions
	): ChildProcess {
		const launched = launch(file, args, this.env);
		if (launched.isErr()) return new FailedChildProcess(launched.error);
		return new NativeChildProcess(
			childProcess.spawn(process.execPath, keeperArgs(isSingleFile()), {
				cwd: options.cwd,
				env: {
					...this.env,
					...Object.fromEntries(
						Object.entries(options.env ?? {}).map(
							([name, from]) => [name, from(this.env[name])]
						)
					),
					[KEEPER_VARIABLE]: JSON.stringify(launched.value),
				},
				stdio: ["ignore", "pipe", "pipe", "ipc"],
				detached: !isWindows,
				windowsHide: true,
			}),
			this.running
		);
	}

	isRunning(pid: number): boolean {
		return isAlive(pid);
	}

	killAll(): void {
		this.running.killAll();
	}

	async terminateTree(pid: number): Promise<void> {
		if (isWindows) return killWindowsTree(pid);
		signalTree(pid, "SIGTERM");
		const deadline = Date.now() + KILL_GRACE_MS;
		while (groupExists(pid) && Date.now() < deadline)
			await new Promise((resolve) => setTimeout(resolve, 50));
		if (!groupExists(pid)) return;
		signalTree(pid, "SIGKILL");
		const killed = Date.now() + KILL_WAIT_MS;
		while (groupExists(pid) && Date.now() < killed)
			await new Promise((resolve) => setTimeout(resolve, 50));
	}

	private async isExecutable(file: string): Promise<boolean> {
		try {
			const stat = await fs.stat(file);
			if (!stat.isFile()) return false;
			await fs.access(
				file,
				isWindows ? fs.constants.F_OK : fs.constants.X_OK
			);
			return true;
		} catch {
			return false;
		}
	}
}
