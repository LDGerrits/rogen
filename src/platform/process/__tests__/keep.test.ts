import * as childProcess from "child_process";
import {
	END_NOW_SIGNAL,
	KEEPER_VARIABLE,
	KeeperMessage,
	KeptRun,
} from "../keep.js";
import { keeperScript } from "../keeper-script.js";

const describeOnPosix = process.platform === "win32" ? describe.skip : describe;

describeOnPosix("the keeper", () => {
	const isRunning = (pid: number) => {
		try {
			process.kill(pid, 0);
			return true;
		} catch {
			return false;
		}
	};

	let started: number[];

	beforeEach(() => {
		started = [];
	});

	afterEach(() => {
		for (const pid of started.filter(isRunning))
			process.kill(pid, "SIGKILL");
	});

	const keeping = (program: string) => {
		const run: KeptRun = {
			command: process.execPath,
			args: ["-e", program],
			windowsVerbatimArguments: false,
		};
		const keeper = childProcess.spawn(
			process.execPath,
			["-e", keeperScript],
			{
				env: { ...process.env, [KEEPER_VARIABLE]: JSON.stringify(run) },
				stdio: ["ignore", "pipe", "inherit", "ipc"],
				detached: true,
			}
		);
		const named = new Promise<number>((resolve) =>
			keeper.on("message", (message: KeeperMessage) => {
				if (!("pid" in message)) return;
				started.push(message.pid);
				resolve(message.pid);
			})
		);
		const printed = new Promise<string>((resolve) =>
			keeper.stdout!.once("data", (text: Buffer) =>
				resolve(text.toString().trim())
			)
		);
		const exited = new Promise<NodeJS.Signals | null>((resolve) =>
			keeper.once("exit", (_code, signal) => resolve(signal))
		);
		return { keeper, named, printed, exited };
	};

	it("should kill the program at once when told to end now, though it ignores a request to stop", async () => {
		const { keeper, named, printed, exited } = keeping(
			"process.on('SIGTERM', () => {}); console.log('ready'); setInterval(() => {}, 1000)"
		);
		const pid = await named;
		await printed;
		const asked = Date.now();

		keeper.kill(END_NOW_SIGNAL);

		expect(await exited).toBe("SIGKILL");
		expect(isRunning(pid)).toBe(false);
		expect(Date.now() - asked).toBeLessThan(2_000);
	});

	it("should end what the program left running in its group when it dies", async () => {
		const { named, printed, exited } = keeping(
			"const left = require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' }); console.log(left.pid); setTimeout(() => process.kill(process.pid, 'SIGKILL'), 200)"
		);
		await named;
		const left = Number(await printed);
		started.push(left);

		expect(await exited).toBe("SIGKILL");
		for (let tries = 0; isRunning(left) && tries < 50; tries++)
			await new Promise((resolve) => setTimeout(resolve, 20));
		expect(isRunning(left)).toBe(false);
	});
});
