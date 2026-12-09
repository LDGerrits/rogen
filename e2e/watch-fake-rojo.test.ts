import fs from "fs";
import path from "path";
import { createFakeRojo } from "./fake-rojo.js";
import {
	INTERRUPTED_EXIT,
	RunningRogen,
	WINDOWS,
	bundleCli,
	createProject,
} from "./harness.js";
import { jsonLines } from "./serve-fake-fixtures.js";

const CONFIG = JSON.stringify({
	sourcePaths: ["src"],
	routes: { server: "ServerScriptService", "*": "ReplicatedStorage" },
});

const describeOnPosix = WINDOWS ? describe.skip : describe;

describeOnPosix("end to end watch with a fake Rojo", () => {
	let bundle: ReturnType<typeof bundleCli>;
	let project: ReturnType<typeof createProject>;
	let fake: ReturnType<typeof createFakeRojo>;
	let session: RunningRogen | undefined;

	const start = (command: string, args: readonly string[]) => {
		session = new RunningRogen(
			bundle.cli,
			project.dir,
			args,
			project.dir,
			command,
			fake.env
		);
		return session;
	};

	const built = (running: RunningRogen, times: number) =>
		running.waitFor(() => {
			expect(running.output.split("Built game.rbxlx.").length).toBe(
				times + 1
			);
		}, 20_000);

	beforeAll(() => {
		bundle = bundleCli();
	});

	afterAll(() => {
		bundle.dispose();
	});

	beforeEach(() => {
		project = createProject({
			"default.rogen.json": CONFIG,
			"src/A.server.luau": "",
		});
		fs.rmSync(path.join(project.dir, "rokit.toml"));
		fake = createFakeRojo();
	});

	afterEach(async () => {
		await session?.stop();
		session = undefined;
		fake.dispose();
		project.dispose();
	});

	describe("build --watch", () => {
		it("should say each build Rojo finishes", async () => {
			const running = start("build --watch", ["-o", "game.rbxlx"]);
			await built(running, 1);

			fake.command("built");

			await built(running, 2);
			expect(await running.stop()).toBe(INTERRUPTED_EXIT);
			expect(running.output).toContain("Stopped watching.");
		}, 40_000);

		it("should say that Rojo crashed and was started again, and build once more", async () => {
			fake.configure({ launches: [{}, {}] });
			const running = start("build --watch", ["-o", "game.rbxlx"]);
			await built(running, 1);

			fake.command("crash");

			await running.waitFor(() => {
				expect(running.output).toContain(
					"Rojo crashed, so Rogen restarted it."
				);
			}, 20_000);
			await built(running, 2);
			expect(fake.launches()).toBe(2);
		}, 40_000);

		it("should stop with Rojo's crash text when it crashes again before it builds", async () => {
			fake.configure({ launches: [{}, { noBuild: true, crash: true }] });
			const running = start("build --watch", ["-o", "game.rbxlx"]);
			await built(running, 1);

			fake.command("crash");

			expect(await running.exited).toBe(1);
			expect(running.output).toContain(
				"Rojo crashed again right after a restart, so Rogen stopped watching project:"
			);
			expect(running.output).toContain(
				"Details: called Result::unwrap() on an Err value"
			);
			expect(running.output).toContain("build --watch failed.");
		}, 40_000);

		it("should say Rojo stopped when it exits", async () => {
			const running = start("build --watch", ["-o", "game.rbxlx"]);
			await built(running, 1);

			fake.command("exit 0");

			expect(await running.exited).toBe(1);
			expect(running.output).toContain(
				"Rojo stopped watching project (exit code 0)."
			);
		}, 40_000);

		it("should say a build that Rojo fails, and keep watching", async () => {
			const running = start("build --watch", ["-o", "game.rbxlx"]);
			await built(running, 1);

			fake.command("say [ERROR rojo] The place can't be built.");

			await running.waitFor(() => {
				expect(running.output).toContain("The place can't be built.");
			}, 20_000);
			fake.command("built");
			await built(running, 2);
			expect(await running.stop()).toBe(INTERRUPTED_EXIT);
		}, 40_000);

		it("should say as JSON that Rojo built, and nothing of a crash and restart", async () => {
			fake.configure({ launches: [{}, {}] });
			const running = start("build --watch", [
				"-o",
				"game.rbxlx",
				"--json",
			]);
			await running.waitFor(() => {
				expect(running.stdout).toContain('"rojo"');
			}, 20_000);

			fake.command("crash");

			await running.waitFor(() => {
				expect(
					jsonLines(running.stdout).filter((line) => "rojo" in line)
				).toHaveLength(2);
			}, 20_000);
			expect(
				jsonLines(running.stdout).filter(
					(line) => !("write" in line) && !("rojo" in line)
				)
			).toEqual([]);
		}, 40_000);

		it("should say as JSON that Rojo failed a build", async () => {
			const running = start("build --watch", [
				"-o",
				"game.rbxlx",
				"--json",
			]);
			await running.waitFor(() => {
				expect(running.stdout).toContain('"rojo"');
			}, 20_000);

			fake.command("say [ERROR rojo] The place can't be built.");

			await running.waitFor(() => {
				expect(running.stdout).toContain('"outcome":"failed"');
			}, 20_000);
		}, 40_000);
	});

	describe("sourcemap --watch", () => {
		it("should print what Rojo prints, and say that Rojo crashed", async () => {
			fake.configure({ launches: [{}, {}] });
			const running = start("sourcemap --watch", []);
			await running.waitFor(() => {
				expect(running.stdout).toContain('{"name":"Game"}');
			}, 20_000);

			fake.command("crash");

			await running.waitFor(() => {
				expect(running.output).toContain(
					"Rojo crashed, so Rogen restarted it."
				);
				expect(running.stdout.split('{"name":"Game"}')).toHaveLength(3);
			}, 20_000);
		}, 40_000);
	});
});
