import { toShellWord } from "../../../base/path.js";
import { jest } from "@jest/globals";
import path from "path";
import "../init-command.js";
import { RojoServer } from "../../../domain/runner/rojo-server.js";
import { commandHarness } from "../../__tests__/command-harness.js";
import { CancelledError, UsageError } from "../../../base/errors.js";
import { Result, ResultError, err } from "../../../base/result.js";
import { configStructure } from "../../../domain/config/config-structure.js";
import { NativeEnvironmentService } from "../../../platform/environment/native-environment-service.js";
import { cleanProcess } from "../../../platform/environment/__tests__/clean-process.js";
import {
	FileSystemService,
	FileType,
} from "../../../platform/file-system/file-system-service.js";
import { CoreConfigService } from "../../../domain/config/core-config-service.js";
import { ReloadableSelection } from "../../../domain/config/config-service.js";
import { ConfigChecks } from "../../../domain/config/config-checks.js";
import { SyncDescriptor } from "../../../platform/instantiation/sync-descriptor.js";
import { EnvironmentService } from "../../../platform/environment/environment-service.js";
import { InstantiationService } from "../../../platform/instantiation/instantiation-service.js";
import { MemoryFileSystemService } from "../../../platform/file-system/memory-file-system-service.js";
import { MockProcessService } from "../../../platform/process/__tests__/mock-process-service.js";
import { MockLogService } from "../../../platform/log/__tests__/mock-log-service.js";
import { MockLifecycleService } from "../../../platform/lifecycle/__tests__/mock-lifecycle-service.js";
import { PromptService } from "../../../platform/prompt/prompt-service.js";
import {
	ACCEPT_DEFAULT,
	CANCEL,
	MockPromptService,
} from "../../../platform/prompt/__tests__/mock-prompt-service.js";
import { CommandLine } from "../../../platform/environment/args.js";
import { exitCode, exitCodeOf } from "../../../platform/commands/exit-code.js";
import { configFileReaderOf } from "../../../platform/config/__tests__/config-file-reader-of.js";

const readyProcesses = () => {
	const processes = new MockProcessService();
	processes.installed.set("rojo", "/bin/rojo");
	processes.outputs.set("/bin/rojo", {
		code: 0,
		stdout: "Rojo 7.7.1\n",
		stderr: "",
	});
	return processes;
};

describe("init command", () => {
	const cwd = path.resolve("/mock/my-game");
	let memFs: MemoryFileSystemService;

	const runInit = async (
		prompt: PromptService = new MockPromptService([], false),
		log: MockLogService = new MockLogService(),
		options: CommandLine["options"] = {},
		positionals: string[] = [],
		processes: MockProcessService = readyProcesses(),
		lifecycle: MockLifecycleService = new MockLifecycleService(),
		processContext: typeof cleanProcess = cleanProcess
	) => {
		const harness = commandHarness({
			cwd,
			processes,
			lifecycle,
			fs: memFs,
			log,
			prompt,
			environment: new NativeEnvironmentService(
				options,
				cwd,
				processContext
			),
		});
		return harness.run("init", {
			positionals,
			options,
		});
	};

	const write = (file: string, content = "") =>
		memFs.writeFile(path.join(cwd, file), content);
	const read = (file: string) => memFs.readFile(path.join(cwd, file));
	const readJson = async (file: string) => JSON.parse(await read(file));
	const exists = (file: string) => memFs.exists(path.join(cwd, file));
	const errorMessage = (result: Awaited<ReturnType<typeof runInit>>) =>
		(result as ResultError<Error>).error.message;
	const tree = async (folder = "/mock"): Promise<Record<string, string>> => {
		const entries: Record<string, string> = {};
		for (const [name, type] of await memFs.readDirectory(folder)) {
			const at = path.join(folder, name);
			if (type === FileType.Directory) {
				entries[`${at}/`] = "";
				Object.assign(entries, await tree(at));
			} else entries[at] = await memFs.readFile(at);
		}
		return entries;
	};
	const refuseWrite = (suffix: string) => {
		const writeFile = memFs.writeFile.bind(memFs);
		return jest
			.spyOn(memFs, "writeFile")
			.mockImplementation(async (file, content) => {
				if (file.includes(suffix)) throw new Error("disk full");
				return writeFile(file, content);
			});
	};

	beforeEach(async () => {
		memFs = new MemoryFileSystemService();
		await memFs.createDirectory(cwd);
	});

	describe("--json", () => {
		const runJson = async () => {
			const logService = new MockLogService();
			const result = await runInit(
				new MockPromptService([], false),
				logService,
				{ json: true }
			);
			return { result, logService };
		};

		it("should print only the files written, the projects and the next steps as one document", async () => {
			await write("tsconfig.json", "{}");
			await write(
				"package.json",
				JSON.stringify({ devDependencies: { "roblox-ts": "^3.0.0" } })
			);

			const { result, logService } = await runJson();

			expect(result.isOk()).toBe(true);
			expect(logService.texts("result")).toHaveLength(1);
			expect(logService.json()).toEqual({
				changed: true,
				files: [
					{
						file: path.join(cwd, "src/.gitkeep"),
						outcome: "wrote",
					},
					{ file: path.join(cwd, ".gitignore"), outcome: "wrote" },
					{ file: path.join(cwd, "AGENTS.md"), outcome: "wrote" },
					{
						file: path.join(cwd, "default.rogen.json"),
						outcome: "wrote",
					},
				],
				decided: expect.arrayContaining([
					{
						question: "language",
						value: "roblox-ts",
						flag: "--language",
					},
					{
						question: "agentRules",
						value: true,
						flag: "--no-agent-rules",
					},
				]),
				directories: [],
				projects: [
					{
						config: "default.rogen.json",
						projectFile: path.join(cwd, "default.project.json"),
						outcome: "wrote",
						diagnostics: [
							expect.objectContaining({
								code: "tree.mountMissing",
							}),
						],
					},
				],
				routes: [
					{
						config: "default.rogen.json",
						sourcePaths: [path.join(cwd, "src")],
						routes: {
							server: "ServerScriptService",
							client: "StarterPlayer/StarterPlayerScripts",
							shared: "ReplicatedStorage/Shared",
							"*": "ReplicatedStorage/Shared",
						},
					},
				],
				notes: ["Syncing from out, where roblox-ts compiles to."],
				nextSteps: {
					setup: [],
					run: ["npx rbxtsc -w", "rogen serve --json"],
					edits: [
						"Edit default.rogen.json; Rogen generates default.project.json from it.",
						"How folders decide where code goes: https://rogen-roblox.vercel.app/docs/v2/routing",
						"'rogen serve' keeps running, so start it in the background.",
					],
				},
			});
		});

		it("should name no files when a failed write puts the folder back", async () => {
			await write("tsconfig.json", "{}");
			const writeFile = memFs.writeFile.bind(memFs);
			jest.spyOn(memFs, "writeFile").mockImplementation(
				async (file, content) => {
					if (file.includes("AGENTS.md"))
						throw new Error("disk full");
					return writeFile(file, content);
				}
			);

			const { result, logService } = await runJson();

			expect(result.isErr()).toBe(true);
			expect(logService.json()).toEqual({
				changed: false,
				files: [],
				decided: expect.any(Array),
				directories: [],
				error: {
					kind: "io",
					message: "Failed to write AGENTS.md: disk full",
				},
			});
		});
	});

	describe("agent instructions", () => {
		it("should say it added Rogen's rules to an agent file that exists", async () => {
			await write("AGENTS.md", "# Rules\n");
			const logService = new MockLogService();

			await runInit(new MockPromptService([], false), logService);

			expect(logService.lines).toContain(
				"success: Added Rogen's rules to AGENTS.md."
			);
			expect(await memFs.readFile(path.join(cwd, "AGENTS.md"))).toMatch(
				/^# Rules\n\n<!-- rogen -->\n/
			);
		});

		it("should name GEMINI.md when only it holds the rules", async () => {
			await write("GEMINI.md", "<!-- rogen -->\n<!-- /rogen -->\n");
			const logService = new MockLogService();

			await runInit(new MockPromptService([], false), logService, {
				"agent-rules": true,
			});

			expect(logService.lines).toContain(
				"info: Rogen's rules are in GEMINI.md already. A 'rogen write' keeps them current."
			);
		});

		it("should import AGENTS.md into the files made since its rules were added", async () => {
			await write("AGENTS.md", "<!-- rogen -->\n<!-- /rogen -->\n");
			await write("CLAUDE.md", "Use tabs.\n");
			const logService = new MockLogService();

			await runInit(new MockPromptService([], false), logService, {
				"agent-rules": true,
			});

			expect(await memFs.readFile(path.join(cwd, "CLAUDE.md"))).toBe(
				"Use tabs.\n\n@AGENTS.md\n"
			);
			expect(logService.lines).toContain(
				"info: Rogen's rules are in AGENTS.md already. A 'rogen write' keeps them current."
			);
		});

		it("should mark an appended agent file in JSON", async () => {
			await write("CLAUDE.md", "Use tabs.\n");
			const logService = new MockLogService();

			await runInit(new MockPromptService([], false), logService, {
				json: true,
			});

			expect(logService.json().files).toContainEqual({
				file: path.join(cwd, "CLAUDE.md"),
				outcome: "wrote",
				appended: true,
			});
		});
	});

	describe("decided", () => {
		const flagsByQuestion = async (options: CommandLine["options"]) => {
			const logService = new MockLogService();
			await runInit(new MockPromptService([], false), logService, {
				json: true,
				"dry-run": true,
				...options,
			});
			const { decided } = logService.json();
			return Object.fromEntries(
				decided.map(
					({
						question,
						flag,
					}: {
						question: string;
						flag: string;
					}) => [question, flag]
				)
			);
		};

		it("should name the flag that changes each choice", async () => {
			const flags = await flagsByQuestion({});

			expect(flags).toMatchObject({
				kind: "--kind",
				language: "--language",
				sample: "--no-sample",
				agentRules: "--no-agent-rules",
				places: "--places",
			});
		});

		it("should name each default in one line, and point to the help for its flags", async () => {
			const logService = new MockLogService();

			await runInit(new MockPromptService([], false), logService);

			expect(
				logService.lines.find((line) => line.includes("Defaults:"))
			).toBe(
				"info: Defaults: luau, a single place, the Greeter sample, git, agent rules. See 'rogen init --help' to change them."
			);
		});
	});

	describe("output", () => {
		it("should open with a header, leave the files unlisted and close with a result", async () => {
			const logService = new MockLogService();

			await runInit(new MockPromptService([], false), logService);

			expect(logService.lines).toEqual([
				"intro: rogen init",
				`info: Greeter sample in ${path.join("src", "Greeter")}, Rojo's Baseplate in default.rogen.json.`,
				"info: Defaults: luau, a single place, the Greeter sample, git, agent rules. See 'rogen init --help' to change them.",
				"success: Wrote default.project.json.",
				"step: Next steps",
				"info: Run:",
				"info:   rogen serve --json",
				"info: In Studio, press Connect in the Rojo plugin.",
				"info: README.md says where code goes.",
				"info: 'rogen serve' keeps running, so start it in the background.",
				"outro: Wrote 7 files.",
			]);
		});
	});

	describe("first write", () => {
		it("should write the project file of the config it wrote", async () => {
			await write("src/Inventory/Server/Save.luau");

			await runInit();

			expect(
				(await readJson("default.project.json")).tree
					.ServerScriptService.Inventory
			).toBeDefined();
		});

		it("should leave out the warning that the compiler has not run yet", async () => {
			await write("tsconfig.json", "{}");
			const logService = new MockLogService();

			await runInit(new MockPromptService([], false), logService);

			expect(
				logService.lines.filter((line) => line.includes("output."))
			).toEqual([]);
		});

		it("should say what is wrong with the routes it wrote", async () => {
			await write("src/Shop/Server/Hud.client.luau");
			const logService = new MockLogService();

			await runInit(new MockPromptService([], false), logService);

			expect(logService.lines).toContainEqual(
				expect.stringContaining("(tree.deadScript)")
			);
		});

		it("should still write its files when a name of the code stops the write, and fail naming the fix", async () => {
			await write("src/Save.Server.luau");
			const logService = new MockLogService();

			const failed = await runInit(
				new MockPromptService([], false),
				logService
			);

			expect(failed.isErr()).toBe(true);
			expect(
				await memFs.exists(path.join(cwd, "default.rogen.json"))
			).toBe(true);
			expect(logService.lines.join("\n")).toContain(
				`${path.normalize("src/Save.Server.luau")} (write "Save@server.luau", or "Save.server.luau" for a Script)`
			);
			expect(logService.lines.at(-1)).toContain(
				"Fix the errors above and run 'rogen write'."
			);
		});

		it("should fail before it writes in a dry run when the code has an error the write would stop on", async () => {
			await write("src/Inventory/@server");
			await write("src/Inventory/@client");
			await write("src/Inventory/Bag.luau", "return 1");
			const logService = new MockLogService();

			const result = await runInit(
				new MockPromptService([], false),
				logService,
				{ "dry-run": true }
			);

			expect(errorMessage(result)).toContain("(route.markerClash)");
			expect(
				logService.lines.filter((line) => line.includes("reate"))
			).toEqual([]);
		});

		it("should write its files and fail with the code's error in --json", async () => {
			await write("src/Inventory/@server");
			await write("src/Inventory/@client");
			await write("src/Inventory/Bag.luau", "return 1");
			const logService = new MockLogService();

			const result = await runInit(
				new MockPromptService([], false),
				logService,
				{ json: true }
			);
			const document = logService.json() as {
				projects: { diagnostics: { code: string }[] }[];
			};

			expect(result.isErr()).toBe(true);
			expect(await exists("default.rogen.json")).toBe(true);
			expect(document.projects[0].diagnostics).toEqual(
				expect.arrayContaining([
					expect.objectContaining({ code: "route.markerClash" }),
				])
			);
		});

		it("should keep the files and fail when the project file cannot be written", async () => {
			const writeFile = memFs.writeFile.bind(memFs);
			jest.spyOn(memFs, "writeFile").mockImplementation(
				async (file, content) => {
					if (file.includes("default.project.json"))
						throw new Error("disk full");
					return writeFile(file, content);
				}
			);
			const logService = new MockLogService();

			const result = await runInit(
				new MockPromptService([], false),
				logService
			);

			expect(result.isErr()).toBe(true);
			expect(await exists("default.rogen.json")).toBe(true);
			expect(logService.lines).not.toContain("step: Next steps");
		});

		it("should list the project of the config in the JSON document", async () => {
			const logService = new MockLogService();

			await runInit(new MockPromptService([], false), logService, {
				json: true,
			});

			expect(logService.json().projects).toEqual([
				{
					config: "default.rogen.json",
					projectFile: path.join(cwd, "default.project.json"),
					outcome: "wrote",
					diagnostics: [],
				},
			]);
		});
	});

	describe("agent hook", () => {
		const withHook = (logService: MockLogService) =>
			runInit(undefined, logService, { "agent-hook": true });

		it("should write the script and the agent's file without listing them", async () => {
			await write(".claude/keep");
			const logService = new MockLogService();

			await withHook(logService);

			expect(logService.lines.join("\n")).not.toContain("Created");
			expect(await exists(".agents/hooks/rogen-check.mjs")).toBe(true);
		});

		it("should say it added the hook to a file that exists, and list it as appended", async () => {
			await write(".codex/hooks.json", "{}\n");
			const logService = new MockLogService();

			await withHook(logService);

			expect(logService.lines).toContain(
				`success: Added the Rogen hook to ${path.normalize(".codex/hooks.json")}.`
			);
			expect(
				(await readJson(".codex/hooks.json")).hooks.Stop
			).toHaveLength(1);
		});

		it("should restore the script of a registered hook without asking", async () => {
			await write(
				".claude/settings.json",
				JSON.stringify({
					hooks: {
						Stop: [
							{
								hooks: [
									{
										command:
											"node .agents/hooks/rogen-check.mjs",
									},
								],
							},
						],
					},
				})
			);
			const logService = new MockLogService();

			await runInit(new MockPromptService({}), logService);

			expect(await exists(".agents/hooks/rogen-check.mjs")).toBe(true);
			expect(logService.lines).toContain(
				"info: The Rogen hook of Claude Code runs .agents/hooks/rogen-check.mjs, which is missing, so init writes it back."
			);
		});

		it("should restore the script with --agent-hook rather than say the hook is registered", async () => {
			await write(
				".claude/settings.json",
				JSON.stringify({
					hooks: {
						Stop: [{ hooks: [{ command: "x/rogen-check.mjs" }] }],
					},
				})
			);
			const logService = new MockLogService();

			await withHook(logService);

			expect(await exists(".agents/hooks/rogen-check.mjs")).toBe(true);
			expect(logService.lines).toContain(
				"info: The Rogen hook of Claude Code runs .agents/hooks/rogen-check.mjs, which is missing, so init writes it back."
			);
			expect(logService.lines.join("\n")).not.toContain("already");
		});

		it("should leave it out unless given, and say how to add it", async () => {
			await write(".claude/keep");
			const logService = new MockLogService();

			await runInit(new MockPromptService({}), logService);

			expect(await exists(".agents/hooks/rogen-check.mjs")).toBe(false);
			expect(logService.lines).toContain(
				"info: Claude Code is in use here. 'rogen init --agent-hook' adds a hook that reports Rogen's warnings when it ends its turn."
			);
		});
	});

	describe("--dry-run", () => {
		it("should write nothing, and say what it would", async () => {
			const logService = new MockLogService();

			const result = await runInit(
				new MockPromptService([], false),
				logService,
				{ "dry-run": true }
			);

			expect(result.isOk()).toBe(true);
			expect(await exists("default.rogen.json")).toBe(false);
			expect(await exists("AGENTS.md")).toBe(false);
			expect(await exists("src")).toBe(false);
			expect(await exists("default.project.json")).toBe(false);
			expect(logService.lines).toEqual([
				"intro: rogen init",
				`info: Greeter sample in ${path.join("src", "Greeter")}, Rojo's Baseplate in default.rogen.json.`,
				"info: Defaults: luau, a single place, the Greeter sample, git, agent rules. See 'rogen init --help' to change them.",
				"info: Luau, single place, with the Greeter sample",
				"info: ",
				"info: src",
				"info:   server       → ServerScriptService",
				"info:   client       → StarterPlayer/StarterPlayerScripts",
				"info:   shared       → ReplicatedStorage/Shared",
				"info:   other files  → ReplicatedStorage/Shared",
				"info: ",
				"info: Writes   default.rogen.json, .gitignore, README.md, AGENTS.md, src/",
				"success: Would create .gitignore.",
				"success: Would create src/Greeter/shared/Greeting.luau.",
				"success: Would create src/Greeter/server/Greeter.server.luau.",
				"success: Would create src/Greeter/client/Greeter.client.luau.",
				"success: Would create README.md.",
				"success: Would create AGENTS.md.",
				"success: Would create default.rogen.json.",
				"success: Would write default.project.json from default.rogen.json.",
				"outro: Would write 7 files. Nothing was written.",
			]);
		});

		it("should print the same document with dryRun, wouldWrite and the choices it took", async () => {
			const logService = new MockLogService();

			const result = await runInit(
				new MockPromptService([], false),
				logService,
				{ json: true, "dry-run": true }
			);

			expect(result.isOk()).toBe(true);
			const document = logService.json();
			expect(document).toMatchObject({
				changed: false,
				dryRun: true,
				files: [
					{
						file: path.join(cwd, ".gitignore"),
						outcome: "wouldWrite",
					},
					{
						file: path.join(
							cwd,
							"src/Greeter/shared/Greeting.luau"
						),
						outcome: "wouldWrite",
					},
					{
						file: path.join(
							cwd,
							"src/Greeter/server/Greeter.server.luau"
						),
						outcome: "wouldWrite",
					},
					{
						file: path.join(
							cwd,
							"src/Greeter/client/Greeter.client.luau"
						),
						outcome: "wouldWrite",
					},
					{
						file: path.join(cwd, "README.md"),
						outcome: "wouldWrite",
					},
					{
						file: path.join(cwd, "AGENTS.md"),
						outcome: "wouldWrite",
					},
					{
						file: path.join(cwd, "default.rogen.json"),
						outcome: "wouldWrite",
					},
				],
				directories: [],
			});
			expect(document.decided).toContainEqual({
				question: "language",
				value: "luau",
				flag: "--language",
			});
			expect(document.projects).toBeUndefined();
			expect(await exists("default.rogen.json")).toBe(false);
		});

		it("should leave out a directory that already exists", async () => {
			await write("src/keep");
			const logService = new MockLogService();

			await runInit(new MockPromptService([], false), logService, {
				json: true,
				"dry-run": true,
			});

			expect(logService.json().directories).toEqual([]);
		});
	});

	describe("choices given as flags", () => {
		const jsonOptions = (options: CommandLine["options"]) => ({
			json: true,
			...options,
		});

		it("should write what the flags say without a terminal, and list nothing they answered", async () => {
			const logService = new MockLogService();

			const result = await runInit(
				new MockPromptService([], false),
				logService,
				jsonOptions({
					kind: "place",
					"skip-git": true,
					language: "luau",
					places: false,
					"agent-rules": false,
					sample: false,
				})
			);

			expect(result.isOk()).toBe(true);
			expect(await exists(".gitignore")).toBe(false);
			expect(await exists("AGENTS.md")).toBe(false);
			expect(logService.json()).not.toHaveProperty("decided");
		});

		it("should add the agent hook when asked to, though it can't ask", async () => {
			await write(".claude/keep");

			await runInit(
				new MockPromptService([], false),
				new MockLogService(),
				{ "agent-hook": true }
			);

			expect(await exists(".agents/hooks/rogen-check.mjs")).toBe(true);
		});

		it("should write the project without a hook when no coding agent is found", async () => {
			const result = await runInit(
				new MockPromptService([], false),
				new MockLogService(),
				{ "agent-hook": true }
			);

			expect(result.isOk()).toBe(true);
		});

		it("should exit 1 beside a config when the hook is all that was asked and no coding agent is found", async () => {
			await write("default.rogen.json", "{}");

			const result = await runInit(
				new MockPromptService([], false),
				new MockLogService(),
				{ "agent-hook": true }
			);

			expect(exitCodeOf((result as ResultError<Error>).error)).toBe(1);
		});

		it("should add only the agent rules beside a config, and write no project file", async () => {
			await write("default.rogen.json", "{}");
			const logService = new MockLogService();

			const result = await runInit(
				new MockPromptService([], false),
				logService,
				{ "agent-rules": true }
			);

			expect(result.isOk()).toBe(true);
			expect(await exists("AGENTS.md")).toBe(true);
			expect(await read("default.rogen.json")).toBe("{}");
			expect(await exists("default.project.json")).toBe(false);
		});

		it("should write Rojo's pin and run no program", async () => {
			const processes = new MockProcessService();
			processes.installed.set("rokit", "/bin/rokit");
			const logService = new MockLogService();

			await runInit(
				new MockPromptService([], false),
				logService,
				{},
				[],
				processes
			);

			expect(await read("rokit.toml")).toEqual(
				`[tools]\nrojo = "rojo-rbx/rojo@${RojoServer.PINNED}"\n`
			);
			expect(
				processes.execs.filter(({ file }) => file === "/bin/rokit")
			).toEqual([]);
			expect(logService.entries.map(({ text }) => text)).toContain(
				"Run 'rokit install' to install Rojo."
			);
		});

		describe("a new roblox-ts project", () => {
			const NPM =
				"npm create roblox-ts@latest -- game --dir . --yes --git=false --skipBuild";
			const npmProcesses = (code = 0) => {
				const processes = readyProcesses();
				processes.installed.set("npm", "/bin/npm");
				processes.outputs.set("/bin/npm", {
					code,
					stdout: "",
					stderr: code === 0 ? "" : "npm error network\n",
				});
				return processes;
			};
			const text = (log: MockLogService) =>
				log.entries.map(({ text }) => text);

			it("should say it ran create-roblox-ts before it created any file", async () => {
				const log = new MockLogService();

				const result = await runInit(
					new MockPromptService([], false),
					log,
					{ language: "roblox-ts", "skip-git": true },
					[],
					npmProcesses()
				);

				expect(result.isOk()).toBe(true);
				const lines = text(log);
				expect(lines).toContain(`Ran ${NPM}.`);
				expect(lines.indexOf(`Ran ${NPM}.`)).toBeLessThan(
					lines.indexOf("Wrote default.project.json.")
				);
			});

			it("should list it among the commands of --json", async () => {
				const log = new MockLogService();

				await runInit(
					new MockPromptService([], false),
					log,
					{ language: "roblox-ts", "skip-git": true, json: true },
					[],
					npmProcesses()
				);

				expect(log.json().commands).toEqual([
					{ command: NPM, outcome: "ran" },
				]);
			});

			it("should say what it would run in a dry run, and run nothing", async () => {
				const log = new MockLogService();
				const processes = npmProcesses();

				await runInit(
					new MockPromptService([], false),
					log,
					{ language: "roblox-ts", "dry-run": true },
					[],
					processes
				);

				expect(text(log)).toContain(`Would run ${NPM}.`);
				expect(processes.execs.map(({ file }) => file)).not.toContain(
					"/bin/npm"
				);
			});

			it("should refuse before it runs create-roblox-ts over a src that holds files, and leave the folder as it was", async () => {
				await write("src/shared/README.md", "# Shared");
				const before = await tree();
				const processes = npmProcesses();
				const log = new MockLogService();

				const failed = await runInit(
					new MockPromptService([], false),
					log,
					{ language: "roblox-ts", "skip-git": true },
					[],
					processes
				);

				expect(failed.isErr() && failed.error.message).toBe(
					`${path.resolve("/mock/my-game", "src")} - error: create-roblox-ts refuses to start while this is in the folder. Move it away, then run 'rogen init' again. (init.fileExists)`
				);
				expect(processes.execs.map(({ file }) => file)).not.toContain(
					"/bin/npm"
				);
				expect(await tree()).toEqual(before);
			});

			it("should remove what it ran added to a folder that was there, and put back what it removed after", async () => {
				await write("notes.txt", "mine");
				const before = await tree();
				const processes = npmProcesses();
				const exec = processes.exec.bind(processes);
				jest.spyOn(processes, "exec").mockImplementation(
					async (file, args, options) => {
						if (file === "/bin/npm") {
							await write("package.json", "{}");
							await write("node_modules/roblox-ts/index.js", "");
							await write("src/client/main.client.ts", "");
							await write("src/shared/module.ts", "");
							await write("default.project.json", "{}");
						}
						return exec(file, args, options);
					}
				);
				const refused = refuseWrite("default.rogen.json");

				const failed = await runInit(
					new MockPromptService([], false),
					new MockLogService(),
					{ language: "roblox-ts", "skip-git": true },
					[],
					processes
				);
				refused.mockRestore();

				expect(failed.isErr()).toBe(true);
				expect(await tree()).toEqual(before);
			});

			it("should stop the command and remove what it added, exiting as a shell reports Ctrl+C, when Ctrl+C comes while it runs", async () => {
				const before = await tree();
				const processes = npmProcesses();
				const lifecycle = new MockLifecycleService();
				const exec = processes.exec.bind(processes);
				jest.spyOn(processes, "exec").mockImplementation(
					async (file, args, options) => {
						if (file !== "/bin/npm")
							return exec(file, args, options);
						await memFs.writeFile(
							path.join(options.cwd, "package.json"),
							"{}"
						);
						await memFs.writeFile(
							path.join(
								options.cwd,
								"node_modules/roblox-ts/index.js"
							),
							""
						);
						lifecycle.shutdown("SIGINT");
						return options.signal?.aborted
							? err(new Error("The operation was aborted"))
							: exec(file, args, options);
					}
				);
				const log = new MockLogService();

				const result = await runInit(
					new MockPromptService([], false),
					log,
					{ language: "roblox-ts", "skip-git": true },
					["new-game"],
					processes,
					lifecycle
				);

				expect(exitCode(result, lifecycle.signal)).toBe(130);
				expect(await tree()).toEqual(before);
				expect(text(log)).not.toContain(`Ran ${NPM}.`);
			});

			it("should report a failed command as a tool failure in --json, naming what it could not remove", async () => {
				const processes = npmProcesses(1);
				const exec = processes.exec.bind(processes);
				jest.spyOn(processes, "exec").mockImplementation(
					async (file, args, options) => {
						if (file === "/bin/npm")
							await write("package.json", "{}");
						return exec(file, args, options);
					}
				);
				const remove = memFs.delete.bind(memFs);
				const stuck = jest
					.spyOn(memFs, "delete")
					.mockImplementation(async (file, recursive) => {
						if (file.includes("package.json"))
							throw new Error("Permission denied");
						return remove(file, recursive);
					});
				const log = new MockLogService();

				const result = await runInit(
					new MockPromptService([], false),
					log,
					{ language: "roblox-ts", "skip-git": true, json: true },
					[],
					processes
				);
				stuck.mockRestore();

				expect(exitCode(result)).toBe(1);
				const { error } = log.json();
				expect(error.kind).toBe("tool");
				expect(error.message).toMatch(
					/npm error network\. Could not put back package\.json\.$/
				);
			});

			it("should fail with the command to run by hand, and write nothing", async () => {
				const result = await runInit(
					new MockPromptService([], false),
					new MockLogService(),
					{ language: "roblox-ts" },
					[],
					npmProcesses(1)
				);

				expect(errorMessage(result)).toContain(NPM);
				expect(errorMessage(result)).toContain("npm error network");
				expect(await exists("default.rogen.json")).toBe(false);
			});
		});
	});

	describe("written files", () => {
		it("should write strict JSON that parses under the config structure", async () => {
			await write(".darklua.json");
			await write("wally.toml");
			await memFs.createDirectory(path.join(cwd, "Packages"));

			await runInit();

			const text = await read("default.rogen.json");
			expect(() => JSON.parse(text)).not.toThrow();
			expect(
				(
					await configFileReaderOf(memFs, configStructure).read(
						path.join(cwd, "default.rogen.json")
					)
				).isOk()
			).toBe(true);
		});

		it("should never write into .vscode", async () => {
			await write("tsconfig.json", "{}");
			await write(".darklua.json");

			await runInit();

			expect(await exists(".vscode")).toBe(false);
		});
	});

	describe("--non-interactive", () => {
		it("should take every default without asking, as a run without a terminal does", async () => {
			const prompts = new MockPromptService([], true);

			const result = await runInit(prompts, new MockLogService(), {
				"non-interactive": true,
			});

			expect(result.isOk()).toBe(true);
			expect(prompts.asked).toEqual([]);
			expect(await exists("default.rogen.json")).toBe(true);
		});
	});

	describe("interactive", () => {
		it("should open with the Rogen logo above the header", async () => {
			const logService = new MockLogService();

			await runInit(new MockPromptService({}), logService);

			expect(logService.splashes).toHaveLength(1);
			expect(logService.splashes[0]).toContain("▄████████████▄");
			expect(logService.lines[0]).toBe("intro: rogen init");
		});

		it("should hold the keys while the logo shows, and let them go before the questions", async () => {
			const prompts = new MockPromptService({});
			const logService = new MockLogService();
			const held: boolean[] = [];
			logService.duringSplash = () => held.push(prompts.keysHeld);

			await runInit(prompts, logService);

			expect(held).toEqual([true]);
			expect(prompts.keysHeld).toBe(false);
		});

		it("should cancel init on Ctrl+C while the logo shows, as at a question", async () => {
			const prompts = new MockPromptService({});
			const logService = new MockLogService();
			let aborted: boolean | undefined;
			logService.duringSplash = (signal) => {
				prompts.ctrlC.abort();
				aborted = signal?.aborted;
			};

			const result = await runInit(prompts, logService);

			expect(aborted).toBe(true);
			expect((result as ResultError<Error>).error).toBeInstanceOf(
				CancelledError
			);
			expect(exitCode(result)).toBe(1);
			expect(prompts.asked).toEqual([]);
			expect(logService.lines).not.toContain("intro: rogen init");
			expect(await exists("default.rogen.json")).toBe(false);
		});

		it("should stop with the signal's code when one comes while the logo shows", async () => {
			const lifecycle = new MockLifecycleService();
			const logService = new MockLogService();
			logService.duringSplash = () => lifecycle.shutdown("SIGTERM");

			const result = await runInit(
				new MockPromptService({}),
				logService,
				{},
				[],
				readyProcesses(),
				lifecycle
			);

			expect((result as ResultError<Error>).error).toBeInstanceOf(
				CancelledError
			);
			expect(exitCode(result, lifecycle.signal)).toBe(143);
			expect(await exists("default.rogen.json")).toBe(false);
		});

		it.each([
			["the folder is a file", ["game"], {}, () => write("game")],
			[
				"an earlier migration stopped half way",
				[],
				{},
				() => write(".rogen.json.v1", "{}"),
			],
			[
				"a config is already there",
				[],
				{},
				() => write("default.rogen.json", "{}"),
			],
			[
				"a flag shapes a config that is already there",
				[],
				{ "agent-rules": true, language: "luau" },
				() => write("default.rogen.json", "{}"),
			],
			[
				"a subfolder is a place of its own",
				[],
				{},
				() =>
					write(
						"places/game/default.project.json",
						JSON.stringify({
							name: "game",
							tree: { $className: "DataModel" },
						})
					),
			],
		])(
			"should show no logo when init fails before it asks, as when %s",
			async (
				_case,
				positionals,
				options: CommandLine["options"],
				setUp
			) => {
				await setUp();
				const prompts = new MockPromptService({});
				const logService = new MockLogService();

				const result = await runInit(
					prompts,
					logService,
					options,
					positionals
				);

				expect(result.isErr()).toBe(true);
				expect(prompts.asked).toEqual([]);
				expect(logService.splashes).toEqual([]);
			}
		);

		it("should open with the header and no logo when it has nothing to ask", async () => {
			await write("default.rogen.json", "{}");
			const prompts = new MockPromptService({});
			const logService = new MockLogService();

			const result = await runInit(prompts, logService, {
				"agent-rules": true,
			});

			expect(result.isOk()).toBe(true);
			expect(prompts.asked).toEqual([]);
			expect(logService.splashes).toEqual([]);
			expect(logService.lines[0]).toBe("intro: rogen init");
		});

		it.each([
			["without a terminal", new MockPromptService([], false), {}],
			["under --non-interactive", undefined, { "non-interactive": true }],
			["under --json", undefined, { json: true }],
		])(
			"should show no logo %s",
			async (_case, prompts, options: CommandLine["options"]) => {
				const logService = new MockLogService();

				await runInit(
					prompts ?? new MockPromptService({}),
					logService,
					options
				);

				expect(logService.splashes).toEqual([]);
			}
		);

		it("should write what plain init writes when every default is accepted", async () => {
			await write("tsconfig.json", "{}");
			await write(
				"package.json",
				JSON.stringify({ devDependencies: { "roblox-ts": "^3.0.0" } })
			);
			await write("Packages/x.luau");
			await write("wally.toml");
			const prompts = new MockPromptService({});

			const result = await runInit(prompts);
			const interactive = await readJson("default.rogen.json");
			await memFs.delete(path.join(cwd, "default.rogen.json"));
			await runInit();

			expect(result.isOk()).toBe(true);
			expect(interactive).toEqual(await readJson("default.rogen.json"));
		});

		it("should write the answers", async () => {
			const prompts = new MockPromptService([
				"luau",
				"several",
				"customize",
				ACCEPT_DEFAULT,
				false,
				"yes",
			]);

			await runInit(prompts);

			expect(await exists("AGENTS.md")).toBe(false);
			expect(await exists("default.rogen.json")).toBe(false);
			expect((await readJson("lobby.rogen.json")).sourcePaths).toEqual([
				"src/common",
				"src/lobby",
			]);
		});

		it("should write nothing when cancelled", async () => {
			const result = await runInit(new MockPromptService([CANCEL]));

			expect((result as ResultError<Error>).error).toBeInstanceOf(
				CancelledError
			);
			expect(await exists("default.rogen.json")).toBe(false);
		});

		it("should not ask when there is no terminal", async () => {
			const prompts = new MockPromptService([], false);

			const result = await runInit(prompts);

			expect(result.isOk()).toBe(true);
			expect(prompts.asked).toEqual([]);
		});
	});

	describe("project file", () => {
		it("should lift a hand-written default.project.json in a terminal without asking about it", async () => {
			await write("default.project.json", '{"name":"hand-written"}');
			const prompts = new MockPromptService({});

			await runInit(prompts);

			expect(prompts.asked).not.toContain("Project file");
			expect((await readJson("default.rogen.json")).name).toBe(
				"hand-written"
			);
		});
	});

	describe("existing files", () => {
		it("should lift a hand-written default.project.json into default.rogen.json", async () => {
			await write("default.project.json", '{"name":"hand-written"}');
			const logService = new MockLogService();

			const result = await runInit(
				new MockPromptService([], false),
				logService
			);

			expect(result.isOk()).toBe(true);
			expect((await readJson("default.rogen.json")).name).toBe(
				"hand-written"
			);
			expect((await readJson("default.project.json")).name).toBe(
				"hand-written"
			);
			expect(logService.lines).toEqual(
				expect.arrayContaining([
					"info: Edit default.rogen.json; Rogen generates default.project.json from it.",
					"info: How folders decide where code goes: https://rogen-roblox.vercel.app/docs/v2/routing",
				])
			);
		});

		it("should leave another project file alone", async () => {
			await write("lobby.project.json", "{}");

			await runInit();

			expect(await read("lobby.project.json")).toBe("{}");
			expect((await readJson("default.rogen.json")).name).toBe("my-game");
		});
	});

	describe("in a Rogen 1 project", () => {
		beforeEach(async () => {
			await write(".rogen.json", '{ "source": ["src"] }');
			await write("src/Combat/Combat_Server.luau", "return {}");
		});

		it("should say each rename before the files it wrote", async () => {
			const log = new MockLogService();

			(await runInit(undefined, log)).unwrap();

			const lines = log.entries.map(({ text }) => text);
			expect(lines).toEqual(
				expect.arrayContaining([
					"Renamed .rogen.json to .rogen.json.v1.",
					"Renamed src/Combat/Combat_Server.luau to src/Combat/Combat@Server.luau.",
					"Wrote default.project.json.",
				])
			);
			expect(
				lines.indexOf("Renamed .rogen.json to .rogen.json.v1.")
			).toBeLessThan(lines.indexOf("Wrote default.project.json."));
			expect(await exists("src/Combat/Combat@Server.luau")).toBe(true);
			expect(await exists("default.project.json")).toBe(true);
		});

		it("should list the renames of --json, and of a dry run as wouldMove", async () => {
			const log = new MockLogService();

			(
				await runInit(undefined, log, { json: true, "dry-run": true })
			).unwrap();

			expect(log.json().moves).toEqual([
				{
					from: path.join(cwd, "src/Combat/Combat_Server.luau"),
					to: path.join(cwd, "src/Combat/Combat@Server.luau"),
					outcome: "wouldMove",
				},
				{
					from: path.join(cwd, ".rogen.json"),
					to: path.join(cwd, ".rogen.json.v1"),
					outcome: "wouldMove",
				},
			]);
			expect(await exists(".rogen.json")).toBe(true);
		});

		it("should reverse the earlier renames when a later one fails", async () => {
			await write("src/Shop/Shop_Client.luau", "return {}");
			const before = await tree();
			const move = memFs.rename.bind(memFs);
			const rename = jest
				.spyOn(memFs, "rename")
				.mockImplementation(async (from, to) => {
					if (from.endsWith("Shop_Client.luau"))
						throw new Error("Permission denied");
					return move(from, to);
				});

			const failed = await runInit();
			rename.mockRestore();

			expect(failed.isErr()).toBe(true);
			expect(await tree()).toEqual(before);
		});

		it("should put the v1 config back when the config fails to write", async () => {
			const before = await tree();
			const refused = refuseWrite("default.rogen.json");

			const failed = await runInit();
			refused.mockRestore();

			expect(failed.isErr()).toBe(true);
			expect(await tree()).toEqual(before);
			(await runInit()).unwrap();
			expect(await exists(".rogen.json.v1")).toBe(true);
			expect(await exists("src/Combat/Combat@Server.luau")).toBe(true);
		});

		it("should keep the v1 config when a rename fails, so a second init migrates", async () => {
			const move = memFs.rename.bind(memFs);
			const rename = jest
				.spyOn(memFs, "rename")
				.mockImplementation(async (from, to) => {
					if (from.endsWith("Combat_Server.luau"))
						throw new Error("Permission denied");
					return move(from, to);
				});

			const failed = await runInit();
			rename.mockRestore();

			expect(failed.isErr()).toBe(true);
			expect(await exists(".rogen.json")).toBe(true);
			expect(await exists(".rogen.json.v1")).toBe(false);

			(await runInit()).unwrap();

			expect(await exists(".rogen.json")).toBe(false);
			expect(await exists(".rogen.json.v1")).toBe(true);
			expect(await exists("src/Combat/Combat@Server.luau")).toBe(true);
			expect(await exists("default.rogen.json")).toBe(true);
			expect(await exists("default.project.json")).toBe(true);
		});
	});

	it("should write no config when another file fails, so a second init makes the whole project", async () => {
		const writeFile = memFs.writeFile.bind(memFs);
		const refused = jest
			.spyOn(memFs, "writeFile")
			.mockImplementation(async (file, content) => {
				if (file.includes(".gitignore")) throw new Error("disk full");
				return writeFile(file, content);
			});

		const failed = await runInit();
		refused.mockRestore();

		expect(failed.isErr()).toBe(true);
		expect(await exists("default.rogen.json")).toBe(false);

		(await runInit()).unwrap();

		expect(await exists("default.rogen.json")).toBe(true);
		expect(await exists("default.project.json")).toBe(true);
		expect(await exists(".gitignore")).toBe(true);
		expect(await exists("AGENTS.md")).toBe(true);
	});

	describe("a failed run", () => {
		it("should leave the folder as it was when the config fails to write", async () => {
			const before = await tree();
			const refused = refuseWrite("default.rogen.json");

			const failed = await runInit();
			refused.mockRestore();

			expect(failed.isErr()).toBe(true);
			expect(await tree()).toEqual(before);
			(await runInit()).unwrap();
			expect(await exists("default.project.json")).toBe(true);
		});

		it("should remove the folder it made for a new project", async () => {
			const before = await tree();
			const refused = refuseWrite("default.rogen.json");

			const failed = await runInit(undefined, undefined, {}, ["lobby"]);
			refused.mockRestore();

			expect(failed.isErr()).toBe(true);
			expect(await tree()).toEqual(before);
		});

		it("should give a changed AGENTS.md its earlier text back", async () => {
			await write("AGENTS.md", "# Rules\n");
			const refused = refuseWrite("default.rogen.json");

			const failed = await runInit();
			refused.mockRestore();

			expect(failed.isErr()).toBe(true);
			expect(await read("AGENTS.md")).toBe("# Rules\n");
		});

		const shutDownWhileWriting = (
			lifecycle: MockLifecycleService,
			suffix: string
		) => {
			const writeFile = memFs.writeFile.bind(memFs);
			return jest
				.spyOn(memFs, "writeFile")
				.mockImplementation(async (file, content) => {
					await writeFile(file, content);
					if (file.includes(suffix)) lifecycle.shutdown("SIGINT");
				});
		};

		it("should leave the folder as it was and say so, exiting as a shell reports Ctrl+C, when Ctrl+C comes while it writes", async () => {
			await write("AGENTS.md", "# Rules\n");
			const before = await tree();
			const lifecycle = new MockLifecycleService();
			const log = new MockLogService();
			const writing = shutDownWhileWriting(
				lifecycle,
				"default.rogen.json"
			);

			const result = await runInit(
				undefined,
				log,
				{},
				[],
				readyProcesses(),
				lifecycle
			);
			writing.mockRestore();

			expect(exitCode(result, lifecycle.signal)).toBe(130);
			expect(await tree()).toEqual(before);
			expect((result as ResultError<Error>).error.cause).toBeInstanceOf(
				CancelledError
			);
			expect(errorMessage(result)).toBe(
				"init stopped before it finished, and put the folder back as it was."
			);
		});

		const shutDownWhileChecking = (
			lifecycle: MockLifecycleService,
			suffix: string
		) => {
			const exists = memFs.exists.bind(memFs);
			return jest
				.spyOn(memFs, "exists")
				.mockImplementation(async (file) => {
					const found = await exists(file);
					if (file.includes(suffix)) lifecycle.shutdown("SIGINT");
					return found;
				});
		};

		it("should leave the folder as it was, run no commands and exit as a shell reports Ctrl+C, when Ctrl+C comes during its last step", async () => {
			const before = await tree();
			const lifecycle = new MockLifecycleService();
			const processes = readyProcesses();
			processes.installed.set("git", "/bin/git");
			const checking = shutDownWhileChecking(
				lifecycle,
				path.join("lobby", "src")
			);

			const result = await runInit(
				undefined,
				undefined,
				{},
				["lobby"],
				processes,
				lifecycle
			);
			checking.mockRestore();

			expect(exitCode(result, lifecycle.signal)).toBe(130);
			expect(await tree()).toEqual(before);
			expect(
				processes.execs
					.filter(({ file }) => file === "/bin/git")
					.map(({ args }) => args[0])
			).not.toContain("init");
		});

		it("should leave Ctrl+C to end a dry run as it would any process, since it has nothing to undo", async () => {
			const lifecycle = new MockLifecycleService();
			const listening = jest.spyOn(lifecycle, "onWillShutdown");

			const result = await runInit(
				undefined,
				undefined,
				{ "dry-run": true },
				[],
				readyProcesses(),
				lifecycle
			);

			expect(result.isOk()).toBe(true);
			expect(listening).not.toHaveBeenCalled();
		});

		it("should name what it could not put back after Ctrl+C, without saying it put the folder back", async () => {
			const lifecycle = new MockLifecycleService();
			const writing = shutDownWhileWriting(
				lifecycle,
				"default.rogen.json"
			);
			const remove = memFs.delete.bind(memFs);
			const stuck = jest
				.spyOn(memFs, "delete")
				.mockImplementation(async (file, recursive) => {
					if (file.includes(".gitignore"))
						throw new Error("Permission denied");
					return remove(file, recursive);
				});

			const result = await runInit(
				undefined,
				undefined,
				{},
				[],
				readyProcesses(),
				lifecycle
			);
			writing.mockRestore();
			stuck.mockRestore();

			expect(exitCode(result, lifecycle.signal)).toBe(130);
			expect(errorMessage(result)).toBe(
				"init stopped before it finished. Could not put back .gitignore."
			);
		});

		it("should report a Ctrl+C while it writes as cancelled in --json", async () => {
			const before = await tree();
			const lifecycle = new MockLifecycleService();
			const log = new MockLogService();
			const writing = shutDownWhileWriting(
				lifecycle,
				"default.rogen.json"
			);

			const result = await runInit(
				undefined,
				log,
				{ json: true },
				[],
				readyProcesses(),
				lifecycle
			);
			writing.mockRestore();

			expect(exitCode(result, lifecycle.signal)).toBe(130);
			expect(await tree()).toEqual(before);
			expect(log.json().error.kind).toBe("cancelled");
		});

		it("should report a Ctrl+C as cancelled in --json when it could not put a file back", async () => {
			const lifecycle = new MockLifecycleService();
			const log = new MockLogService();
			const writing = shutDownWhileWriting(
				lifecycle,
				"default.rogen.json"
			);
			const remove = memFs.delete.bind(memFs);
			const stuck = jest
				.spyOn(memFs, "delete")
				.mockImplementation(async (file, recursive) => {
					if (file.includes(".gitignore"))
						throw new Error("Permission denied");
					return remove(file, recursive);
				});

			const result = await runInit(
				undefined,
				log,
				{ json: true },
				[],
				readyProcesses(),
				lifecycle
			);
			writing.mockRestore();
			stuck.mockRestore();

			expect(exitCode(result, lifecycle.signal)).toBe(130);
			expect(log.json().error).toMatchObject({
				kind: "cancelled",
				message:
					"init stopped before it finished. Could not put back .gitignore.",
			});
		});

		it("should name a file it could not remove, and put back the rest", async () => {
			const before = await tree();
			const refused = refuseWrite("default.rogen.json");
			const remove = memFs.delete.bind(memFs);
			const stuck = jest
				.spyOn(memFs, "delete")
				.mockImplementation(async (file, recursive) => {
					if (file.includes(".gitignore"))
						throw new Error("Permission denied");
					return remove(file, recursive);
				});

			const failed = await runInit();
			refused.mockRestore();
			stuck.mockRestore();

			expect(errorMessage(failed)).toBe(
				"Failed to write default.rogen.json: disk full. Could not put back .gitignore."
			);
			expect(Object.keys(await tree())).toEqual([
				...Object.keys(before),
				path.join(cwd, ".gitignore"),
			]);
		});

		it("should keep the project when git init fails", async () => {
			const processes = readyProcesses();
			processes.installed.set("git", "/bin/git");
			processes.outputs.set("/bin/git", {
				code: 128,
				stdout: "",
				stderr: "fatal: no",
			});

			const result = await runInit(
				undefined,
				undefined,
				{},
				["lobby"],
				processes
			);

			expect(result.isOk()).toBe(true);
			expect(await exists("lobby/default.rogen.json")).toBe(true);
		});
	});

	it("should return a structured error if writing a file fails", async () => {
		jest.spyOn(memFs, "writeFile").mockRejectedValue(
			new Error("Permission denied")
		);

		const result = await runInit();

		expect(result.isErr()).toBe(true);
		expect(errorMessage(result)).toContain("Failed to write .gitignore");
		expect(errorMessage(result)).toContain("Permission denied");
	});

	it("should print no frame for a usage error when it asks nothing", async () => {
		const log = new MockLogService();

		const result = await runInit(
			new MockPromptService([], false),
			log,
			{ kind: "plugin", places: true },
			[]
		);

		expect((result as ResultError<Error>).error).toBeInstanceOf(UsageError);
		expect(log.lines).toEqual([]);
	});

	it("should reject several arguments", async () => {
		const result = await runInit(
			new MockPromptService([], false),
			undefined,
			{},
			["lobby", "shop"]
		);

		expect(errorMessage(result)).toBe(
			"init takes one folder, and 'shop' is a second."
		);
		expect(await exists("default.rogen.json")).toBe(false);
	});

	it("should fail on a folder that has a config, and write nothing", async () => {
		await write("default.rogen.json", "{}");

		const result = await runInit(new MockPromptService([], false));

		expect(result.isErr()).toBe(true);
		expect(await read("default.rogen.json")).toBe("{}");
		expect(await exists("AGENTS.md")).toBe(false);
	});

	it("should start a project in a folder", async () => {
		const logService = new MockLogService();

		const result = await runInit(
			new MockPromptService([], false),
			logService,
			{},
			["lobby"]
		);

		expect(result.isOk()).toBe(true);
		expect(await exists("lobby/default.rogen.json")).toBe(true);
		expect(await exists("default.rogen.json")).toBe(false);
		expect(logService.lines).toContain(
			`success: Wrote ${path.join("lobby", "default.project.json")}.`
		);
		expect(await exists("lobby/default.project.json")).toBe(true);
	});

	it("should start the next steps by changing into the folder", async () => {
		const logService = new MockLogService();

		await runInit(new MockPromptService([], false), logService, {}, [
			"lobby",
		]);

		const lines = logService.lines;
		const step = lines.indexOf("step: Next steps");
		expect(lines.slice(step + 1, step + 4)).toEqual([
			"info: Start in the project folder:",
			"info:   cd lobby",
			"info: Run:",
		]);
	});

	it("should name each terminal when several commands run in the folder", async () => {
		const logService = new MockLogService();
		await write("lobby/tsconfig.json", "{}");
		await write(
			"lobby/package.json",
			JSON.stringify({ devDependencies: { "roblox-ts": "^3.0.0" } })
		);

		await runInit(new MockPromptService([], false), logService, {}, [
			"lobby",
		]);

		expect(logService.lines).toContain(
			"info: In each terminal, start in the project folder:"
		);
	});

	it("should give a person at a terminal serve as it is", async () => {
		const logService = new MockLogService();

		await runInit(
			new MockPromptService([], false),
			logService,
			{},
			[],
			readyProcesses(),
			new MockLifecycleService(),
			{ ...cleanProcess, isTerminal: true }
		);

		expect(logService.lines).toContain("info:   rogen serve");
	});

	it("should quote a folder that a shell would split", async () => {
		const logService = new MockLogService();

		await runInit(new MockPromptService([], false), logService, {}, [
			"my game",
		]);

		expect(logService.lines).toContain(
			`info:   cd ${toShellWord("my game")}`
		);
	});

	it("should not change folder when it ran in the project's own", async () => {
		const logService = new MockLogService();

		await runInit(new MockPromptService([], false), logService);

		expect(logService.lines.join("\n")).not.toContain("cd ");
	});

	it("should name the folder in --json, and give serve to run in the background", async () => {
		const logService = new MockLogService();

		await runInit(
			new MockPromptService([], false),
			logService,
			{ json: true },
			["lobby"]
		);

		const { nextSteps } = logService.json();
		expect(nextSteps.directory).toBe("lobby");
		expect(nextSteps.run).toEqual(["rogen serve --json"]);
	});

	it("should leave the folder out of --json when it ran in the project's own", async () => {
		const logService = new MockLogService();

		await runInit(new MockPromptService([], false), logService, {
			json: true,
		});

		expect(logService.json().nextSteps).not.toHaveProperty("directory");
	});

	it("should name the sample where the user finds it from here, not from the new folder", async () => {
		const logService = new MockLogService();

		await runInit(new MockPromptService([], false), logService, {}, [
			"lobby",
		]);

		expect(logService.lines).toContain(
			`info: Greeter sample in ${path.join("lobby", "src", "Greeter")}, Rojo's Baseplate in ${path.join("lobby", "default.rogen.json")}.`
		);
	});
});

describe("init command when the config can't be read", () => {
	const cwd = path.resolve("/mock/my-game");

	class SelectFailing extends CoreConfigService {
		constructor(
			private readonly failsIn: (files: FileSystemService) => boolean,
			@FileSystemService private readonly files: FileSystemService,
			@EnvironmentService environmentService: EnvironmentService,
			@InstantiationService instantiationService: InstantiationService
		) {
			super(
				new ConfigChecks(),
				files,
				environmentService,
				instantiationService
			);
		}

		override async select(
			refs: readonly string[]
		): Promise<Result<ReloadableSelection, Error>> {
			if (this.failsIn(this.files)) return err(new Error("unreadable"));
			return super.select(refs);
		}
	}

	const runWith = async (failsInDraft: boolean) => {
		const fs = new MemoryFileSystemService();
		await fs.createDirectory(cwd);
		const harness = commandHarness({
			cwd,
			fs,
			config: new SyncDescriptor(SelectFailing, [
				(files: FileSystemService) => (files !== fs) === failsInDraft,
			]),
			environment: new NativeEnvironmentService({}, cwd, cleanProcess),
			processes: readyProcesses(),
		});
		const result = await harness.run("init");
		return { result, fs };
	};

	it("should stop before it writes when the planned config can't be checked", async () => {
		const { result, fs } = await runWith(true);

		expect((result as ResultError<Error>).error.message).toBe("unreadable");
		expect(await fs.exists(path.join(cwd, "default.rogen.json"))).toBe(
			false
		);
	});

	it("should fail after it writes its files when the written config can't be read", async () => {
		const { result, fs } = await runWith(false);

		expect((result as ResultError<Error>).error.message).toBe("unreadable");
		expect(await fs.exists(path.join(cwd, "default.rogen.json"))).toBe(
			true
		);
	});
});
