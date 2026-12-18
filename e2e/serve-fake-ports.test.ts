import fs from "fs";
import path from "path";
import { WINDOWS, writeProjectFile } from "./harness.js";
import {
	endedPid,
	jsonLines,
	pretendRojoProcess,
	useFakeServe,
	writeServeRecord,
} from "./serve-fake-fixtures.js";
import { config } from "./serve-fixtures.js";

const describeOnPosix = WINDOWS ? describe.skip : describe;

describeOnPosix("end to end serve and the port it needs", () => {
	const serve = useFakeServe(40000);

	const projectFile = () => path.join(serve.dir, "default.project.json");

	describe("when something holds the port", () => {
		it("should refuse a port that a process other than Rojo holds", async () => {
			await serve.holdPort(serve.port);
			const serving = serve.start();

			expect(await serving.exited).toBe(1);
			expect(serving.output).toContain(
				`Port ${serve.port} is held by another process. Stop it, change the servePort in default.rogen.json, or run 'rogen serve --port ${serve.port + 1}'.`
			);
			expect(serve.fake.launches()).toBe(0);
		}, 40_000);

		it("should refuse a port that a record of no process names, without a fix when the next ports don't exist", async () => {
			await serve.holdPort(65535);
			const serving = serve.start(["--port", "65535"]);

			expect(await serving.exited).toBe(1);
			expect(serving.output).toContain(
				"Port 65535 is held by another process. Stop it or run 'rogen serve --port <port>'."
			);
		}, 40_000);

		it("should refuse a Rojo whose record names no serve that is running", async () => {
			await serve.pretendRojo(serve.port, "Game", "stale");
			writeServeRecord(serve.records, {
				port: serve.port,
				project: "Game",
				session: "stale",
				projectFile: projectFile(),
				owner: await endedPid(),
				pid: await endedPid(),
			});
			const serving = serve.start();

			expect(await serving.exited).toBe(1);
			expect(serving.output).toContain(
				`Port ${serve.port} is held by another process (Rojo serving Game).`
			);
			expect(serve.fake.launches()).toBe(0);
		}, 40_000);

		it("should refuse a Rojo whose record names no owner", async () => {
			await serve.pretendRojo(serve.port, "Game", "unowned");
			writeServeRecord(serve.records, {
				port: serve.port,
				project: "Game",
				session: "unowned",
				projectFile: projectFile(),
			});
			const serving = serve.start();

			expect(await serving.exited).toBe(1);
			expect(serving.output).toContain(
				`Port ${serve.port} is held by another process (Rojo serving Game).`
			);
		}, 40_000);

		it("should end the Rojo that a serve left behind, and say so as JSON", async () => {
			const orphan = await pretendRojoProcess(serve.port, "Game", "left");
			serve.cleanUp(async () => orphan.kill());
			const owner = await endedPid();
			writeServeRecord(serve.records, {
				port: serve.port,
				project: "Game",
				session: "left",
				projectFile: projectFile(),
				owner,
				pid: orphan.pid,
			});
			const serving = serve.start(["--json"]);

			await serving.waitFor(() => {
				expect(serving.stdout).toContain('"serving"');
			}, 20_000);

			expect(
				jsonLines(serving.stdout).find((line) => "orphan" in line)
			).toEqual({
				orphan: {
					config: "default.rogen.json",
					pid: orphan.pid,
					owner,
					ended: true,
				},
			});
			expect(serve.fake.launches()).toBe(1);
		}, 40_000);

		it("should end the Rojo that a serve left behind, and say so", async () => {
			const orphan = await pretendRojoProcess(serve.port, "Game", "left");
			serve.cleanUp(async () => orphan.kill());
			const owner = await endedPid();
			writeServeRecord(serve.records, {
				port: serve.port,
				project: "Game",
				session: "left",
				projectFile: projectFile(),
				owner,
				pid: orphan.pid,
			});
			const serving = serve.start();

			await serving.waitFor(() => {
				expect(serving.output).toContain("Serving ");
			}, 20_000);

			expect(serving.output).toContain(
				`Ended the Rojo (process ${orphan.pid}) that a rogen serve (process ${owner}) left running when it stopped without ending it.`
			);
		}, 40_000);
	});

	describe("when another serve starts first", () => {
		it("should stop and say so when Rojo fails to start while another serve takes the port", async () => {
			serve.fake.configure({
				noListen: true,
				exitAfterMs: 1_500,
				exitCode: 1,
			});
			const serving = serve.start();
			await serving.waitFor(() => {
				expect(serve.fake.launches()).toBe(1);
			}, 20_000);
			await serve.pretendRojo(serve.port, "Game", "winner");

			writeServeRecord(serve.records, {
				port: serve.port,
				project: "Game",
				session: "winner",
				projectFile: projectFile(),
				configFile: path.join(serve.dir, "default.rogen.json"),
				owner: process.pid,
				pid: process.pid,
			});

			expect(await serving.exited).toBe(0);
			expect(serving.output).toContain(
				`default.rogen.json is already served by another rogen serve: Rojo 7.7.1 serves a project named Game at localhost:${serve.port} (session winner).`
			);
			expect(serving.output).toContain(
				"Another rogen serve started serving this project first, so this one stops."
			);
		}, 40_000);

		it("should stop as JSON, naming the serve that won", async () => {
			serve.fake.configure({
				noListen: true,
				exitAfterMs: 1_500,
				exitCode: 1,
			});
			const serving = serve.start(["--json"]);
			await serving.waitFor(() => {
				expect(serve.fake.launches()).toBe(1);
			}, 20_000);
			await serve.pretendRojo(serve.port, "Game", "winner");
			writeServeRecord(serve.records, {
				port: serve.port,
				project: "Game",
				session: "winner",
				projectFile: projectFile(),
				owner: process.pid,
				pid: process.pid,
			});

			expect(await serving.exited).toBe(0);
			expect(
				jsonLines(serving.stdout).filter((line) => "serving" in line)
			).toMatchObject([
				{
					serving: {
						config: "default.rogen.json",
						project: "Game",
						port: serve.port,
						session: "winner",
						alreadyRunning: true,
					},
				},
			]);
		}, 40_000);
	});

	describe("when no port is set", () => {
		it("should serve on Rojo's own port", async () => {
			writeProjectFile(
				serve.dir,
				"default.rogen.json",
				JSON.stringify({
					name: "Game",
					tree: { $className: "DataModel" },
					routes: { "*": "ReplicatedStorage" },
				})
			);
			const serving = serve.start();

			await serving.waitFor(() => {
				expect(serving.output).toContain(
					"Serving Game at localhost:34872"
				);
			}, 20_000);
			expect(
				fs.readFileSync(serve.fake.bin + "/fake-rojo.calls", "utf8")
			).toContain("--port 34872");
		}, 40_000);
	});

	describe("when the servePort moves", () => {
		const moveTo = (port: number) =>
			writeProjectFile(serve.dir, "default.rogen.json", config(port));

		it("should stop serving and say another serve has the new port", async () => {
			const serving = serve.start();
			await serving.waitFor(() => {
				expect(serving.output).toContain("Serving ");
			}, 20_000);
			await serve.pretendRojo(serve.port + 1, "Game", "there");
			writeServeRecord(serve.records, {
				port: serve.port + 1,
				project: "Game",
				session: "there",
				projectFile: projectFile(),
				owner: process.pid,
				pid: process.pid,
			});

			moveTo(serve.port + 1);

			await serving.waitFor(() => {
				expect(serving.output).toContain(
					`default.rogen.json is already served by another rogen serve: Rojo 7.7.1 serves a project named Game at localhost:${serve.port + 1} (session there).`
				);
			}, 20_000);
			expect(serving.output).toContain(
				`Stopped serving default.rogen.json at localhost:${serve.port}: its address changed.`
			);
		}, 60_000);

		it("should say as JSON that the server stopped and that another serve has the new port", async () => {
			const serving = serve.start(["--json"]);
			await serving.waitFor(() => {
				expect(serving.stdout).toContain('"serving"');
			}, 20_000);
			await serve.pretendRojo(serve.port + 1, "Game", "there");
			writeServeRecord(serve.records, {
				port: serve.port + 1,
				project: "Game",
				session: "there",
				projectFile: projectFile(),
				owner: process.pid,
				pid: process.pid,
			});

			moveTo(serve.port + 1);

			await serving.waitFor(() => {
				expect(
					jsonLines(serving.stdout).filter(
						(line) => "serving" in line
					)
				).toHaveLength(2);
			}, 20_000);
			const lines = jsonLines(serving.stdout).filter(
				(line) => "serving" in line || "stopped" in line
			);
			expect(lines).toMatchObject([
				{ serving: { port: serve.port } },
				{ stopped: { reason: "moved" } },
				{
					serving: {
						port: serve.port + 1,
						session: "there",
						alreadyRunning: true,
					},
				},
			]);
		}, 60_000);

		it("should say as JSON that the server stopped when its config is deleted, and when Rogen is stopped", async () => {
			const serving = serve.start(["--json"]);
			await serving.waitFor(() => {
				expect(serving.stdout).toContain('"serving"');
			}, 20_000);

			fs.rmSync(path.join(serve.dir, "default.rogen.json"));

			await serving.waitFor(() => {
				expect(serving.stdout).toContain('"reason":"removed"');
			}, 20_000);
			writeProjectFile(
				serve.dir,
				"default.rogen.json",
				config(serve.port)
			);
			await serving.waitFor(() => {
				expect(
					jsonLines(serving.stdout).filter(
						(line) => "serving" in line
					)
				).toHaveLength(2);
			}, 20_000);
			await serving.stop();

			expect(
				jsonLines(serving.stdout)
					.filter((line) => "stopped" in line)
					.map((line) => (line.stopped as { reason: string }).reason)
			).toEqual(["removed", "shutdown"]);
		}, 60_000);

		it("should keep the server and say once, as JSON, that the new port is held, and move when it is free", async () => {
			const serving = serve.start(["--json"]);
			await serving.waitFor(() => {
				expect(serving.stdout).toContain('"serving"');
			}, 20_000);
			const holder = await serve.holdPort(serve.port + 1);

			moveTo(serve.port + 1);

			await serving.waitFor(() => {
				expect(serving.stdout).toContain('"refused"');
			}, 20_000);
			writeProjectFile(serve.dir, "src/Second.luau");
			await serving.waitFor(() => {
				expect(serving.stdout.split('"write"').length).toBeGreaterThan(
					3
				);
			}, 20_000);
			expect(serving.stdout.match(/"refused"/g)).toHaveLength(1);
			expect(
				jsonLines(serving.stdout).find((line) => "refused" in line)
			).toMatchObject({
				refused: {
					config: "default.rogen.json",
					diagnostics: [{ code: "serve.portTaken" }],
				},
			});

			await holder.close();
			writeProjectFile(serve.dir, "src/Third.luau");

			await serving.waitFor(() => {
				expect(
					jsonLines(serving.stdout).filter(
						(line) => "serving" in line
					)
				).toHaveLength(2);
			}, 20_000);
			expect(
				jsonLines(serving.stdout).find(
					(line) =>
						"stopped" in line &&
						(line.stopped as { reason: string }).reason === "moved"
				)
			).toBeDefined();
		}, 60_000);
	});

	describe("when a path is ignored no more", () => {
		it("should start Rojo again, since it drops an ignored path only then", async () => {
			writeProjectFile(
				serve.dir,
				"default.rogen.json",
				config(serve.port, { globIgnorePaths: ["src/**/*.skip.luau"] })
			);
			writeProjectFile(serve.dir, "src/A.skip.luau");
			const serving = serve.start();
			await serving.waitFor(() => {
				expect(serving.output).toContain("Serving ");
			}, 20_000);

			writeProjectFile(
				serve.dir,
				"default.rogen.json",
				config(serve.port)
			);

			await serving.waitFor(() => {
				expect(serving.output).toContain(
					"Stopped serving default.rogen.json: it no longer ignores a path, which Rojo only drops on a restart."
				);
			}, 20_000);
			await serving.waitFor(() => {
				expect(serve.fake.launches()).toBe(2);
			}, 20_000);
		}, 60_000);
	});
});
