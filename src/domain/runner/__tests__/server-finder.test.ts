import path from "path";
import { MemoryFileSystemService } from "../../../platform/file-system/memory-file-system-service.js";
import { MockProcessService } from "../../../platform/process/__tests__/mock-process-service.js";
import { CoreToolLocator } from "../../toolchain/core-tool-locator.js";
import { MockEnvironmentService } from "../../../platform/environment/__tests__/mock-environment-service.js";
import { ok } from "../../../base/result.js";
import { ServerFinder } from "../server-finder.js";
import { VersionCheck } from "../version-check.js";
import { toolchainOf } from "../../toolchain/__tests__/toolchain-of.js";

const ROJO_VERSION = { code: 0, stdout: "Rojo 7.7.1\n", stderr: "" };

const rokitRojo = "/home/me/.rokit/bin/rojo";

describe("ServerFinder", () => {
	let fs: MemoryFileSystemService;
	let processes: MockProcessService;
	let finder: ServerFinder;

	const find = () =>
		finder.find("/repo/game", "/repo/game/default.rogen.json");

	const diagnosticOf = async () => {
		const result = await find();
		if (result.isOk()) throw new Error("expected a failure");
		return result.error.diagnostics[0];
	};

	const locatorOf = () =>
		new CoreToolLocator(
			processes,
			fs,
			new MockEnvironmentService("/repo", undefined, false, "/home/me")
		);

	beforeEach(async () => {
		fs = new MemoryFileSystemService();
		await fs.createDirectory("/repo/game");
		processes = new MockProcessService();
		finder = new ServerFinder(toolchainOf(fs), processes, locatorOf());
	});

	it("should run the server the project pins, by the name it pins it as", async () => {
		await fs.writeFile(
			"/repo/game/rokit.toml",
			'[tools]\nrojo7 = "rojo-rbx/rojo@7.7.1"\n'
		);
		processes.installed.set("rojo7", "/bin/rojo7");
		processes.outputs.set("/bin/rojo7", ROJO_VERSION);

		const tool = (await find()).unwrap();

		expect(tool).toEqual({
			file: "/bin/rojo7",
			version: "7.7.1",
		});
		expect(processes.execs).toEqual([
			{ file: "/bin/rojo7", args: ["--version"], cwd: "/repo/game" },
		]);
	});

	it("should look in Rokit's bin folder when the PATH has no server", async () => {
		await fs.writeFile(rokitRojo, "");
		processes.outputs.set(path.normalize(rokitRojo), ROJO_VERSION);
		finder = new ServerFinder(toolchainOf(fs), processes, locatorOf());

		const tool = (await find()).unwrap();

		expect(tool.file).toEqual(rokitRojo);
	});

	it("should prefer the server on the PATH to Rokit's", async () => {
		await fs.writeFile("/home/me/.rokit/bin/rojo", "");
		processes.installed.set("rojo", "/usr/bin/rojo");
		processes.outputs.set("/usr/bin/rojo", ROJO_VERSION);
		finder = new ServerFinder(toolchainOf(fs), processes, locatorOf());

		expect((await find()).unwrap().file).toEqual("/usr/bin/rojo");
	});

	it("should let the caller end the version check", async () => {
		processes.installed.set("rojo", "/usr/bin/rojo");
		processes.outputs.set("/usr/bin/rojo", ROJO_VERSION);
		const controller = new AbortController();

		await finder.find("/repo/game", "/repo/game", controller.signal);

		expect(processes.execs[0].signal).toBe(controller.signal);
	});

	describe("the version check", () => {
		let checks: VersionCheck[];

		beforeEach(() => {
			processes.installed.set("rojo", "/usr/bin/rojo");
			checks = [];
			finder.onDidStartCheck((check) => checks.push(check));
		});

		it("should report the check from its start, with what the program prints on stderr, to its end", async () => {
			const printed: string[] = [];
			let ended = false;
			finder.onDidStartCheck((check) => {
				check.onDidPrint((line) => printed.push(line));
				check.onDidEnd(() => (ended = true));
			});
			processes.exec = async (_file, _args, options) => {
				expect(checks).toHaveLength(1);
				expect(ended).toBe(false);
				options.onStderrLine?.("Installing rojo v7.7.1...");
				return ok(ROJO_VERSION);
			};

			expect((await find()).unwrap().version).toBe("7.7.1");
			expect(checks[0].command).toBe("rojo --version");
			expect(checks[0].timeoutSeconds).toBe(60);
			expect(printed).toEqual(["Installing rojo v7.7.1..."]);
			expect(ended).toBe(true);
		});

		it("should end the check when the program fails to start", async () => {
			let ended = false;
			finder.onDidStartCheck((check) =>
				check.onDidEnd(() => (ended = true))
			);

			await find();

			expect(ended).toBe(true);
		});

		it("should quote the error a toolchain manager printed after its progress", async () => {
			processes.outputs.set("/usr/bin/rojo", {
				code: 1,
				stdout: "",
				stderr: "Downloading rojo v7.7.1...\nERROR download failed: timed out\n",
			});

			const diagnostic = await diagnosticOf();

			expect(diagnostic.message).toMatch(
				/^'rojo --version' failed: ERROR download failed: timed out\. /
			);
		});

		it("should quote the first line when no line names an error", async () => {
			processes.outputs.set("/usr/bin/rojo", {
				code: 1,
				stdout: "",
				stderr: "No such tool\nRun rokit install\n",
			});

			const diagnostic = await diagnosticOf();

			expect(diagnostic.message).toMatch(
				/^'rojo --version' failed: No such tool\. /
			);
		});
	});

	it("should say to install a server that is pinned but not installed", async () => {
		await fs.writeFile(
			"/repo/rokit.toml",
			'[tools]\nrojo = "rojo-rbx/rojo@7.7.1"\n'
		);
		processes.installed.set("argon", "/usr/bin/argon");

		const diagnostic = await diagnosticOf();

		expect(diagnostic.code).toBe("rojo.notInstalled");
		expect(diagnostic.resource).toEqual("/repo/rokit.toml");
		expect(diagnostic.message).toBe(
			"rokit.toml pins Rojo as rojo, but it isn't installed. Run 'rokit install'."
		);
		expect(diagnostic.fixes).toEqual([
			{ run: { command: "rokit install", cwd: "/repo" } },
		]);
	});

	it("should say how to add Rojo and its plugin when there is no server at all", async () => {
		const diagnostic = await diagnosticOf();

		expect(diagnostic.code).toBe("rojo.notFound");
		expect(diagnostic.resource).toEqual("/repo/game/default.rogen.json");
		expect(diagnostic.message).toEqual(
			"No Rojo found in a toolchain file or on the PATH. Run 'rokit init', then 'rokit add rojo-rbx/rojo', then 'rogen plugin install'."
		);
		expect(diagnostic.fixes).toEqual([
			{ run: { command: "rokit init", cwd: "/repo/game" } },
			{ run: { command: "rokit add rojo-rbx/rojo", cwd: "/repo/game" } },
			{ run: { command: "rogen plugin install", cwd: "/repo/game" } },
		]);
	});

	it("should find a Rojo pinned in a folder above", async () => {
		await fs.writeFile(
			"/repo/aftman.toml",
			'[tools]\nrojo = "rojo-rbx/rojo@7.7.1"\n'
		);
		processes.installed.set("rojo", "/bin/rojo");
		processes.outputs.set("/bin/rojo", ROJO_VERSION);

		expect((await find()).unwrap().file).toEqual("/bin/rojo");
	});

	it("should say that rogen serve only starts Rojo when only Argon is pinned", async () => {
		await fs.writeFile(
			"/repo/game/rokit.toml",
			'[tools]\nargon = "argon-rbx/argon@2.0.24"\n'
		);
		processes.installed.set("argon", "/bin/argon");

		const diagnostic = await diagnosticOf();

		expect(diagnostic.code).toBe("rojo.notFound");
		expect(diagnostic.message).toContain(
			"Argon is pinned, but rogen serve starts only Rojo. Run 'rogen write --watch' and 'argon serve'."
		);
	});

	it("should say nothing of Argon when it is not pinned", async () => {
		expect((await diagnosticOf()).message).not.toContain("Argon");
	});

	it("should say to pin the server by hand in a Foreman file", async () => {
		await fs.writeFile("/repo/foreman.toml", "[tools]\n");

		const diagnostic = await diagnosticOf();

		expect(diagnostic.message).toEqual(
			"No Rojo found in a toolchain file or on the PATH. Pin rojo-rbx/rojo in foreman.toml, install it, then run 'rogen plugin install'."
		);
		expect(diagnostic.fixes).toEqual([
			{ run: { command: "rogen plugin install", cwd: "/repo/game" } },
		]);
	});

	it("should report a server that fails to run, with what it printed", async () => {
		processes.installed.set("rojo", "/home/me/.rokit/bin/rojo");
		processes.outputs.set("/home/me/.rokit/bin/rojo", {
			code: 1,
			stdout: "",
			stderr: "\u001b[31mERROR\u001b[0m Failed to find tool 'rojo' in any project manifest file.\nAdd the tool to a project using 'rokit add'.\n",
		});

		const diagnostic = await diagnosticOf();

		expect(diagnostic.code).toBe("rojo.unusable");
		expect(diagnostic.message).toEqual(
			"'rojo --version' failed: ERROR Failed to find tool 'rojo' in any project manifest file. If Rojo isn't pinned yet, run 'rokit init' and 'rokit add rojo-rbx/rojo'. To set Rojo up by hand, see https://rogen-roblox.vercel.app/docs/v2/installation."
		);
		expect(diagnostic.fixes).toEqual([
			{ run: { command: "rokit init", cwd: "/repo/game" } },
			{ run: { command: "rokit add rojo-rbx/rojo", cwd: "/repo/game" } },
		]);
	});

	it("should offer the install, not a pin, for a pinned server that fails to run", async () => {
		await fs.writeFile(
			"/repo/game/rokit.toml",
			'[tools]\nrojo = "rojo-rbx/rojo@7.7.1"\n'
		);
		processes.installed.set("rojo", "/bin/rojo");

		const diagnostic = await diagnosticOf();

		expect(diagnostic.resource).toEqual("/repo/game/rokit.toml");
		expect(diagnostic.message).toEqual(
			"'rojo --version' failed: spawn /bin/rojo ENOENT. If rokit.toml pins a version that isn't installed here yet, run 'rokit install'. To set Rojo up by hand, see https://rogen-roblox.vercel.app/docs/v2/installation."
		);
		expect(diagnostic.fixes).toEqual([
			{ run: { command: "rokit install", cwd: "/repo/game" } },
		]);
	});

	it("should say that a server which exits cleanly printed no version", async () => {
		await fs.writeFile(
			"/repo/game/rokit.toml",
			'[tools]\nrojo = "rojo-rbx/rojo@7.7.1"\n'
		);
		processes.installed.set("rojo", "/bin/rojo");
		processes.outputs.set("/bin/rojo", { code: 0, stdout: "", stderr: "" });

		const diagnostic = await diagnosticOf();

		expect(diagnostic.message).toEqual(
			"'rojo --version' printed no version. To set Rojo up by hand, see https://rogen-roblox.vercel.app/docs/v2/installation."
		);
	});

	it("should not repeat what a server printed in place of its version", async () => {
		processes.installed.set("rojo", "/bin/rojo");
		processes.outputs.set("/bin/rojo", {
			code: 0,
			stdout: "hello\n",
			stderr: "",
		});

		const diagnostic = await diagnosticOf();

		expect(diagnostic.message).toContain(
			"'rojo --version' printed no version. "
		);
	});
});
