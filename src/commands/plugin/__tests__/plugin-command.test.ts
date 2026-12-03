import { UsageError } from "../../../base/errors.js";
import "../plugin-command.js";
import "../../help/help-command.js";
import { commandHarness } from "../../__tests__/command-harness.js";
import { ResultError } from "../../../base/result.js";
import { MockLogService } from "../../../platform/log/__tests__/mock-log-service.js";
import { MockLifecycleService } from "../../../platform/lifecycle/__tests__/mock-lifecycle-service.js";
import { MockProcessService } from "../../../platform/process/__tests__/mock-process-service.js";
import { MemoryFileSystemService } from "../../../platform/file-system/memory-file-system-service.js";

describe("plugin command", () => {
	let fs: MemoryFileSystemService;
	let processes: MockProcessService;

	const start = (positionals: string[], options: { json?: boolean } = {}) => {
		const log = new MockLogService();
		const running = commandHarness({ fs, log, processes }).run("plugin", {
			positionals,
			options,
		});
		return { log, running };
	};

	const spawnedCount = async (count: number) => {
		for (let i = 0; i < 50 && processes.spawned.length < count; i++)
			await new Promise((resolve) => setImmediate(resolve));
		return processes.spawned;
	};

	beforeEach(async () => {
		fs = new MemoryFileSystemService();
		await fs.createDirectory("/repo");
		processes = new MockProcessService();
		processes.installed.set("rojo", "/bin/rojo");
		processes.outputs.set("/bin/rojo", {
			code: 0,
			stdout: "Rojo 7.7.1\n",
			stderr: "",
		});
	});

	it.each([
		["install", "Installed Rojo's plugin."],
		["uninstall", "Removed Rojo's plugin."],
	])(
		"should run Rojo's plugin %s, show what it said, and say in one line what it did",
		async (action, said) => {
			const { log, running } = start([action]);
			const [rojo] = await spawnedCount(1);
			rojo.print("Done\n");
			rojo.exit({ code: 0, signal: null });

			expect((await running).isOk()).toBe(true);
			expect(rojo.args).toEqual(["plugin", action]);
			expect(rojo.options.cwd).toEqual("/repo");
			expect(log.lines).toEqual(["info: Rojo: Done", `success: ${said}`]);
		}
	);

	it.each([[[]], [["update"]]])(
		"should say what it takes when given %j",
		async (positionals) => {
			const { running } = start(positionals);

			expect(((await running) as ResultError<Error>).error.message).toBe(
				"'rogen plugin' takes install, uninstall or help."
			);
			expect(processes.spawned).toEqual([]);
		}
	);

	it("should say an extra argument is one when given install", async () => {
		const { running } = start(["install", "extra"]);

		expect(((await running) as ResultError<Error>).error.message).toBe(
			"'rogen plugin install' takes no argument, and 'extra' is one."
		);
		expect(processes.spawned).toEqual([]);
	});

	it.each([
		["instal", "install"],
		["unistall", "uninstall"],
	])(
		"should suggest the subcommand closest to %j",
		async (action, suggestion) => {
			const { running } = start([action]);

			expect(((await running) as ResultError<Error>).error).toEqual(
				new UsageError(
					"'rogen plugin' takes install, uninstall or help.",
					`Did you mean 'rogen plugin ${suggestion}'?`
				)
			);
		}
	);

	it.each([[["help"]], [["help", "install"]], [["help", "uninstall"]]])(
		"should print its own help for %j, without running Rojo",
		async (positionals) => {
			const { log, running } = start(positionals);

			expect((await running).isOk()).toBe(true);
			expect(log.texts("result").join("\n")).toContain(
				"Installs or removes Rojo's Studio plugin"
			);
			expect(processes.spawned).toEqual([]);
		}
	);

	it("should print one JSON document with --json, and Rojo's lines in it", async () => {
		const { log, running } = start(["install"], { json: true });
		const [rojo] = await spawnedCount(1);
		rojo.print("Done\n");
		rojo.exit({ code: 0, signal: null });

		expect((await running).isOk()).toBe(true);
		expect(log.texts("result").map((text) => JSON.parse(text))).toEqual([
			{
				action: "install",
				outcome: "done",
				messages: [{ severity: "info", message: "Done" }],
			},
		]);
		expect(log.on("stdout")).toEqual(log.lines);
	});

	it("should print the failure as the JSON document of an error with --json", async () => {
		const { log, running } = start(["install"], { json: true });
		const [rojo] = await spawnedCount(1);
		rojo.exit({ code: 1, signal: null });

		expect((await running).isErr()).toBe(true);
		expect(log.texts("result").map((text) => JSON.parse(text))).toEqual([
			{
				action: "install",
				outcome: "failed",
				messages: [],
				diagnostics: [
					expect.objectContaining({ code: "rojo.commandFailed" }),
				],
			},
		]);
	});

	it("should print a cancelled document when a signal stops it, with --json", async () => {
		const lifecycle = new MockLifecycleService();
		const log = new MockLogService();
		const running = commandHarness({ fs, log, processes, lifecycle }).run(
			"plugin",
			{ positionals: ["install"], options: { json: true } }
		);
		const [rojo] = await spawnedCount(1);

		lifecycle.shutdown("SIGTERM");

		expect((await running).isErr()).toBe(true);
		expect(rojo.terminated).toBe(true);
		expect(log.texts("result").map((text) => JSON.parse(text))).toEqual([
			{
				action: "install",
				outcome: "failed",
				messages: [],
				error: {
					kind: "cancelled",
					message: "plugin install was stopped before it finished.",
				},
			},
		]);
	});

	it("should print its lines on stdout, as Rojo does", async () => {
		const { log, running } = start(["install"]);
		const [rojo] = await spawnedCount(1);
		rojo.exit({ code: 0, signal: null });
		await running;

		expect(log.on("stdout")).toEqual(log.lines);
		expect(log.texts("success")).toHaveLength(1);
	});

	it("should report the failure when Rojo fails", async () => {
		const { running } = start(["install"]);
		const [rojo] = await spawnedCount(1);
		rojo.print("[ERROR rojo] Your platform is not currently supported\n");
		rojo.exit({ code: 1, signal: null });

		expect(((await running) as ResultError<Error>).error.message).toContain(
			"Rojo couldn't run 'rojo plugin install': (rojo.commandFailed)\n  Your platform is not currently supported"
		);
	});

	it("should fail when no Rojo is found", async () => {
		processes.installed.clear();

		const { running } = start(["install"]);

		expect((await running).isErr()).toBe(true);
		expect(processes.spawned).toEqual([]);
	});

	it("should print no Rojo found as diagnostics in the JSON document with --json", async () => {
		processes.installed.clear();

		const { log, running } = start(["install"], { json: true });

		expect((await running).isErr()).toBe(true);
		expect(log.texts("result").map((text) => JSON.parse(text))).toEqual([
			{
				action: "install",
				outcome: "failed",
				messages: [],
				diagnostics: [
					expect.objectContaining({ code: "rojo.notFound" }),
				],
			},
		]);
	});
});
