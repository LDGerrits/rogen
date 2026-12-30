import fs from "fs";
import path from "path";
import { describeWithRojo } from "../src/domain/rojo/__tests__/rojo-cli.js";
import {
	RunningRogen,
	bundleCli,
	createProject,
	outputProblem,
	sourcemapTree,
	writeProjectFile,
	INTERRUPTED_EXIT,
	WINDOWS,
} from "./harness.js";
import { jsonLines } from "./serve-fake-fixtures.js";

const describeOnPosixUser =
	WINDOWS || process.getuid?.() === 0 ? describe.skip : describe;

const CONFIG = JSON.stringify({
	sourcePaths: ["src"],
	routes: { server: "ServerScriptService", "*": "ReplicatedStorage" },
});

describeWithRojo("end to end watch of changes", () => {
	let bundle: ReturnType<typeof bundleCli>;
	let project: ReturnType<typeof createProject>;
	let session: RunningRogen | undefined;

	const tree = (file = "default.project.json") =>
		sourcemapTree(project.dir, file);

	const projectText = () => {
		try {
			return fs.readFileSync(
				path.join(project.dir, "default.project.json"),
				"utf8"
			);
		} catch {
			return "";
		}
	};

	const settled = () => new Promise((resolve) => setTimeout(resolve, 1_000));

	const start = (args: readonly string[] = [], command = "write --watch") => {
		session = new RunningRogen(
			bundle.cli,
			project.dir,
			args,
			project.dir,
			command
		);
		return session;
	};

	const waitFor = <T>(check: () => T | Promise<T>, timeoutMs?: number) =>
		session!.waitFor(check, timeoutMs);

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
	});

	afterEach(async () => {
		await session?.stop();
		session = undefined;
		project.dispose();
	});

	describe("a tsconfig the write reads", () => {
		const COMPILER_OPTIONS = { rootDir: ".", outDir: "out" };

		beforeEach(() => {
			fs.rmSync(path.join(project.dir, "src/A.server.luau"));
			writeProjectFile(
				project.dir,
				"default.rogen.json",
				JSON.stringify({
					sourcePaths: ["src", "lib"],
					routes: { "*": "ReplicatedStorage" },
					compiledPath: "out",
				})
			);
			writeProjectFile(project.dir, "lib/Util.ts");
			writeProjectFile(project.dir, "src/A.ts");
			writeProjectFile(project.dir, "src/A.spec.ts");
			writeProjectFile(
				project.dir,
				"tsconfig.json",
				JSON.stringify({
					compilerOptions: COMPILER_OPTIONS,
					exclude: ["src/**/*.spec.ts"],
				})
			);
		});

		it("should write again when it changes, though it lies outside the source paths", async () => {
			start();
			await waitFor(() => {
				expect(projectText()).toContain('"A"');
			}, 20_000);
			expect(projectText()).not.toContain("A.spec");

			await waitFor(async () => {
				writeProjectFile(
					project.dir,
					"tsconfig.json",
					JSON.stringify({ compilerOptions: COMPILER_OPTIONS })
				);
				await settled();
				expect(projectText()).toContain("A.spec");
			}, 30_000);
		}, 60_000);

		it("should write again when it is deleted", async () => {
			start();
			await waitFor(() => {
				expect(projectText()).toContain('"A"');
			}, 20_000);

			await waitFor(async () => {
				writeProjectFile(
					project.dir,
					"tsconfig.json",
					JSON.stringify({
						compilerOptions: COMPILER_OPTIONS,
						exclude: ["src/**/*.spec.ts"],
					})
				);
				await settled();
				fs.rmSync(path.join(project.dir, "tsconfig.json"));
				await settled();
				expect(projectText()).toContain("A.spec");
			}, 30_000);
		}, 40_000);
	});

	describe("a burst of changes", () => {
		it("should write from a fresh listing when more files change at once than one batch holds", async () => {
			const running = start(["-v"]);
			await waitFor(async () => {
				expect(await tree()).toContain("<- src/A.server.luau");
			});

			for (let file = 0; file < 260; file++)
				writeProjectFile(project.dir, `src/Bulk${file}.luau`);

			await waitFor(async () => {
				expect(await tree()).toContain("<- src/Bulk259.luau");
			}, 20_000);
			await waitFor(() => {
				expect(running.output).toContain("many changes · full rewrite");
				expect(running.output).toMatch(
					/changes came at once, more than 200, so every config is written again from a fresh listing\./
				);
			});
		}, 60_000);
	});

	describe("the output of a compiler", () => {
		it("should check the compiled path again when the compiler writes to it", async () => {
			writeProjectFile(
				project.dir,
				"default.rogen.json",
				JSON.stringify({
					sourcePaths: ["src"],
					routes: { server: "ServerScriptService" },
					compiledPath: "out",
				})
			);
			writeProjectFile(project.dir, "src/Save.server.ts");
			const running = start();
			await waitFor(() => {
				expect(running.output).toContain("(output.nothingEmitted)");
			}, 20_000);

			writeProjectFile(project.dir, "out/Save.server.luau", "return 1");

			await waitFor(() => {
				expect(running.output).toMatch(/\d+ compiled files? changed/);
			}, 20_000);
			await waitFor(async () => {
				expect(await tree()).toContain("<- out/Save.server.luau");
			}, 20_000);
		}, 40_000);
	});

	describe("as JSON", () => {
		it("should print one line per notice about a config that breaks, loads again, comes and goes", async () => {
			const watching = start(["--json"]);
			await waitFor(() => {
				expect(watching.stdout).toContain('"write"');
			});

			writeProjectFile(
				project.dir,
				"default.rogen.json",
				'{ "routes": { "*": "ReplicatedStorage"'
			);
			await waitFor(() => {
				expect(watching.stdout).toContain('"broken"');
			});
			writeProjectFile(project.dir, "default.rogen.json", CONFIG);
			await waitFor(() => {
				expect(watching.stdout).toContain('"recovered"');
			});
			writeProjectFile(
				project.dir,
				"arena.rogen.json",
				JSON.stringify({ name: "Arena", routes: { "*": "Workspace" } })
			);
			await waitFor(() => {
				expect(watching.stdout).toContain('"added"');
			});
			fs.rmSync(path.join(project.dir, "arena.rogen.json"));
			await waitFor(() => {
				expect(watching.stdout).toContain('"removed"');
			});

			const notices = jsonLines(watching.stdout).filter(
				(line) => "notice" in line
			);
			expect(notices).toMatchObject([
				{
					notice: {
						kind: "broken",
						config: "default.rogen.json",
						keptLastValid: true,
						diagnostics: [{ severity: "error" }],
					},
				},
				{ notice: { kind: "recovered", config: "default.rogen.json" } },
				{ notice: { kind: "added", config: "arena.rogen.json" } },
				{ notice: { kind: "removed", config: "arena.rogen.json" } },
			]);
			expect(
				outputProblem(["write", "--watch", "--json"], watching.stdout)
			).toBeUndefined();
		}, 60_000);

		it("should print the build of every write as a line, with build --watch", async () => {
			const watching = start(
				["-o", "game.rbxlx", "--json"],
				"build --watch"
			);
			await waitFor(() => {
				expect(watching.stdout).toContain('"rojo"');
			}, 20_000);

			writeProjectFile(project.dir, "src/B.luau");

			await waitFor(() => {
				expect(
					jsonLines(watching.stdout).filter((line) => "rojo" in line)
				).toHaveLength(2);
			}, 20_000);
			expect(
				jsonLines(watching.stdout).find((line) => "rojo" in line)
			).toMatchObject({
				rojo: {
					command: "build",
					output: path.join(project.dir, "game.rbxlx"),
					outcome: "built",
				},
			});
			expect(
				outputProblem(
					["build", "--watch", "-o", "game.rbxlx", "--json"],
					watching.stdout
				)
			).toBeUndefined();
			expect(await watching.stop()).toBe(INTERRUPTED_EXIT);
		}, 60_000);

		it("should print the sourcemap of every write as a line, with sourcemap --watch", async () => {
			const watching = start(
				["-o", "sourcemap.json", "--json"],
				"sourcemap --watch"
			);
			await waitFor(() => {
				expect(watching.stdout).toContain('"rojo"');
			}, 20_000);

			expect(
				jsonLines(watching.stdout).find((line) => "rojo" in line)
			).toMatchObject({
				rojo: { command: "sourcemap", outcome: "built" },
			});
			expect(
				outputProblem(
					["sourcemap", "--watch", "-o", "sourcemap.json", "--json"],
					watching.stdout
				)
			).toBeUndefined();
		}, 60_000);
	});

	describeOnPosixUser("a folder it cannot read", () => {
		const locked = () => path.join(project.dir, "src/Locked");

		afterEach(() => {
			if (fs.existsSync(locked())) fs.chmodSync(locked(), 0o755);
		});

		it("should say at debug level that it can't watch the folder, and write the files in it once it can be read", async () => {
			writeProjectFile(project.dir, "src/Locked/Early.luau");
			fs.chmodSync(locked(), 0o000);
			const running = start(["-v"]);
			await waitFor(() => {
				expect(running.output).toContain(
					"Can't watch part of the project"
				);
			}, 20_000);

			fs.chmodSync(locked(), 0o755);
			writeProjectFile(project.dir, "src/Locked/Later.luau");

			await waitFor(async () => {
				expect(await tree()).toContain("<- src/Locked/Later.luau");
			}, 20_000);
		}, 60_000);

		it("should warn when the folder is one the compiler writes to", async () => {
			writeProjectFile(
				project.dir,
				"default.rogen.json",
				JSON.stringify({
					sourcePaths: ["src"],
					routes: { "*": "ReplicatedStorage" },
					compiledPath: "out",
				})
			);
			fs.rmSync(path.join(project.dir, "src/A.server.luau"));
			writeProjectFile(project.dir, "src/A.ts");
			writeProjectFile(project.dir, "out/Sealed/A.luau");
			fs.chmodSync(path.join(project.dir, "out/Sealed"), 0o000);
			try {
				const running = start();
				await waitFor(() => {
					expect(running.output).toContain(
						"warning: Can't watch part of the project"
					);
				}, 20_000);
			} finally {
				fs.chmodSync(path.join(project.dir, "out/Sealed"), 0o755);
			}
		}, 60_000);
	});

	describeOnPosixUser("a link that leads back into its own folder", () => {
		it("should write the project again when the link comes and goes", async () => {
			const running = start();
			await waitFor(async () => {
				expect(await tree()).toContain("<- src/A.server.luau");
			}, 20_000);
			await new Promise((resolve) => setTimeout(resolve, 1_000));

			fs.symlinkSync("..", path.join(project.dir, "src/Up"), "dir");
			await waitFor(() => {
				expect(running.output).toContain("1 file changed");
			}, 20_000);
			fs.unlinkSync(path.join(project.dir, "src/Up"));

			await waitFor(() => {
				expect(running.output.split("1 file changed")).toHaveLength(3);
			}, 20_000);
		}, 60_000);
	});

	describe("as sourcemap --watch prints the sourcemap", () => {
		it("should print a config that breaks and loads again, beside the sourcemaps", async () => {
			const watching = start([], "sourcemap --watch");
			await waitFor(() => {
				expect(watching.stdout).toContain('"name"');
			}, 20_000);

			writeProjectFile(
				project.dir,
				"default.rogen.json",
				'{ "routes": { "*": "ReplicatedStorage"'
			);

			await waitFor(() => {
				expect(watching.output).toContain(
					"Still writing from the last valid default.rogen.json."
				);
			});
			expect(watching.stdout).not.toContain("Still writing");
		}, 60_000);

		it("should say a new config that does not load is not written", async () => {
			const watching = start([], "write --watch");
			await waitFor(async () => {
				expect(await tree()).toContain("<- src/A.server.luau");
			});

			writeProjectFile(
				project.dir,
				"arena.rogen.json",
				'{ "routes": { "*": "ReplicatedStorage"'
			);

			await waitFor(() => {
				expect(watching.output).toContain(
					"Not writing arena.rogen.json until it loads."
				);
			});
		}, 60_000);
	});
});
