import { spawn, spawnSync } from "child_process";

export const KEEPER_VARIABLE = "ROGEN_KEEPER";

export interface KeptRun {
	readonly command: string;
	readonly args: readonly string[];
	readonly windowsVerbatimArguments: boolean;
}

/** What the keeper tells Rogen: the program's id, or why it can't start. */
export type KeeperMessage =
	| { readonly pid: number }
	| { readonly error: { readonly message: string; readonly code?: string } };

const GRACE_MS = 5_000;

/** How long a signal the keeper raises on itself may take to end it. */
const RAISE_MS = 1_000;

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
	const tell = (message: KeeperMessage, then: (sent: boolean) => void) => {
		if (process.connected)
			process.send?.(message, undefined, undefined, (error) =>
				then(error === null)
			);
		else then(false);
	};
	// The handlers run only after the program has started: a signal that
	// came before waits for this to return.
	const signalTree = (signal: NodeJS.Signals) => {
		const { pid } = child;
		if (pid === undefined) return;
		try {
			process.kill(-pid, signal);
		} catch {
			// The group is gone already.
		}
	};
	// Windows gives the program the console's Ctrl+C itself, and Node would
	// end it there with no chance to stop.
	const passOn = (signal: NodeJS.Signals) => {
		if (!windows) signalTree(signal);
	};
	for (const signal of PASSED_ON) process.on(signal, passOn);

	let orphaned = false;
	const orphan = () => {
		if (orphaned) return;
		orphaned = true;
		const { pid } = child;
		if (pid === undefined) return;
		if (windows) {
			spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], {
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
	// A Rogen that died while the keeper started fails the send before the
	// channel reports that it closed.
	if (child.pid !== undefined)
		tell({ pid: child.pid }, (sent) => {
			if (!sent) orphan();
		});

	child.once("error", (error: NodeJS.ErrnoException) => {
		if (child.pid !== undefined) return;
		const { message, code } = error;
		tell({ error: { message, ...(code !== undefined && { code }) } }, () =>
			process.exit(1)
		);
	});

	child.once("exit", (code, signal) => {
		if (orphaned) {
			signalTree("SIGKILL");
			process.exit(1);
		}
		if (signal === null || windows) process.exit(code ?? 1);
		for (const passed of PASSED_ON) process.removeListener(passed, passOn);
		process.kill(process.pid, signal);
		// Node ignores some signals, such as SIGPIPE.
		setTimeout(() => process.exit(1), RAISE_MS);
	});
}
