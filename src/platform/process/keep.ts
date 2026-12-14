import { spawn, spawnSync } from "child_process";

export const KEEPER_VARIABLE = "ROGEN_KEEPER";

/** Rogen's last word as it exits: kill the program at once. */
export const END_NOW_SIGNAL = "SIGUSR2";

export interface KeptRun {
	readonly command: string;
	readonly args: readonly string[];
	readonly windowsVerbatimArguments: boolean;
}

export type KeeperMessage =
	| { readonly pid: number }
	| { readonly error: { readonly message: string; readonly code?: string } };

const GRACE_MS = 5_000;

const SELF_SIGNAL_MS = 1_000;

const PASSED_ON = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

const PRIVATE_VARIABLES = [
	KEEPER_VARIABLE,
	"NODE_CHANNEL_FD",
	"NODE_CHANNEL_SERIALIZATION_MODE",
];

/**
 * Runs a program for Rogen and ends it when Rogen dies, which Rogen can't do
 * itself: a SIGKILL, such as Rokit sends it on Ctrl+C, gives it no chance to.
 * The program leads a process group of its own, as Rogen expects, and the
 * keeper exits as the program does.
 */
export function keep(): void {
	const run = JSON.parse(process.env[KEEPER_VARIABLE] ?? "") as KeptRun;
	const env = { ...process.env };
	for (const name of PRIVATE_VARIABLES) delete env[name];
	if (!process.connected) process.exit(1);
	const windows = process.platform === "win32";
	const program: { pid?: number } = {};
	const tell = (message: KeeperMessage, then: (sent: boolean) => void) => {
		if (process.connected)
			process.send?.(message, undefined, undefined, (error) =>
				then(error === null)
			);
		else then(false);
	};
	const signalTree = (signal: NodeJS.Signals) => {
		if (program.pid === undefined) return;
		try {
			process.kill(-program.pid, signal);
		} catch {
			// The group is gone already.
		}
	};

	const passOn = (signal: NodeJS.Signals) => {
		// Windows gives the program the console's Ctrl+C itself, and Node
		// would end it there with no chance to stop.
		if (!windows) signalTree(signal);
	};
	// Node ends a process on a signal it has no listener for, so the
	// listeners come before the program does.
	for (const signal of PASSED_ON) process.on(signal, passOn);
	if (!windows) process.on(END_NOW_SIGNAL, () => signalTree("SIGKILL"));

	let orphaned = false;
	const orphan = () => {
		if (orphaned) return;
		orphaned = true;
		if (program.pid === undefined) return;
		if (windows) {
			spawnSync("taskkill", ["/pid", String(program.pid), "/T", "/F"], {
				windowsHide: true,
			});
			process.exit(1);
		}
		signalTree("SIGTERM");
		setTimeout(() => signalTree("SIGKILL"), GRACE_MS);
	};
	process.once("disconnect", orphan);

	const child = spawn(run.command, [...run.args], {
		env,
		stdio: "inherit",
		windowsVerbatimArguments: run.windowsVerbatimArguments,
		detached: !windows,
		windowsHide: true,
	});
	program.pid = child.pid;
	// A Rogen that died while the keeper started fails the send before the
	// channel reports that it closed.
	if (program.pid !== undefined)
		tell({ pid: program.pid }, (sent) => {
			if (!sent) orphan();
		});

	child.once("error", (error: NodeJS.ErrnoException) => {
		if (program.pid !== undefined) return;
		const { message, code } = error;
		tell({ error: { message, ...(code !== undefined && { code }) } }, () =>
			process.exit(1)
		);
	});

	child.once("exit", (code, signal) => {
		// A Rokit shim killed by a signal leaves the real program running
		// in its group.
		if (!windows) signalTree("SIGKILL");
		if (orphaned) process.exit(1);
		if (signal === null || windows) process.exit(code ?? 1);
		for (const passed of PASSED_ON) process.removeListener(passed, passOn);
		process.kill(process.pid, signal);
		// Node ignores some signals, such as SIGPIPE.
		setTimeout(() => process.exit(1), SELF_SIGNAL_MS);
	});
}
