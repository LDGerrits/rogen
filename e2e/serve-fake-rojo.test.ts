import { INTERRUPTED_EXIT, WINDOWS } from "./harness.js";
import { jsonLines, useFakeServe } from "./serve-fake-fixtures.js";

const describeOnPosix = WINDOWS ? describe.skip : describe;

describeOnPosix("end to end serve with a fake Rojo", () => {
	const serve = useFakeServe(39000);

	const started = async (args: readonly string[] = []) => {
		const serving = serve.start(args);
		await serving.waitFor(() => {
			expect(serving.output).toMatch(/Serving |"serving"/);
		}, 20_000);
		return serving;
	};

	describe("when Rojo crashes", () => {
		it("should say as JSON that Rojo was started again, and that it serves once more", async () => {
			serve.fake.configure({ launches: [{}, {}] });
			const serving = await started(["--json"]);

			serve.fake.command("crash");

			await serving.waitFor(() => {
				expect(serving.stdout).toContain('"restarted"');
			}, 20_000);
			expect(
				jsonLines(serving.stdout).filter((line) => "restarted" in line)
			).toMatchObject([
				{
					restarted: {
						config: "default.rogen.json",
						project: "Game",
						port: serve.port,
						code: 1,
					},
				},
			]);
			expect(serve.fake.launches()).toBe(2);
			expect(await serving.stop()).toBe(INTERRUPTED_EXIT);
		}, 60_000);

		it("should say as JSON that it gave up when Rojo crashes again before it serves, and exit 1", async () => {
			serve.fake.configure({
				launches: [{}, { noListen: true, crash: true }],
			});
			const serving = await started(["--json"]);

			serve.fake.command("crash");

			expect(await serving.exited).toBe(1);
			const lines = jsonLines(serving.stdout);
			expect(lines.filter((line) => "stopped" in line)).toMatchObject([
				{
					stopped: {
						config: "default.rogen.json",
						reason: "crashed",
						code: 1,
						signal: null,
					},
				},
			]);
			expect(lines.at(-1)).toMatchObject({
				diagnostics: [
					{
						code: "rojo.crashed",
						message:
							"Rojo crashed again right after a restart, so Rogen stopped serving Game:",
					},
				],
			});
		}, 60_000);

		it("should hold what Rojo said until it serves, then show it once", async () => {
			serve.fake.configure({
				say: ["[WARN rojo] Careful with that project."],
			});

			const serving = await started();

			expect(
				serving.output.split(
					"warning: Rojo: Careful with that project."
				)
			).toHaveLength(2);
			expect(await serving.stop()).toBe(INTERRUPTED_EXIT);
		}, 40_000);
	});

	describe("when Rojo ends", () => {
		it("should say that Rojo stopped serving and exit 0 when it exits cleanly", async () => {
			const serving = await started();

			serve.fake.command("exit 0");

			expect(await serving.exited).toBe(0);
			expect(serving.output).toContain("Rojo stopped serving Game.");
			expect(serving.output).toContain("Stopped serving.");
		}, 40_000);

		it("should say as JSON that Rojo exited, and exit 0", async () => {
			const serving = await started(["--json"]);

			serve.fake.command("exit 0");

			expect(await serving.exited).toBe(0);
			expect(
				jsonLines(serving.stdout).filter((line) => "stopped" in line)
			).toMatchObject([
				{
					stopped: {
						config: "default.rogen.json",
						reason: "exited",
						code: 0,
					},
				},
			]);
		}, 40_000);

		it("should point at what Rojo said when it ends with an error before it serves", async () => {
			serve.fake.configure({
				noListen: true,
				exitCode: 3,
				say: ["[ERROR rojo] The project is not for me."],
			});
			const serving = serve.start();

			expect(await serving.exited).toBe(1);
			expect(serving.output).toContain("The project is not for me.");
			expect(serving.output).toContain(
				"Rojo stopped serving Game with exit code 3; see what it said above."
			);
			expect(serving.output).toContain("serve failed.");
		}, 40_000);

		it("should say it didn't say why when Rojo ends with an error and no word", async () => {
			serve.fake.configure({ noListen: true, exitCode: 3 });
			const serving = serve.start();

			expect(await serving.exited).toBe(1);
			expect(serving.output).toContain(
				"Rojo stopped serving Game with exit code 3, without saying why."
			);
		}, 40_000);

		it("should say Rojo couldn't start when the system refuses to run it", async () => {
			serve.fake.configure({ lockAfterVersion: true });
			const serving = serve.start();

			expect(await serving.exited).toBe(1);
			expect(serving.output).toMatch(
				/Rojo couldn't start to serve Game: spawn .*rojo EACCES/
			);
		}, 40_000);
	});

	describe("as Studio connects", () => {
		it("should count the plugins that connect and those still connected", async () => {
			const serving = await started();

			serve.fake.command("connect");
			serve.fake.command("connect");
			serve.fake.command("disconnect");
			serve.fake.command("disconnect");

			await serving.waitFor(() => {
				expect(serving.output).toContain(
					"Studio disconnected from default.rogen.json."
				);
			}, 20_000);
			expect(
				serving.output
					.split("\n")
					.filter((line) => line.includes("Studio "))
					.map((line) => line.trim())
			).toEqual([
				"Studio connected to default.rogen.json.",
				"Studio connected to default.rogen.json (2 connected).",
				"Studio disconnected from default.rogen.json, 1 still connected.",
				"Studio disconnected from default.rogen.json.",
			]);
		}, 40_000);

		it("should say every plugin disconnected when Rojo crashes and is started again", async () => {
			serve.fake.configure({ launches: [{}, {}] });
			const serving = await started(["--json"]);
			serve.fake.command("connect");
			await serving.waitFor(() => {
				expect(serving.stdout).toContain('"connected"');
			}, 20_000);

			serve.fake.command("crash");

			await serving.waitFor(() => {
				expect(serving.stdout).toContain('"restarted"');
			}, 20_000);
			expect(
				jsonLines(serving.stdout)
					.filter((line) => !("write" in line))
					.map((line) => Object.keys(line)[0])
			).toEqual(["serving", "connected", "disconnected", "restarted"]);
			expect(
				jsonLines(serving.stdout).find((line) => "disconnected" in line)
			).toMatchObject({ disconnected: { clients: 0 } });
		}, 60_000);

		it("should print what Rojo says as JSON lines, and leave out its noise", async () => {
			const serving = await started(["--json"]);

			serve.fake.command("say [INFO rojo] Quiet progress.");
			serve.fake.command("say [WARN rojo] Loud trouble.");
			serve.fake.command("say [ERROR rojo] Real trouble.");

			await serving.waitFor(() => {
				expect(serving.stdout).toContain("Real trouble.");
			}, 20_000);
			const said = jsonLines(serving.stdout).filter(
				(line) => "output" in line
			);
			expect(said).toMatchObject([
				{ output: { severity: "warning", message: "Loud trouble." } },
				{ output: { severity: "error", message: "Real trouble." } },
			]);
		}, 40_000);
	});

	describe("how Rojo is started", () => {
		beforeAll(() => {
			delete process.env.RUST_LOG;
		});

		it.each([
			[[], {}, "info,librojo::web=debug", "serve"],
			[["-v"], {}, "info,librojo=debug", "-v"],
			[["-vv"], {}, "info,librojo=trace", "-vv"],
			[[], { RUST_LOG: "warn" }, "warn,librojo::web=debug", "serve"],
		] as const)(
			"should start it with %j and %j as the log filter %s",
			async (args, env, filter, flag) => {
				const serving = serve.start(args, "serve", env);
				await serving.waitFor(() => {
					expect(serving.output).toContain("Serving ");
				}, 20_000);

				expect(serve.fake.logFilters()).toEqual([filter]);
				expect(serve.fake.calls()[0]).toContain(flag);
				expect(serve.fake.calls()[0]).toContain(`--port ${serve.port}`);
			},
			40_000
		);
	});

	describe("while Rojo is slow to answer", () => {
		it("should warn after ten seconds that Rojo hasn't answered, and serve once it does", async () => {
			serve.fake.configure({ listenAfterMs: 12_000 });
			const serving = serve.start();

			await serving.waitFor(() => {
				expect(serving.output).toContain(
					`Rojo hasn't answered on port ${serve.port} yet; still waiting.`
				);
			}, 20_000);
			expect(serving.output).not.toContain("Serving ");
			await serving.waitFor(() => {
				expect(serving.output).toContain("Serving ");
			}, 20_000);
			expect(serving.output.match(/still waiting/g)).toHaveLength(1);
		}, 60_000);

		it("should warn that something else answers on the port when what answers is not Rojo", async () => {
			serve.fake.configure({ body: "other" });
			const serving = serve.start();

			await serving.waitFor(() => {
				expect(serving.output).toContain(
					`port ${serve.port} is answered by something other than Rojo serving Game, so Game may not be served there. Stop what holds it, or give it another port.`
				);
			}, 20_000);
			expect(serving.output).not.toContain("Serving ");
		}, 60_000);

		it("should not take a Rojo serving another project for its own", async () => {
			serve.fake.configure({ project: "Elsewhere" });
			const serving = serve.start();

			await serving.waitFor(() => {
				expect(serving.output).toContain(
					`port ${serve.port} is answered by something other than Rojo serving Game`
				);
			}, 20_000);
			expect(serving.output).not.toContain("Serving ");
		}, 60_000);
	});
});
