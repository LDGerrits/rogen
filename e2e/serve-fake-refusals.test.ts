import http from "http";
import net from "net";
import { WINDOWS, writeProjectFile } from "./harness.js";
import { jsonLines, useFakeServe } from "./serve-fake-fixtures.js";
import { config } from "./serve-fixtures.js";

const describeOnPosix = WINDOWS ? describe.skip : describe;

const SYNC_RULES = [
	{ pattern: "*.lang", use: "moduleScript", suffix: ".lang" },
];

describeOnPosix("end to end serve and what stops it", () => {
	const serve = useFakeServe(43000);

	describe("when the Rojo is too old for the project", () => {
		beforeEach(() => {
			serve.fake.configure({ version: "7.4.0" });
		});

		it("should refuse to start, and say why", async () => {
			writeProjectFile(
				serve.dir,
				"default.rogen.json",
				config(serve.port, { syncRules: SYNC_RULES })
			);
			const serving = serve.start();

			expect(await serving.exited).toBe(1);
			expect(serving.output).toContain("(rojo.syncRulesUnsupported)");
			expect(serving.output).toContain("serve failed.");
			expect(serve.fake.launches()).toBe(0);
		}, 40_000);

		it("should refuse to start as JSON", async () => {
			writeProjectFile(
				serve.dir,
				"default.rogen.json",
				config(serve.port, { syncRules: SYNC_RULES })
			);
			const serving = serve.start(["--json"]);

			expect(await serving.exited).toBe(1);
			expect(jsonLines(serving.stdout).at(-1)).toMatchObject({
				diagnostics: [{ code: "rojo.syncRulesUnsupported" }],
			});
		}, 40_000);

		it("should keep serving and say why when a change needs a newer Rojo", async () => {
			const serving = serve.start();
			await serving.waitFor(() => {
				expect(serving.output).toContain("Serving ");
			}, 20_000);

			writeProjectFile(
				serve.dir,
				"default.rogen.json",
				config(serve.port, { syncRules: SYNC_RULES })
			);

			await serving.waitFor(() => {
				expect(serving.output).toContain("(rojo.syncRulesUnsupported)");
			}, 20_000);
			expect(serve.fake.launches()).toBe(1);
		}, 40_000);

		it("should say as JSON that a change needs a newer Rojo", async () => {
			const serving = serve.start(["--json"]);
			await serving.waitFor(() => {
				expect(serving.stdout).toContain('"serving"');
			}, 20_000);

			writeProjectFile(
				serve.dir,
				"default.rogen.json",
				config(serve.port, { syncRules: SYNC_RULES })
			);

			await serving.waitFor(() => {
				expect(serving.stdout).toContain("rojo.syncRulesUnsupported");
			}, 20_000);
		}, 40_000);
	});

	describe("the address it serves on", () => {
		it("should find a Rojo that listens on every address as ::", async () => {
			const serving = serve.start(["--address", "::"]);

			await serving.waitFor(() => {
				expect(serving.output).toContain(
					`Serving Game at [::]:${serve.port}`
				);
			}, 20_000);
		}, 40_000);

		it("should refuse an address that is no IP address", async () => {
			const serving = serve.start(["--address", "localhost"]);

			expect(await serving.exited).toBe(2);
			expect(serving.output).toContain(
				`Invalid value "localhost" for '--address': it is not an IP address.`
			);
			expect(serve.fake.launches()).toBe(0);
		}, 40_000);
	});

	describe("when a web server holds the port", () => {
		it("should refuse a port that answers as something other than Rojo", async () => {
			const server = http.createServer((_request, response) => {
				response.statusCode = 404;
				response.end("no");
			});
			await new Promise<void>((resolve) =>
				server.listen(serve.port, "127.0.0.1", resolve)
			);
			serve.cleanUp(
				() =>
					new Promise<void>((resolve) => {
						server.closeAllConnections();
						server.close(() => resolve());
					})
			);
			const serving = serve.start();

			expect(await serving.exited).toBe(1);
			expect(serving.output).toContain(
				`Port ${serve.port} is held by another process.`
			);
		}, 40_000);

		it("should offer no other port when the twenty after it are held too", async () => {
			const servers: net.Server[] = [];
			for (let offset = 0; offset <= 20; offset++) {
				const server = net.createServer((socket) => socket.destroy());
				server.on("error", () => undefined);
				await new Promise<void>((resolve) =>
					server.listen(serve.port + offset, "127.0.0.1", resolve)
				);
				servers.push(server);
			}
			serve.cleanUp(async () => {
				for (const server of servers) server.close();
			});
			const serving = serve.start();

			expect(await serving.exited).toBe(1);
			expect(serving.output).toContain(
				`Port ${serve.port} is held by another process. Stop it, change the servePort in default.rogen.json, or run 'rogen serve --port <port>'.`
			);
		}, 40_000);
	});

	describe("what is said", () => {
		it("should print what Rojo warns about, while sourcemap --watch prints sourcemaps", async () => {
			const watching = serve.start([], "sourcemap --watch");
			await watching.waitFor(() => {
				expect(watching.stdout).toContain('{"name":"Game"}');
			}, 20_000);

			serve.fake.command("say [WARN rojo] The sourcemap is thin.");
			serve.fake.command("say [INFO rojo] Not worth saying.");
			serve.fake.command("built");

			await watching.waitFor(() => {
				expect(watching.stdout.split('{"name":"Game"}')).toHaveLength(
					3
				);
			}, 20_000);
			expect(watching.output).toContain(
				"warning: Rojo: The sourcemap is thin."
			);
			expect(watching.output).not.toContain("Not worth saying");
		}, 40_000);
	});
});
