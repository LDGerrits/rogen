import fs from "fs";
import path from "path";
import { RunningProcess, WINDOWS, eventually, invocation } from "./harness.js";
import { useFakeServe } from "./serve-fake-fixtures.js";
import { config } from "./serve-fixtures.js";

const describeOnPosix = WINDOWS ? describe.skip : describe;

describeOnPosix("end to end serve and the ways Rojo and Rogen end", () => {
	const serve = useFakeServe(42000);

	const started = async (args: readonly string[] = []) => {
		const serving = serve.start(args);
		await serving.waitFor(() => {
			expect(serving.output).toMatch(/Serving |"serving"/);
		}, 20_000);
		return serving;
	};

	it("should fail with the signal when something else interrupts Rojo, where Ctrl+C is no sign of a stop", async () => {
		const serving = await started();

		serve.fake.command("interrupt");

		expect(await serving.exited).toBe(1);
		expect(serving.output).toContain(
			"Rojo stopped serving Game with signal SIGINT, without saying why."
		);
		expect(serving.output).toContain("serve failed.");
	}, 40_000);

	it("should stop with Rojo's exit code when the Rojo that serves outlives the shim that started it", async () => {
		serve.fake.configure({ shim: true });
		const serving = await started();

		serve.fake.command("crash");

		expect(await serving.exited).toBe(1);
		expect(serving.output).toContain(
			"Rojo stopped serving Game with exit code 1, without saying why."
		);
		expect(serving.output).not.toContain("restarted");
		expect(serve.fake.launches()).toBe(1);
	}, 40_000);

	it("should give up with the exit code when Rojo ends without a word after it was started again", async () => {
		serve.fake.configure({
			launches: [{}, { noListen: true, exitCode: 3 }],
		});
		const serving = await started();

		serve.fake.command("exit 3");

		expect(await serving.exited).toBe(1);
		expect(serving.output).toContain(
			"Rojo crashed again right after a restart, so Rogen stopped serving Game (exit code 3)."
		);
	}, 40_000);

	it("should stop without starting Rojo again when it is told to while it waits to", async () => {
		serve.fake.configure({ launches: [{}, {}, {}] });
		const serving = await started();
		serve.fake.command("crash");
		await serving.waitFor(() => {
			expect(serving.output).toContain(
				"Rojo crashed, so Rogen restarted"
			);
		}, 20_000);
		serve.fake.command("crash");
		await new Promise((resolve) => setTimeout(resolve, 200));

		expect(await serving.stop()).toBe(130);

		expect(serve.fake.launches()).toBe(2);
		expect(serving.output).toContain("Stopped serving.");
	}, 40_000);

	describe("when Rogen is killed, as Rokit kills it on Ctrl+C", () => {
		it("should end the Rojo that serves", async () => {
			const serving = await started();

			await serving.kill("SIGKILL");

			await eventually(() => {
				expect(serve.fake.running()).toEqual([]);
			}, 10_000);
		}, 40_000);

		it("should kill the Rojo that won't stop once its grace is over", async () => {
			serve.fake.configure({ stubborn: true });
			const serving = await started();

			await serving.kill("SIGKILL");

			await new Promise((resolve) => setTimeout(resolve, 1_000));
			expect(serve.fake.running()).not.toEqual([]);
			await eventually(() => {
				expect(serve.fake.running()).toEqual([]);
			}, 10_000);
		}, 40_000);

		it("should end the Rojo of a build", async () => {
			serve.fake.configure({ hang: true });
			const building = serve.start(["-o", "game.rbxlx"], "build");
			await building.waitFor(() => {
				expect(serve.fake.launches()).toBe(1);
			}, 20_000);

			await building.kill("SIGKILL");

			await eventually(() => {
				expect(serve.fake.running()).toEqual([]);
			}, 10_000);
		}, 40_000);
	});

	it("should end at once when it is told twice, though Rojo keeps running", async () => {
		serve.fake.configure({ stubborn: true });
		const serving = await started();

		void serving.stop();
		await new Promise((resolve) => setTimeout(resolve, 700));
		expect(await serving.stop()).toBe(130);
		expect(serving.output).toContain("Stopping now");
	}, 40_000);

	it("should not restart Rojo for a change that ignores no path it still has", async () => {
		fs.writeFileSync(
			path.join(serve.dir, "default.rogen.json"),
			config(serve.port, { globIgnorePaths: ["src/**/*.skip.luau"] })
		);
		const serving = await started();

		fs.writeFileSync(
			path.join(serve.dir, "default.rogen.json"),
			config(serve.port)
		);

		await serving.waitFor(() => {
			expect(serving.output).toContain("default.rogen.json changed");
		}, 20_000);
		await new Promise((resolve) => setTimeout(resolve, 1_500));
		expect(serve.fake.launches()).toBe(1);
		expect(serving.output).not.toContain("Stopped serving");
	}, 40_000);

	it("should end Rojo with it when a build is stopped", async () => {
		serve.fake.configure({ hang: true });
		const building = serve.start(["-o", "game.rbxlx"], "build");
		await building.waitFor(() => {
			expect(serve.fake.launches()).toBe(1);
		}, 20_000);

		expect(await building.stop()).toBe(130);
	}, 40_000);

	it("should keep the server when the config is renamed to another name that serves the same file", async () => {
		const serving = await started();

		fs.renameSync(
			path.join(serve.dir, "default.rogen.json"),
			path.join(serve.dir, "default.rogen.jsonc")
		);

		await serving.waitFor(() => {
			expect(serving.output).toContain("default.rogen.jsonc added");
		}, 20_000);
		await new Promise((resolve) => setTimeout(resolve, 1_000));
		expect(serve.fake.launches()).toBe(1);
		expect(serving.output).not.toContain("Stopped serving");
	}, 40_000);

	it("should end though what Rojo started keeps its output open", async () => {
		serve.fake.configure({ shim: true, inherit: true });
		const serving = await started();

		serve.fake.command("crash");

		expect(await serving.exited).toBe(1);
		expect(serving.output).toContain(
			"Rojo stopped serving Game with exit code 1, without saying why."
		);
	}, 40_000);

	it("should say as JSON that a build was stopped, when it is stopped while it looks for Rojo", async () => {
		serve.fake.configure({ versionDelayMs: 20_000 });
		const building = serve.start(["-o", "game.rbxlx", "--json"], "build");
		await building.waitFor(() => {
			expect(serve.fake.versionChecks()).toBe(1);
		}, 20_000);

		expect(await building.stop()).toBe(130);
		expect(building.stdout).toContain(
			"build was stopped before it finished."
		);
	}, 40_000);

	it("should stop when what reads its output goes away", async () => {
		const [file, args] = invocation(serve.cli, [
			"write",
			"--watch",
			"--json",
		]);
		const quoted = [file, ...args].map((word) => JSON.stringify(word));
		const piped = new RunningProcess(
			"sh",
			["-c", `${quoted.join(" ")} | head -n 1; echo finished`],
			serve.dir,
			serve.fake.env
		);
		await piped.waitFor(() => {
			expect(piped.output).toContain('"write"');
		}, 20_000);
		fs.writeFileSync(path.join(serve.dir, "src/B.luau"), "");

		await piped.waitFor(() => {
			expect(piped.output).toContain("finished");
		}, 20_000);
		await piped.stop();
	}, 40_000);
});
