import fs from "fs";
import path from "path";
import { WINDOWS } from "./harness.js";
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
			expect(serve.fake.launches()).toBe(2);
		}, 20_000);
		serve.fake.command("crash");
		await new Promise((resolve) => setTimeout(resolve, 200));

		expect(await serving.stop()).toBe(130);

		expect(serve.fake.launches()).toBe(2);
		expect(serving.output).toContain("Stopped serving.");
	}, 40_000);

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
});
