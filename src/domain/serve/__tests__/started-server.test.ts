import { jest } from "@jest/globals";
import { MemoryFileSystemService } from "../../../platform/file-system/memory-file-system-service.js";
import { MockProcessService } from "../../../platform/process/__tests__/mock-process-service.js";
import { ProcessService } from "../../../platform/process/process-service.js";
import { MockRequestService } from "../../../platform/request/__tests__/mock-request-service.js";
import {
	MockConfigSelection,
	mockConfig,
} from "../../config/__tests__/mock-config-service.js";
import { ResolvedConfig } from "../../config/resolved-config.js";
import { rojoRunnerOf } from "../../runner/__tests__/rojo-runner-fixtures.js";
import { ServeAddress } from "../serve.js";
import {
	ServePlan,
	ServeTarget,
	ServerOutputEvent,
	ServerExitEvent,
	ServerReadyEvent,
} from "../serve-service.js";
import { ServerProbe } from "../server-probe.js";
import { ServerRecords } from "../server-records.js";
import { StartedServer } from "../started-server.js";
import { probeOf } from "./serve-of.js";
import { recordsOf } from "./serve-of.js";
import { instantiationOf } from "../../../platform/instantiation/__tests__/instantiation-of.js";
import { RojoRunner } from "../../runner/rojo-runner.js";

const ROJO_URL = "http://127.0.0.1:34872/api/rojo";

describe("StartedServer", () => {
	let fileSystem: MemoryFileSystemService;
	let processes: MockProcessService;
	let requests: MockRequestService;
	let records: ServerRecords;
	let served: ServerReadyEvent[];
	let said: ServerOutputEvent[];
	let stops: ServerExitEvent[];
	let failures: Error[];
	let connections: string[];
	let restarted: ServerReadyEvent[];
	let refreshes: number;
	let server: StartedServer;

	const config = mockConfig({ file: "/repo/default.rogen.json" });
	const target: ServeTarget = {
		config,
		project: "repo",
		address: new ServeAddress("127.0.0.1", 34872),
	};
	const plan = new ServePlan(
		new MockConfigSelection(),
		{ file: "/bin/rojo", version: "7.7.1" },
		target,
		["--port", "34872"]
	);

	const start = (project: ResolvedConfig = config) => {
		server = instantiationOf(
			[RojoRunner, rojoRunnerOf(fileSystem, processes)],
			[ProcessService, processes]
		).createInstance(
			StartedServer,
			{ ...target, config: project },
			plan,
			probeOf(requests),
			records,
			{
				served: (serving) => served.push(serving),
				said: (message) => said.push(message),
				stopped: (stop) => stops.push(stop),
				failed: (error) => failures.push(error),
				connection: (change) =>
					connections.push(
						`${change.opened ? "opened" : "closed"} ${change.clients}`
					),
				restarted: (serving) => restarted.push(serving),
			},
			async () => {
				refreshes++;
			}
		);
		return processes.spawned[0];
	};

	beforeEach(() => {
		jest.useFakeTimers();
		fileSystem = new MemoryFileSystemService();
		processes = new MockProcessService();
		requests = new MockRequestService();
		records = recordsOf(fileSystem, "/tmp", 4242);
		served = [];
		said = [];
		stops = [];
		failures = [];
		connections = [];
		restarted = [];
		refreshes = 0;
	});

	afterEach(() => {
		server[Symbol.dispose]();
		jest.restoreAllMocks();
		jest.useRealTimers();
	});

	it("should spawn the server on the project file, in the folder of the selection", () => {
		const child = start();

		expect(child.file).toBe("/bin/rojo");
		expect(child.args).toEqual([
			"serve",
			"default.project.json",
			"--port",
			"34872",
		]);
		expect(child.options).toEqual({
			cwd: "/repo",
			env: { RUST_LOG: expect.any(Function) },
		});
	});

	it("should say when the server answers for its project, and record it", async () => {
		start();
		requests.answer(ROJO_URL, {
			projectName: "repo",
			serverVersion: "7.7.1",
			sessionId: "s1",
		});

		expect(server.hasServed).toBe(false);
		await jest.advanceTimersByTimeAsync(250);

		expect(served).toHaveLength(1);
		expect(server.hasServed).toBe(true);
		expect(served[0].info.project).toBe("repo");
		expect(
			await records.recordOf(target.address, served[0].info)
		).toMatchObject({
			projectFile: "/repo/default.project.json",
		});
		await server.unrecord();
		expect(
			await records.recordOf(target.address, served[0].info)
		).toBeUndefined();
	});

	describe("as Studio plugins connect", () => {
		const websocket = (what: string) =>
			`[DEBUG librojo::web::api] WebSocket subscription ${what}\n`;
		const answer = async () => {
			requests.answer(ROJO_URL, {
				projectName: "repo",
				serverVersion: "7.7.1",
				sessionId: "s1",
			});
			await jest.advanceTimersByTimeAsync(250);
		};

		it("should count the connections it is told of, and tell its listener each one", async () => {
			const child = start();
			await answer();

			child.print(websocket("established for session s1"));
			child.print(websocket("established for session s1"));
			child.print(websocket("closed by client"));
			await jest.advanceTimersByTimeAsync(100);

			expect(connections).toEqual(["opened 1", "opened 2", "closed 1"]);
		});

		it("should not count below none", async () => {
			const child = start();
			await answer();

			child.print(websocket("closed by client"));
			await jest.advanceTimersByTimeAsync(100);

			expect(connections).toEqual(["closed 0"]);
		});

		it("should count a plugin that connected before it was seen to answer", async () => {
			const child = start();
			child.print(websocket("established for session s1"));
			await jest.advanceTimersByTimeAsync(100);

			await answer();

			expect(connections).toEqual(["opened 1"]);
		});

		it("should tell nothing of connections that end because it is stopping", async () => {
			const child = start();
			await answer();

			const terminate = child.terminate.bind(child);
			let exit = () => {};
			jest.spyOn(child, "terminate").mockImplementation(async () => {
				child.print(websocket("closed by client"));
				await new Promise<void>((resolve) => {
					exit = resolve;
				});
				return terminate();
			});

			const terminating = server.terminate();
			await jest.advanceTimersByTimeAsync(100);
			exit();
			await terminating;

			expect(connections).toEqual([]);
		});

		it("should not write its record for a connection after it was told to stop", async () => {
			const child = start();
			await answer();
			const write = jest.spyOn(records, "write");

			await server.terminate();
			child.print(websocket("closed by client"));
			await jest.advanceTimersByTimeAsync(100);

			expect(write).not.toHaveBeenCalled();
		});
	});

	it("should say it serves only once its record is written", async () => {
		let finishWrite = () => {};
		jest.spyOn(records, "write").mockReturnValue(
			new Promise<void>((resolve) => {
				finishWrite = resolve;
			})
		);
		start();
		requests.answer(ROJO_URL, {
			projectName: "repo",
			serverVersion: "7.7.1",
		});

		await jest.advanceTimersByTimeAsync(250);
		expect(served).toHaveLength(0);

		finishWrite();
		await jest.advanceTimersByTimeAsync(0);
		expect(served).toHaveLength(1);
	});

	it("should not say it serves when it was stopped while writing its record", async () => {
		let finishWrite = () => {};
		jest.spyOn(records, "write").mockReturnValue(
			new Promise<void>((resolve) => {
				finishWrite = resolve;
			})
		);
		start();
		requests.answer(ROJO_URL, {
			projectName: "repo",
			serverVersion: "7.7.1",
		});
		await jest.advanceTimersByTimeAsync(250);

		await server.terminate();
		finishWrite();
		await jest.advanceTimersByTimeAsync(0);

		expect(served).toHaveLength(0);
	});

	it("should report a failure to write its record, and still say it serves", async () => {
		jest.spyOn(records, "write").mockRejectedValue(new Error("disk full"));
		start();
		requests.answer(ROJO_URL, {
			projectName: "repo",
			serverVersion: "7.7.1",
		});

		await jest.advanceTimersByTimeAsync(250);

		expect(served).toHaveLength(1);
		expect(failures.map((error) => error.message)).toEqual(["disk full"]);
	});

	it("should not take for its own a server recorded for another Rojo while that Rojo runs", async () => {
		processes.running.add(5001);
		await recordsOf(fileSystem, "/tmp", 5000).write(
			target.address,
			{ project: "repo", version: "7.7.1", session: "s1" },
			{ projectFile: "/repo/default.project.json", pid: 5001 }
		);
		start();
		requests.answer(ROJO_URL, {
			projectName: "repo",
			serverVersion: "7.7.1",
			sessionId: "s1",
		});

		await jest.advanceTimersByTimeAsync(2_000);
		expect(served).toEqual([]);
		processes.running.delete(5001);
		await jest.advanceTimersByTimeAsync(1_000);

		expect(served).toHaveLength(1);
	});

	it("should stop without a restart and forget its record when the server it took for its own outlives its Rojo", async () => {
		const child = start();
		requests.answer(ROJO_URL, {
			projectName: "repo",
			serverVersion: "7.7.1",
			sessionId: "s1",
		});
		await jest.advanceTimersByTimeAsync(250);

		child.printError("[ERROR librojo] Address already in use\n");
		child.exit({ code: 1, signal: null });
		await jest.advanceTimersByTimeAsync(0);

		expect(processes.spawned).toHaveLength(1);
		expect(server.hasServed).toBe(false);
		expect(stops).toHaveLength(1);
		expect(stops[0]).toMatchObject({
			kind: "failed",
			failure: { code: "serve.serverExited" },
		});
		expect(
			await records.recordOf(target.address, served[0].info)
		).toBeUndefined();
	});

	it("should not take the server for its own when it was stopped while it looked for the server's record", async () => {
		let finishLookup = () => {};
		jest.spyOn(records, "recordOf").mockReturnValue(
			new Promise((resolve) => {
				finishLookup = () => resolve(undefined);
			})
		);
		const write = jest.spyOn(records, "write");
		start();
		requests.answer(ROJO_URL, {
			projectName: "repo",
			serverVersion: "7.7.1",
			sessionId: "s1",
		});
		await jest.advanceTimersByTimeAsync(250);

		await server.terminate();
		finishLookup();
		await jest.advanceTimersByTimeAsync(0);

		expect(served).toEqual([]);
		expect(server.hasServed).toBe(false);
		expect(write).not.toHaveBeenCalled();
	});

	it("should report a failure to ask whether the server answers", async () => {
		jest.spyOn(ServerProbe.prototype, "probe").mockRejectedValue(
			new Error("no sockets left")
		);
		start();

		await jest.advanceTimersByTimeAsync(250);

		expect(failures.map((error) => error.message)).toEqual([
			"no sockets left",
		]);
		expect(served).toEqual([]);
	});

	it("should keep asking while it answers for another project", async () => {
		start();
		requests.answer(ROJO_URL, {
			projectName: "other",
			serverVersion: "7.7.1",
		});

		await jest.advanceTimersByTimeAsync(2_000);

		expect(served).toEqual([]);
		expect(requests.requested.length).toBeGreaterThan(2);
	});

	it("should ask again after 200ms, then at doubling gaps up to one second", async () => {
		start();
		const askedAfter = async (ms: number) => {
			await jest.advanceTimersByTimeAsync(ms);
			return requests.requested.filter((url) => url === ROJO_URL).length;
		};

		expect(await askedAfter(199)).toBe(0);
		expect(await askedAfter(1)).toBe(1);
		expect(await askedAfter(399)).toBe(1);
		expect(await askedAfter(1)).toBe(2);
		expect(await askedAfter(799)).toBe(2);
		expect(await askedAfter(1)).toBe(3);
		expect(await askedAfter(999)).toBe(3);
		expect(await askedAfter(1)).toBe(4);
		expect(await askedAfter(999)).toBe(4);
		expect(await askedAfter(1)).toBe(5);
	});

	it("should say once, after ten seconds, that the server has not answered", async () => {
		start();

		await jest.advanceTimersByTimeAsync(9_000);
		expect(said).toEqual([]);
		await jest.advanceTimersByTimeAsync(30_000);

		expect(said).toEqual([
			{
				target,
				message: {
					severity: "warning",
					text: "Rojo hasn't answered on port 34872 yet; still waiting.",
				},
			},
		]);
		expect(requests.requested.length).toBeGreaterThan(20);
	});

	it("should say what else answers on the port when it is not the server for the project", async () => {
		start();
		requests.answer(ROJO_URL, {
			projectName: "other",
			serverVersion: "7.7.1",
		});

		await jest.advanceTimersByTimeAsync(12_000);

		expect(said).toHaveLength(1);
		expect(said[0].message.text).toContain(
			"port 34872 is answered by something other than Rojo"
		);
	});

	it("should not warn once the server answers", async () => {
		start();
		requests.answer(ROJO_URL, {
			projectName: "repo",
			serverVersion: "7.7.1",
		});

		await jest.advanceTimersByTimeAsync(20_000);

		expect(said).toEqual([]);
	});

	const answerAs = (project: string) =>
		requests.answer(ROJO_URL, {
			projectName: project,
			serverVersion: "7.7.1",
			sessionId: "s1",
		});

	const broke = {
		target,
		message: { severity: "error", text: "it broke" },
	};

	it("should pass on what the server says once it serves", async () => {
		const child = start();
		child.print("[ERROR rojo] it broke\n");
		await jest.advanceTimersByTimeAsync(60);
		expect(said).toEqual([]);

		answerAs("repo");
		await jest.advanceTimersByTimeAsync(250);
		child.print("[ERROR rojo] it broke again\n");
		await jest.advanceTimersByTimeAsync(60);

		expect(said).toEqual([
			broke,
			{ ...broke, message: { ...broke.message, text: "it broke again" } },
		]);
	});

	it("should pass on what the server said before it stops on purpose", async () => {
		const child = start();
		child.print("[ERROR rojo] it broke\n");
		await jest.advanceTimersByTimeAsync(60);

		await server.terminate();

		expect(said).toEqual([broke]);
	});

	it("should pass on what the server said before it stops without failing", async () => {
		const child = start();
		child.print("[ERROR rojo] it broke\n");
		await jest.advanceTimersByTimeAsync(60);

		child.exit({ code: 0, signal: null });

		expect(said).toEqual([broke]);
		expect(stops[0].kind).toBe("stopped");
	});

	it("should hold what the server said before it failed until told to show it", async () => {
		const child = start();
		child.print("[ERROR rojo] it broke\n");
		await jest.advanceTimersByTimeAsync(60);

		child.exit({ code: 1, signal: null });
		expect(said).toEqual([]);
		server.release(true);

		expect(said).toEqual([broke]);
	});

	it("should drop what the server said before it failed when told not to show it", async () => {
		const child = start();
		child.print("[ERROR rojo] it broke\n");
		await jest.advanceTimersByTimeAsync(60);

		child.exit({ code: 1, signal: null });
		server.release(false);
		server.release(true);

		expect(said).toEqual([]);
	});

	it("should stop with the server's code and why when it exits on its own", () => {
		const child = start();
		child.print("[ERROR rojo] it broke\n");

		child.exit({ code: 3, signal: null });

		expect(stops).toHaveLength(1);
		expect(stops[0]).toMatchObject({
			kind: "failed",
			failure: {
				code: "serve.serverExited",
				message:
					"Rojo stopped serving repo with exit code 3; see what it said above.",
			},
		});
	});

	it("should say it stopped without saying why when it printed nothing", () => {
		start().exit({ code: 1, signal: null });

		expect(stops[0]).toMatchObject({
			failure: { message: expect.stringContaining("without saying why") },
		});
	});

	it("should stop without a failure when Ctrl+C ended it", () => {
		start().exit({ code: 130, signal: null, interrupted: true });

		expect(stops).toHaveLength(1);
		expect(stops[0]).not.toHaveProperty("failure");
		expect(stops[0].kind).toBe("interrupted");
	});

	it("should name the signal when a signal ended it", () => {
		start().exit({ code: null, signal: "SIGKILL" });

		expect(stops[0]).toMatchObject({
			failure: {
				message: expect.stringContaining(
					"stopped serving repo with signal SIGKILL"
				),
			},
		});
	});

	it("should stop without a failure when it exits cleanly on its own", () => {
		start().exit({ code: 0, signal: null });

		expect(stops).toHaveLength(1);
		expect(stops[0]).not.toHaveProperty("failure");
		expect(stops[0].kind).toBe("stopped");
	});

	it("should fail when a signal from someone else ended it", () => {
		start().exit({ code: null, signal: "SIGTERM" });

		expect(stops[0]).toMatchObject({
			kind: "failed",
			failure: { code: "serve.serverExited" },
		});
	});

	it("should show a Windows status code in hex", () => {
		start().exit({ code: 0xc0000005, signal: null });

		expect(stops[0]).toMatchObject({
			failure: {
				message: expect.stringContaining("exit code 0xC0000005"),
			},
		});
	});

	it("should fail when it couldn't start", () => {
		start().exit({
			code: null,
			signal: null,
			error: new Error("spawn rojo ENOENT"),
		});

		expect(stops[0]).toMatchObject({
			failure: {
				message: "Rojo couldn't start to serve repo: spawn rojo ENOENT",
			},
		});
	});

	it("should report no stop for a server it was told to terminate", async () => {
		const child = start();

		await server.terminate();

		expect(child.terminated).toBe(true);
		expect(stops).toEqual([]);
	});

	it("should stop asking its port once it is terminated", async () => {
		start();
		await server.terminate();

		await jest.advanceTimersByTimeAsync(3_000);

		expect(requests.requested).toEqual([]);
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
			await jest.advanceTimersByTimeAsync(1_000);
		};
		const crash = async (index: number) => {
			requests.responses.delete(ROJO_URL);
			processes.spawned[index].printError(crashText);
			processes.spawned[index].exit({ code: 1, signal: null });
			await jest.advanceTimersByTimeAsync(0);
		};

		it("should rewrite, start it again on the same port, and say so once it serves, recording the new process", async () => {
			start();
			await answer("s1");

			await crash(0);
			await answer("s2");

			expect(refreshes).toBe(1);
			expect(processes.spawned[1].args).toEqual(
				processes.spawned[0].args
			);
			expect(served).toHaveLength(1);
			expect(restarted).toHaveLength(1);
			expect(restarted[0].info.session).toBe("s2");
			expect(stops).toEqual([]);
			expect(
				await records.recordOf(target.address, restarted[0].info)
			).toMatchObject({ pid: processes.spawned[1].pid });
		});

		it("should start a Rojo that answered without a session again, without asking whether it outlived its exit", async () => {
			start();
			requests.answer(ROJO_URL, {
				projectName: "repo",
				serverVersion: "7.7.1",
			});
			await jest.advanceTimersByTimeAsync(1_000);
			requests.requested.length = 0;

			processes.spawned[0].printError(crashText);
			processes.spawned[0].exit({ code: 1, signal: null });
			await jest.advanceTimersByTimeAsync(0);

			expect(requests.requested).toEqual([]);
			expect(refreshes).toBe(1);
			expect(processes.spawned).toHaveLength(2);
			expect(stops).toEqual([]);
		});

		it("should not take the server an earlier Rojo of it served for the restarted one", async () => {
			start();
			await answer("s1");
			await crash(0);

			await answer("s1");
			expect(restarted).toEqual([]);
			await answer("s2");

			expect(restarted).toHaveLength(1);
		});

		it("should know the restarted server by the name its config gives now", async () => {
			start();
			await answer("s1");
			server.follow({ ...target, project: "Game" });

			await crash(0);
			requests.answer(ROJO_URL, {
				projectName: "Game",
				serverVersion: "7.7.1",
				sessionId: "s2",
			});
			await jest.advanceTimersByTimeAsync(11_000);

			expect(restarted).toHaveLength(1);
			expect(
				said.filter(({ message }) => message.severity === "warning")
			).toEqual([]);
		});

		it("should tell that a connected plugin lost it", async () => {
			start();
			await answer("s1");
			processes.spawned[0].print(
				"[DEBUG librojo::web::api] WebSocket subscription established for session s1\n"
			);
			await jest.advanceTimersByTimeAsync(100);

			await crash(0);

			expect(connections).toEqual(["opened 1", "closed 0"]);
		});

		it("should stop as crashed, with a rojo.crashed failure about its config, when its Rojo is given up on", async () => {
			start();
			await answer("s1");
			await crash(0);

			await crash(1);

			expect(stops).toHaveLength(1);
			expect(stops[0]).toMatchObject({
				kind: "crashed",
				failure: {
					code: "rojo.crashed",
					resource: config.file,
				},
			});
		});
	});
});
