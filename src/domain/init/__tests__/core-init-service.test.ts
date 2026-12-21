import { RojoServer } from "../../runner/rojo-server.js";
import { agentBlock } from "../agent/agent-block.js";
import { hookScript } from "../agent/hook-script.js";
import { PlannedFile } from "../../toolchain/toolchain.js";
import { jest } from "@jest/globals";
import { CoreToolchainService } from "../../toolchain/core-toolchain-service.js";
import path from "path";
import { ResultError, err, ok } from "../../../base/result.js";
import { UsageError } from "../../../base/errors.js";
import { MockEnvironmentService } from "../../../platform/environment/__tests__/mock-environment-service.js";
import { FileType } from "../../../platform/file-system/file-system-service.js";
import { MemoryFileSystemService } from "../../../platform/file-system/memory-file-system-service.js";
import {
	ACCEPT_DEFAULT,
	CANCEL,
	MockPromptService,
} from "../../../platform/prompt/__tests__/mock-prompt-service.js";
import { DiagnosticsError } from "../../../platform/diagnostics/diagnostics-error.js";
import {
	ConfirmPromptOptions,
	KeyHold,
	PromptService,
	SelectPromptOptions,
} from "../../../platform/prompt/prompt-service.js";
import { MockProcessService } from "../../../platform/process/__tests__/mock-process-service.js";
import { ConfigChecks } from "../../config/config-checks.js";
import { CoreConfigService } from "../../config/core-config-service.js";
import { CoreWriteService } from "../../write/core-write-service.js";
import {
	DiagnosticSeverity,
	errorDiagnostic,
	warningDiagnostic,
} from "../../../platform/diagnostics/diagnostic.js";
import { CoreInitService } from "../core-init-service.js";
import { MigratedProject } from "../project-migration.js";
import { StarterPlaces } from "../starter-places.js";
import { InitChoices, InitPlan, InitWritten } from "../init-service.js";
import { MockLifecycleService } from "../../../platform/lifecycle/__tests__/mock-lifecycle-service.js";
import { initServiceOf } from "./init-of.js";

const directory = path.resolve("/mock/my-game");

const ROJO_VERSION = { code: 0, stdout: "Rojo 7.7.1\n", stderr: "" };

const SUMMARY_QUESTIONS = [
	"Create this project?",
	"Set up Rogen in this project?",
];

class CustomizeFirst implements PromptService {
	declare readonly _serviceBrand: undefined;
	readonly isInteractive = true;
	private readonly answers = new Map<string, unknown>();
	private summaries = 0;

	constructor(private readonly inner: PromptService) {}

	holdKeys(): KeyHold {
		return this.inner.holdKeys();
	}

	private async once<T>(
		message: string,
		ask: () => Promise<T | undefined>
	): Promise<T | undefined> {
		if (this.answers.has(message)) return this.answers.get(message) as T;
		const answer = await ask();
		this.answers.set(message, answer);
		return answer;
	}

	async select<T extends string>(
		options: SelectPromptOptions<T>
	): Promise<T | undefined> {
		if (SUMMARY_QUESTIONS.includes(options.message))
			return (this.summaries++ === 0 ? "customize" : "yes") as T;
		return this.once(options.message, () => this.inner.select(options));
	}

	confirm(options: ConfirmPromptOptions): Promise<boolean | undefined> {
		return this.once(options.message, () => this.inner.confirm(options));
	}
}

const askingEach = (prompts: PromptService): PromptService =>
	new CustomizeFirst(prompts);

describe("CoreInitService", () => {
	let fileSystem: MemoryFileSystemService;
	let processes: MockProcessService;

	beforeEach(async () => {
		fileSystem = new MemoryFileSystemService();
		processes = new MockProcessService();
		checks = new ConfigChecks();
		processes.installed.set("rojo", "/bin/rojo");
		processes.outputs.set("/bin/rojo", ROJO_VERSION);
		await fileSystem.createDirectory(directory);
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	let checks: ConfigChecks;

	const serviceFor = (
		promptService: PromptService = new MockPromptService([], false),
		cwd = directory,
		variables: Record<string, string> = {},
		plain = false
	) => {
		const environmentService = new MockEnvironmentService(
			cwd,
			undefined,
			undefined,
			undefined,
			undefined,
			undefined,
			undefined,
			undefined,
			undefined,
			undefined,
			variables,
			plain
		);
		const service = initServiceOf(
			fileSystem,
			promptService,
			environmentService,
			processes,
			checks,
			new MockLifecycleService()
		);
		return service;
	};

	const write = (file: string, content = "") =>
		fileSystem.writeFile(path.join(directory, file), content);

	const failReading = (file: string) => {
		const readFile = fileSystem.readFile.bind(fileSystem);
		jest.spyOn(fileSystem, "readFile").mockImplementation(async (at) => {
			if (at === path.join(directory, file)) throw new Error("busy");
			return readFile(at);
		});
	};

	describe("plan, before it asks", () => {
		it("should read the directory's toolchain", async () => {
			await write("tsconfig.json", "{}");

			const plan = (await serviceFor().plan()).unwrap();

			const config = plan?.files.find(
				({ fileName }) => fileName === "default.rogen.json"
			);
			expect(JSON.parse(config?.content ?? "{}").routes).toHaveProperty(
				"server"
			);
		});

		it("should take every default without asking when it may not ask, even in a terminal", async () => {
			const interactive = new MockPromptService([], true);

			const plan = (
				await serviceFor(interactive).plan({ ask: false })
			).unwrap();
			const unasked = (await serviceFor().plan()).unwrap();

			expect(plan?.files).toEqual(unasked?.files);
		});

		it("should rename a folder that spells a route key in the case most of the code doesn't, so the project builds", async () => {
			await write("src/Shop/Server/A.luau", "return 1");
			await write("src/Bag/Server/B.luau", "return 1");
			await write("src/Cart/Server/D.luau", "return 1");
			await write("src/Trading/server/C.luau", "return 1");
			await write("src/Trading/server/Save@server.luau", "return 1");

			const service = serviceFor();
			const plan = (await service.plan()).unwrap();

			expect(plan?.moves).toEqual([
				{
					from: "src/Trading/server/Save@server.luau",
					to: "src/Trading/server/Save@Server.luau",
					reason: 'to match the route "Server"',
				},
				{
					from: "src/Trading/server",
					to: "src/Trading/Server",
					reason: 'to match the route "Server"',
				},
			]);
			expect((await service.check(plan!)).isOk()).toBe(true);
		});

		it("should name the whole route a rename respells when it changes a letter inside it", async () => {
			await write("src/Shop/Server/A.luau", "return 1");
			await write("src/Bag/Server/B.luau", "return 1");
			await write("src/Trading/SERVER/C.luau", "return 1");

			const plan = (await serviceFor().plan()).unwrap();

			expect(plan?.moves).toEqual([
				{
					from: "src/Trading/SERVER",
					to: "src/Trading/Server",
					reason: 'to match the route "Server"',
				},
			]);
		});

		it("should not rename a stray route suffix when its respelled name is taken", async () => {
			await write("src/Shop/Server/A.luau", "return 1");
			await write("src/Bag/Server/B.luau", "return 1");
			await write("src/Trading/Save@server.luau", "return 1");
			await write("src/Trading/Save@Server.luau", "return 1");

			const plan = (await serviceFor().plan()).unwrap();

			expect(plan?.moves).toEqual([]);
		});

		it("should rename only what is there, never a folder it writes itself", async () => {
			await write("src/Inventory/@server", "");

			const plan = (await serviceFor().plan()).unwrap();

			expect(plan?.moves).toEqual([]);
		});

		it("should show its renames and ask before making them, though it has no question to ask", async () => {
			await write("src/Shop/Server/A.luau", "return 1");
			await write("src/Bag/Server/B.luau", "return 1");
			await write("src/Trading/server/C.luau", "return 1");
			const prompts = new MockPromptService({
				"Create this project?": "cancel",
			});

			const plan = (
				await serviceFor(prompts).plan({
					choices: {
						kind: "place",
						language: "luau",
						sample: false,
						places: false,
						skipGit: true,
						agentRules: false,
					},
				})
			).unwrap();

			expect(plan).toBeUndefined();
			expect(prompts.prompts.at(-1)?.description).toContain(
				"src/Trading/server → Server"
			);
		});

		it("should fit the summary to the width the prompt gives it", async () => {
			await write("src/Shop/Server/A.luau", "return 1");
			await write("src/Bag/Server/B.luau", "return 1");
			await write("src/Trading/server/C.luau", "return 1");
			const prompts = Object.assign(
				new MockPromptService({ "Create this project?": "cancel" }),
				{ detailWidth: 40 }
			);

			await serviceFor(prompts).plan({
				choices: {
					kind: "place",
					language: "luau",
					sample: false,
					places: false,
					agentRules: true,
				},
			});

			const lines =
				prompts.prompts.at(-1)?.description?.split("\n") ?? [];
			expect(lines.some((line) => line.startsWith("Writes"))).toBe(true);
			expect(
				lines.filter(
					(line) =>
						(/^\S/.test(line) || line.startsWith(" ".repeat(9))) &&
						line.length > 40
				)
			).toEqual([]);
		});

		it("should mark the plan reviewed once its summary is accepted, since the summary showed its warnings", async () => {
			await write("src/Shop/Server/A.luau", "return 1");
			await write("src/Bag/Server/B.luau", "return 1");
			await write("src/Trading/server/C.luau", "return 1");
			const choices = {
				kind: "place",
				language: "luau",
				sample: false,
				places: false,
				skipGit: true,
				agentRules: false,
			} as const;

			const accepted = (
				await serviceFor(
					new MockPromptService({ "Create this project?": "yes" })
				).plan({ choices })
			).unwrap();
			const unattended = (
				await serviceFor().plan({ ask: false, choices })
			).unwrap();

			expect([accepted?.reviewed, unattended?.reviewed]).toEqual([
				true,
				undefined,
			]);
		});

		it("should fail when the directory can't be read", async () => {
			const result = await serviceFor(
				undefined,
				path.join(directory, "missing")
			).plan();

			expect(result.isErr()).toBe(true);
		});
	});

	describe("in a folder that has a config", () => {
		const refused = async (
			promptService: PromptService,
			options: Parameters<CoreInitService["plan"]>[0] = {}
		) => {
			const result = await serviceFor(promptService).plan(options);
			return (
				result.isErr() &&
				result.error instanceof DiagnosticsError &&
				result.error.diagnostics
			);
		};

		it.each([
			"default.rogen.json",
			"default.rogen.jsonc",
			"game.rogen.json",
		])(
			"should fail with init.configExists for %s, naming where to look",
			async (name) => {
				await write(name, "{}");

				expect(
					await refused(new MockPromptService([]), { ask: false })
				).toMatchObject([
					{
						code: "init.configExists",
						resource: path.join(directory, name),
						message: expect.stringContaining(
							"rogen init --agent-rules"
						),
					},
				]);
			}
		);

		it("should fail with what a folder check finds, and write nothing", async () => {
			await write(".rogen.json", "{}");
			checks.registerFolderCheck(async (folder) => [
				errorDiagnostic(
					"stale.config",
					{ resource: path.join(folder, ".rogen.json") },
					"is old."
				),
			]);

			expect(
				await refused(new MockPromptService([]), { ask: false })
			).toMatchObject([
				{
					code: "stale.config",
					resource: path.join(directory, ".rogen.json"),
				},
			]);
		});

		it("should plan only the agent rules where a config exists and --agent-rules is all that is given", async () => {
			await write("default.rogen.json", "{}");

			const plan = (
				await serviceFor(new MockPromptService([])).plan({
					choices: { agentRules: true },
				})
			).unwrap();

			expect(plan?.files).toEqual([
				{ fileName: "AGENTS.md", content: agentBlock },
			]);
			expect(plan?.configs).toEqual([]);
		});

		it("should plan only the agent rules where a config exists and --skip-git comes with --agent-rules", async () => {
			await write("default.rogen.json", "{}");

			const plan = (
				await serviceFor(new MockPromptService([])).plan({
					ask: false,
					choices: { agentRules: true, skipGit: true },
				})
			).unwrap();

			expect(plan?.files).toEqual([
				{ fileName: "AGENTS.md", content: agentBlock },
			]);
		});

		it.each([
			[{ language: "luau" }, "--language"],
			[{ places: false }, "--no-places"],
			[{ kind: "model" as const }, "--kind model"],
			[{ sample: false as const }, "--no-sample"],
		])(
			"should be a usage error when %o comes with an agent flag, naming %s",
			async (shaping, flag) => {
				await write("default.rogen.json", "{}");

				const result = await serviceFor(new MockPromptService([])).plan(
					{
						choices: {
							agentRules: true,
							...shaping,
						},
					}
				);

				expect(result.isErr() && result.error).toBeInstanceOf(
					UsageError
				);
				expect(result.isErr() && result.error.message).toContain(flag);
				expect(result.isErr() && result.error.message).toContain(
					"default.rogen.json"
				);
			}
		);

		it("should fail with init.configExists when a project flag comes alone", async () => {
			await write("default.rogen.json", "{}");

			const diagnostics = await refused(new MockPromptService([]), {
				choices: { language: "luau", agentRules: false },
			});

			expect(diagnostics).toMatchObject([{ code: "init.configExists" }]);
		});

		it("should fail for a named folder that has one", async () => {
			await fileSystem.createDirectory(path.join(directory, "lobby"));
			await write("lobby/default.rogen.json", "{}");

			expect(
				await refused(new MockPromptService([]), { place: "lobby" })
			).toMatchObject([
				{
					code: "init.configExists",
					resource: path.join(
						directory,
						"lobby",
						"default.rogen.json"
					),
				},
			]);
		});

		it("should start a project in a folder below a config, asking nothing about it", async () => {
			const below = path.join(directory, "src", "Inventory");
			await fileSystem.createDirectory(below);
			await write("default.rogen.json", "{}");
			const prompts = new MockPromptService([]);

			const result = await serviceFor(prompts, below).plan({
				ask: false,
			});

			expect(prompts.asked).toEqual([]);
			expect(
				result.unwrap()?.files.map(({ fileName }) => fileName)
			).toContain("default.rogen.json");
		});
	});

	describe("agent instructions", () => {
		const agentFile = async (prompts?: PromptService) => {
			const plan = (
				await serviceFor(prompts).plan({ choices: { sample: false } })
			).unwrap();
			return plan?.files.find(({ fileName }) => fileName.endsWith(".md"));
		};

		it("should write a new AGENTS.md with the block when there is neither file", async () => {
			const file = await agentFile();

			expect(file).toEqual({
				fileName: "AGENTS.md",
				content: agentBlock,
			});
		});

		it("should append to AGENTS.md after a blank line, keeping every byte", async () => {
			await write("AGENTS.md", "# Team rules\n\nBe kind.");
			await write("CLAUDE.md", "@AGENTS.md\n");

			const file = await agentFile();

			expect(file).toEqual({
				fileName: "AGENTS.md",
				content: `# Team rules\n\nBe kind.\n\n${agentBlock}`,
				addition: "Rogen's rules",
			});
		});

		it("should append to a lone CLAUDE.md", async () => {
			await write("CLAUDE.md", "Use tabs.\n");

			expect(await agentFile()).toEqual({
				fileName: "CLAUDE.md",
				content: `Use tabs.\n\n${agentBlock}`,
				addition: "Rogen's rules",
			});
		});

		it("should leave a file that holds the block alone, and not ask", async () => {
			await write("AGENTS.md", `${agentBlock}`);

			expect(await agentFile(new MockPromptService({}))).toBeUndefined();
		});

		it("should leave both files alone when CLAUDE.md holds the block", async () => {
			await write("AGENTS.md", "# Rules\n");
			await write("CLAUDE.md", agentBlock);

			expect(await agentFile()).toBeUndefined();
		});

		it("should fail rather than write over an agent file it can't read", async () => {
			await write("AGENTS.md", "# Rules\n");
			jest.spyOn(fileSystem, "readFile").mockRejectedValueOnce(
				new Error("busy")
			);

			const result = await serviceFor().plan();

			expect((result as ResultError<Error>).error.message).toBe(
				"Failed to read AGENTS.md: busy"
			);
		});

		it("should add the block once when CLAUDE.md is a link to AGENTS.md", async () => {
			await write("AGENTS.md", "# Project\n");
			await fileSystem.createSymbolicLink(
				path.join(directory, "AGENTS.md"),
				path.join(directory, "CLAUDE.md")
			);

			const plan = (
				await serviceFor().plan({ choices: { sample: false } })
			).unwrap();

			expect(
				plan?.files.filter(({ fileName }) => fileName.endsWith(".md"))
			).toEqual([
				{
					fileName: "AGENTS.md",
					content: `# Project\n\n${agentBlock}`,
					addition: "Rogen's rules",
				},
			]);
		});

		it.each(["CLAUDE.md", "GEMINI.md"])(
			"should write AGENTS.md and leave a %s that links to nothing yet alone",
			async (own) => {
				await fileSystem.createSymbolicLink(
					path.join(directory, "AGENTS.md"),
					path.join(directory, own)
				);

				const plan = (
					await serviceFor().plan({ choices: { sample: false } })
				).unwrap();

				expect(
					plan?.files.filter(({ fileName }) =>
						fileName.endsWith(".md")
					)
				).toEqual([{ fileName: "AGENTS.md", content: agentBlock }]);
			}
		);

		it.each(["CLAUDE.md", "GEMINI.md"])(
			"should leave a %s that links to another missing file alone, and say so",
			async (own) => {
				await fileSystem.createSymbolicLink(
					path.join(directory, "docs", "RULES.md"),
					path.join(directory, own)
				);

				const plan = (
					await serviceFor().plan({ choices: { sample: false } })
				).unwrap();

				expect(
					plan?.files.filter(({ fileName }) =>
						fileName.endsWith(".md")
					)
				).toEqual([{ fileName: "AGENTS.md", content: agentBlock }]);
				expect(plan?.notes).toContain(
					`Left ${own} alone: it links to a file that doesn't exist, so the agent that reads ${own} gets no rules. Create that file, or link ${own} to AGENTS.md, then run 'rogen init --agent-rules'.`
				);
			}
		);

		it("should not take a link that points at an existing file for a broken one", async () => {
			await write("docs/RULES.md", "# Rules\n");
			await fileSystem.createSymbolicLink(
				path.join(directory, "docs", "RULES.md"),
				path.join(directory, "CLAUDE.md")
			);

			const plan = (
				await serviceFor().plan({ choices: { sample: false } })
			).unwrap();

			expect(plan?.notes.join("\n")).not.toContain("doesn't exist");
		});

		it("should leave a link named AGENTS.md that points nowhere alone, and say so", async () => {
			await fileSystem.createSymbolicLink(
				path.join(directory, "docs", "RULES.md"),
				path.join(directory, "AGENTS.md")
			);

			const plan = (
				await serviceFor().plan({ choices: { sample: false } })
			).unwrap();

			expect(
				plan?.files.filter(({ fileName }) => fileName.endsWith(".md"))
			).toEqual([]);
			expect(plan?.notes).toContain(
				"Left AGENTS.md alone: it links to a file that doesn't exist, so the agent that reads AGENTS.md gets no rules. Create that file, or remove the link, then run 'rogen init --agent-rules'."
			);
		});

		it("should not ask for rules to put in a link named AGENTS.md that points nowhere", async () => {
			await fileSystem.createSymbolicLink(
				path.join(directory, "docs", "RULES.md"),
				path.join(directory, "AGENTS.md")
			);

			const plan = (
				await serviceFor().plan({
					choices: { sample: false, agentRules: true },
				})
			).unwrap();

			expect(
				plan?.files.filter(({ fileName }) => fileName.endsWith(".md"))
			).toEqual([]);
		});

		it("should take a chain of links that ends at AGENTS.md for a link to it", async () => {
			await write("AGENTS.md", "# Project\n");
			await fileSystem.createSymbolicLink(
				path.join(directory, "AGENTS.md"),
				path.join(directory, "link2")
			);
			await fileSystem.createSymbolicLink(
				path.join(directory, "link2"),
				path.join(directory, "CLAUDE.md")
			);

			const plan = (
				await serviceFor().plan({ choices: { sample: false } })
			).unwrap();

			expect(plan?.notes.join("\n")).not.toContain("doesn't exist");
			expect(
				plan?.files.filter(({ fileName }) => fileName.endsWith(".md"))
			).toEqual([
				{
					fileName: "AGENTS.md",
					content: `# Project\n\n${agentBlock}`,
					addition: "Rogen's rules",
				},
			]);
		});

		it("should leave a chain of links that ends nowhere alone, and say so", async () => {
			await fileSystem.createSymbolicLink(
				path.join(directory, "docs", "RULES.md"),
				path.join(directory, "link2")
			);
			await fileSystem.createSymbolicLink(
				path.join(directory, "link2"),
				path.join(directory, "CLAUDE.md")
			);

			const plan = (
				await serviceFor().plan({ choices: { sample: false } })
			).unwrap();

			expect(plan?.notes).toContain(
				"Left CLAUDE.md alone: it links to a file that doesn't exist, so the agent that reads CLAUDE.md gets no rules. Create that file, or link CLAUDE.md to AGENTS.md, then run 'rogen init --agent-rules'."
			);
		});

		it.each(["AGENTS.md", "CLAUDE.md"])(
			"should fail rather than guess when it can't tell where %s leads",
			async (fileName) => {
				await write("AGENTS.md", "# Rules\n");
				await write("CLAUDE.md", "# Rules\n");
				const realPath = fileSystem.realPath.bind(fileSystem);
				jest.spyOn(fileSystem, "realPath").mockImplementation(
					async (file) => {
						if (path.basename(file) === fileName)
							throw new Error("busy");
						return realPath(file);
					}
				);

				const result = await serviceFor().plan();

				expect((result as ResultError<Error>).error.message).toBe(
					`Failed to resolve ${fileName}: busy`
				);
			}
		);

		it("should import AGENTS.md into a CLAUDE.md of its own that reads like a link", async () => {
			await write("docs/RULES.md", "AGENTS.md\n");
			await write("CLAUDE.md", "AGENTS.md\n");
			await fileSystem.createSymbolicLink(
				path.join(directory, "docs", "RULES.md"),
				path.join(directory, "AGENTS.md")
			);

			const plan = (
				await serviceFor().plan({ choices: { sample: false } })
			).unwrap();

			expect(
				plan?.files.find(({ fileName }) => fileName === "CLAUDE.md")
			).toEqual({
				fileName: "CLAUDE.md",
				content: "AGENTS.md\n\n@AGENTS.md\n",
				addition: "an import of AGENTS.md",
			});
		});

		it("should add the block once when AGENTS.md is the link to CLAUDE.md", async () => {
			await write("CLAUDE.md", "# Project\n");
			await fileSystem.createSymbolicLink(
				path.join(directory, "CLAUDE.md"),
				path.join(directory, "AGENTS.md")
			);

			const plan = (
				await serviceFor().plan({ choices: { sample: false } })
			).unwrap();

			expect(
				plan?.files
					.filter(({ fileName }) => fileName.endsWith(".md"))
					.map(({ fileName }) => fileName)
			).toEqual(["AGENTS.md"]);
		});

		it("should still import AGENTS.md into a CLAUDE.md that only reads the same, as a file of its own", async () => {
			await write("AGENTS.md", "# Project\n");
			await write("CLAUDE.md", "# Project\n");

			const plan = (
				await serviceFor().plan({ choices: { sample: false } })
			).unwrap();

			expect(
				plan?.files
					.filter(({ fileName }) => fileName.endsWith(".md"))
					.map(({ fileName }) => fileName)
			).toEqual(["AGENTS.md", "CLAUDE.md"]);
		});

		it("should leave an AGENTS.md alone that isn't valid UTF-8, and say so", async () => {
			await fileSystem.writeFileBytes(
				path.join(directory, "AGENTS.md"),
				Uint8Array.from([0x43, 0x61, 0x66, 0xe9, 0x0a])
			);

			const plan = (
				await serviceFor().plan({ choices: { sample: false } })
			).unwrap();

			expect(
				plan?.files.filter(({ fileName }) => fileName.endsWith(".md"))
			).toEqual([]);
			expect(plan?.notes).toContain(
				"Left AGENTS.md alone: it isn't valid UTF-8, and init would replace what it can't read. Convert it to UTF-8, then run 'rogen init --agent-rules'."
			);
		});

		it("should name a CLAUDE.md it leaves alone once when it is the only agent file", async () => {
			await fileSystem.writeFileBytes(
				path.join(directory, "CLAUDE.md"),
				Uint8Array.from([0x43, 0x61, 0x66, 0xe9, 0x0a])
			);

			const plan = (
				await serviceFor().plan({ choices: { sample: false } })
			).unwrap();

			expect(plan?.notes).toContain(
				"Left CLAUDE.md alone: it isn't valid UTF-8, and init would replace what it can't read. Convert it to UTF-8, then run 'rogen init --agent-rules'."
			);
		});

		it("should add the block to an AGENTS.md in UTF-8 that holds the replacement character", async () => {
			await fileSystem.writeFile(
				path.join(directory, "AGENTS.md"),
				"# Team \uFFFD\n"
			);

			const plan = (
				await serviceFor().plan({ choices: { sample: false } })
			).unwrap();

			expect(
				plan?.files.find(({ fileName }) => fileName === "AGENTS.md")
					?.content
			).toContain(agentBlock);
			expect(plan?.notes.join("\n")).not.toContain("UTF-8");
		});

		it("should add the block to AGENTS.md but not an import to a CLAUDE.md that isn't valid UTF-8", async () => {
			await write("AGENTS.md", "# Rules\n");
			await fileSystem.writeFileBytes(
				path.join(directory, "CLAUDE.md"),
				Uint8Array.from([0x43, 0x61, 0x66, 0xe9, 0x0a])
			);

			const plan = (
				await serviceFor().plan({ choices: { sample: false } })
			).unwrap();

			expect(
				plan?.files
					.filter(({ fileName }) => fileName.endsWith(".md"))
					.map(({ fileName }) => fileName)
			).toEqual(["AGENTS.md"]);
			expect(plan?.notes.join("\n")).toContain("Left CLAUDE.md alone");
		});

		it("should name each agent file it leaves alone that isn't valid UTF-8", async () => {
			const latin1 = Uint8Array.from([0x43, 0x61, 0x66, 0xe9, 0x0a]);
			await fileSystem.writeFileBytes(
				path.join(directory, "AGENTS.md"),
				latin1
			);
			await fileSystem.writeFileBytes(
				path.join(directory, "CLAUDE.md"),
				latin1
			);

			const plan = (
				await serviceFor().plan({ choices: { sample: false } })
			).unwrap();

			expect(plan?.notes).toContain(
				"Left AGENTS.md and CLAUDE.md alone: they aren't valid UTF-8, and init would replace what it can't read. Convert them to UTF-8, then run 'rogen init --agent-rules'."
			);
		});

		it("should import AGENTS.md into a CLAUDE.md that doesn't", async () => {
			await write("AGENTS.md", "");
			await write("CLAUDE.md", "Use tabs.\n");

			const plan = (await serviceFor().plan()).unwrap();

			expect(
				plan?.files.find(({ fileName }) => fileName === "CLAUDE.md")
					?.content
			).toBe("Use tabs.\n\n@AGENTS.md\n");
		});

		it("should write a GEMINI.md that imports AGENTS.md where Gemini CLI is in use", async () => {
			await write(".gemini/keep", "");

			const plan = (await serviceFor().plan()).unwrap();

			expect(
				plan?.files.find(({ fileName }) => fileName === "GEMINI.md")
			).toEqual({ fileName: "GEMINI.md", content: "@AGENTS.md\n" });
		});
	});

	describe("agent hook", () => {
		const SCRIPT = ".agents/hooks/rogen-check.mjs";
		const CLAUDE = ".claude/settings.json";
		const CODEX = ".codex/hooks.json";
		const answersEverything = () => new MockPromptService({});
		const names = (plan: { files: readonly PlannedFile[] } | undefined) =>
			plan?.files.map(({ fileName }) => fileName);
		const planned = async (
			prompts = answersEverything(),
			choices: InitChoices = { sample: false, agentHook: true }
		) => (await serviceFor(askingEach(prompts)).plan({ choices })).unwrap();
		const asking = (prompts: MockPromptService) =>
			planned(prompts, { sample: false });
		const fileOf = (
			plan: { files: readonly PlannedFile[] } | undefined,
			name: string
		) => plan?.files.find(({ fileName }) => fileName === name);

		it("should write a new project without the hook where no coding agent is found, and warn", async () => {
			const plan = await planned();

			expect(names(plan)).toContain("default.rogen.json");
			expect(names(plan)).not.toContain(SCRIPT);
			expect(plan?.warnings).toMatchObject([
				{
					code: "init.noCodingAgent",
					message: expect.stringContaining(".claude"),
				},
			]);
		});

		it.each([
			["CLAUDECODE", ".claude/settings.json", "CLAUDE.md"],
			["GEMINI_CLI", ".gemini/settings.json", "GEMINI.md"],
			["CODEX_SANDBOX", ".codex/hooks.json", "AGENTS.md"],
		])(
			"should count the running agent (%s) as one in use",
			async (variable, settings, ownFile) => {
				const plan = (
					await serviceFor(
						new MockPromptService([], false),
						directory,
						{ [variable]: "1" }
					).plan({ choices: { agentHook: true } })
				).unwrap();

				expect(names(plan)).toContain(settings);
				expect(names(plan)).toContain(SCRIPT);
				expect(plan?.warnings).toEqual([]);
				expect(names(plan)).toContain(ownFile);
			}
		);

		it("should fail beside a config when the hook is all that was asked and no coding agent is found", async () => {
			await write("default.rogen.json", "{}");

			const result = await serviceFor().plan({
				choices: { agentHook: true },
			});

			expect(
				result.isErr() &&
					result.error instanceof DiagnosticsError &&
					result.error.diagnostics
			).toMatchObject([
				{
					code: "init.noCodingAgent",
					severity: DiagnosticSeverity.Error,
				},
			]);
		});

		it("should still add the rules beside a config when no coding agent is found for the hook", async () => {
			await write("default.rogen.json", "{}");

			const plan = (
				await serviceFor().plan({
					choices: { agentHook: true, agentRules: true },
				})
			).unwrap();

			expect(names(plan)).toEqual(["AGENTS.md"]);
			expect(plan?.warnings).toMatchObject([
				{ code: "init.noCodingAgent" },
			]);
		});

		it("should import the rules for the agent it adds the hook for beside a config", async () => {
			await write("default.rogen.json", "{}");
			await write("AGENTS.md", agentBlock);
			await write(".claude/keep", "");

			const plan = (
				await serviceFor().plan({ choices: { agentHook: true } })
			).unwrap();

			expect(names(plan)).toEqual(["CLAUDE.md", SCRIPT, CLAUDE]);
		});

		it("should show in the summary that there is no hook, and not point to the flag, in a run that asks", async () => {
			await write(".claude/keep", "");
			const prompts = new MockPromptService([
				"luau",
				"one",
				"customize",
				ACCEPT_DEFAULT,
				ACCEPT_DEFAULT,
				false,
				"yes",
			]);

			const plan = (await serviceFor(prompts).plan()).unwrap();

			expect(names(plan)).not.toContain(".agents/hooks/rogen-check.mjs");
			expect(plan?.notes.join("\n")).not.toContain("--agent-hook");
		});

		it("should offer it where an agent is in use, and write the script and the agent's file", async () => {
			await write(".claude/keep", "");

			const plan = await planned();

			expect(names(plan)).toEqual([
				"src/.gitkeep",
				".gitignore",
				"AGENTS.md",
				"CLAUDE.md",
				SCRIPT,
				CLAUDE,
				"default.rogen.json",
			]);
			expect(fileOf(plan, SCRIPT)).toMatchObject({ content: hookScript });
			expect(JSON.parse(fileOf(plan, CLAUDE)?.content ?? "")).toEqual({
				hooks: {
					Stop: [
						{
							hooks: [
								{
									type: "command",
									command: "node",
									args: [
										"${CLAUDE_PROJECT_DIR}/.agents/hooks/rogen-check.mjs",
									],
								},
							],
						},
					],
				},
			});
		});

		it("should leave it out when the plan is created as shown, and say how to add it", async () => {
			await write(".claude/keep", "");

			const plan = (
				await serviceFor(new MockPromptService({})).plan({
					choices: { sample: false },
				})
			).unwrap();

			expect(names(plan)).not.toContain(SCRIPT);
			expect(names(plan)).not.toContain(CLAUDE);
			expect(plan?.notes).toContain(
				"Claude Code is in use here. 'rogen init --agent-hook' adds a hook that reports Rogen's warnings when it ends its turn."
			);
			expect(plan?.nextSteps.edits.join("\n")).not.toContain(
				"--agent-hook"
			);
		});

		it("should write a CLAUDE.md that imports AGENTS.md where Claude Code is in use and has none", async () => {
			await write(".claude/keep", "");

			const plan = await planned();

			expect(fileOf(plan, "CLAUDE.md")?.content).toBe("@AGENTS.md\n");
		});

		it("should leave CLAUDE.md out where there is one, or no Claude Code", async () => {
			await write(".claude/keep", "");
			await write("CLAUDE.md", "Use tabs.\n");
			const withFile = await planned();
			await fileSystem.delete(path.join(directory, "CLAUDE.md"));
			await fileSystem.delete(path.join(directory, ".claude"), true);
			await write(".codex/keep", "");
			const withoutClaude = await planned();

			expect(fileOf(withFile, "CLAUDE.md")?.content).toContain(
				"Use tabs"
			);
			expect(fileOf(withoutClaude, "CLAUDE.md")).toBeUndefined();
		});

		it("should write one script and a file for each agent in use", async () => {
			await write(".claude/keep", "");
			await write(".codex/keep", "");
			await write("GEMINI.md", "");
			await write(".cursor/keep", "");
			await write(".github/copilot-instructions.md", "");

			const plan = await planned();

			expect(names(plan)).toEqual([
				"src/.gitkeep",
				".gitignore",
				"AGENTS.md",
				"CLAUDE.md",
				"GEMINI.md",
				SCRIPT,
				CLAUDE,
				CODEX,
				".gemini/settings.json",
				".cursor/hooks.json",
				".github/hooks/rogen.json",
				"default.rogen.json",
			]);
		});

		it.each([
			["CLAUDE.md", CLAUDE],
			["GEMINI.md", ".gemini/settings.json"],
			[".github/copilot-instructions.md", ".github/hooks/rogen.json"],
		])("should take %s as a sign of its agent", async (sign, file) => {
			await write(sign, "Use tabs.\n");

			expect(names(await planned())).toContain(file);
		});

		it("should not offer it where nothing says an agent is in use", async () => {
			const prompts = answersEverything();

			const plan = await asking(prompts);

			expect(names(plan)).not.toContain(SCRIPT);
			expect(
				prompts.asked.filter((message) => message.includes("hook"))
			).toEqual([]);
		});

		it("should not write it in a run that can't ask", async () => {
			await write(".claude/keep", "");

			const plan = (await serviceFor().plan()).unwrap();

			expect(names(plan)).not.toContain(SCRIPT);
		});

		it("should name the agents in the question", async () => {
			await write(".claude/keep", "");
			await write(".codex/keep", "");
			const prompts = answersEverything();

			await asking(prompts);

			expect(prompts.asked.at(-1)).toBe(
				"Add a hook that reports Rogen warnings to Claude Code and Codex?"
			);
		});

		it("should leave it out under Customize unless the question is answered yes", async () => {
			await write(".claude/keep", "");
			const accepted = new MockPromptService({
				"Add a hook that reports Rogen warnings to Claude Code?": true,
			});

			const taken = await asking(answersEverything());
			const added = await asking(accepted);

			expect(names(taken)).not.toContain(SCRIPT);
			expect(names(added)).toContain(SCRIPT);
		});

		it("should go back to the plan it showed when the question is dismissed under Customize", async () => {
			await write(".claude/keep", "");
			const dismissed = new MockPromptService({
				"Add a hook that reports Rogen warnings to Claude Code?":
					CANCEL,
			});

			const taken = await asking(answersEverything());
			const plan = await asking(dismissed);

			expect(names(plan)).toEqual(names(taken));
			expect(names(plan)).not.toContain(SCRIPT);
			expect(dismissed.prompts.map(({ message }) => message)).toContain(
				"Add a hook that reports Rogen warnings to Claude Code?"
			);
		});

		it("should register it in a file that exists, keeping what it holds", async () => {
			await write(
				CLAUDE,
				JSON.stringify({ model: "opus" }, null, 2) + "\n"
			);

			const plan = await planned();
			const settings = fileOf(plan, CLAUDE);

			expect(settings).toMatchObject({
				addition: "the Rogen hook",
			});
			expect(JSON.parse(settings?.content ?? "")).toMatchObject({
				model: "opus",
				hooks: { Stop: [expect.anything()] },
			});
		});

		it("should skip an agent whose file names the script, and still write the others", async () => {
			await write(
				CLAUDE,
				JSON.stringify({
					hooks: {
						Stop: [{ hooks: [{ command: "x/rogen-check.mjs" }] }],
					},
				})
			);
			await write(".codex/keep", "");

			const plan = await planned();

			expect(names(plan)).toEqual([
				"src/.gitkeep",
				".gitignore",
				"AGENTS.md",
				"CLAUDE.md",
				SCRIPT,
				CODEX,
				"default.rogen.json",
			]);
		});

		it("should not offer it when every agent in use has it", async () => {
			await write(SCRIPT, "#!/bin/sh\n");
			await write(
				CLAUDE,
				JSON.stringify({
					hooks: {
						Stop: [{ hooks: [{ command: "x/rogen-check.mjs" }] }],
					},
				})
			);

			const plan = await planned();

			expect(names(plan)).not.toContain(SCRIPT);
			expect(plan?.notes).toContain(
				"The Rogen hook is registered for Claude Code already."
			);
		});

		it("should register a new agent without writing over a script that exists", async () => {
			await write(SCRIPT, "#!/bin/sh\n");
			await write(".codex/keep", "");

			const plan = await planned();

			expect(names(plan)).toEqual([
				"src/.gitkeep",
				".gitignore",
				"AGENTS.md",
				CODEX,
				"default.rogen.json",
			]);
		});

		it("should leave a file that is not plain JSON alone, and say so", async () => {
			await write(CLAUDE, "{ // mine\n}");
			await write(".codex/keep", "");

			const plan = await planned();

			expect(names(plan)).toEqual([
				"src/.gitkeep",
				".gitignore",
				"AGENTS.md",
				"CLAUDE.md",
				SCRIPT,
				CODEX,
				"default.rogen.json",
			]);
			expect(plan?.notes).toEqual([
				".claude/settings.json isn't plain JSON, so it was left alone. Fix it, then run 'rogen init --agent-hook' to add the hook: https://rogen-roblox.vercel.app/docs/v2/agents",
			]);
		});

		it("should not write the script when the only file is not plain JSON, even when the hook was asked for", async () => {
			await write(CLAUDE, "{ // mine\n}");

			const plan = await planned();

			expect(names(plan)).not.toContain(SCRIPT);
			expect(names(plan)).not.toContain(CLAUDE);
			expect(plan?.notes).toEqual([
				".claude/settings.json isn't plain JSON, so it was left alone. Fix it, then run 'rogen init --agent-hook' to add the hook: https://rogen-roblox.vercel.app/docs/v2/agents",
			]);
		});

		it("should not write the script when the only file is not plain JSON and no hook was asked for, and say how to add it", async () => {
			await write(CLAUDE, "{ // mine\n}");

			const plan = await asking(answersEverything());

			expect(names(plan)).not.toContain(SCRIPT);
			expect(plan?.notes).toEqual([
				".claude/settings.json isn't plain JSON, so it was left alone. Fix it, then run 'rogen init --agent-hook' to add the hook: https://rogen-roblox.vercel.app/docs/v2/agents",
			]);
		});

		it("should say the same when the script is already there", async () => {
			await write(CLAUDE, "{ // mine\n}");
			await write(SCRIPT, "// hook");

			const plan = await asking(answersEverything());

			expect(plan?.notes).toEqual([
				".claude/settings.json isn't plain JSON, so it was left alone. Fix it, then run 'rogen init --agent-hook' to add the hook: https://rogen-roblox.vercel.app/docs/v2/agents",
			]);
		});

		it("should say what the script needs, and what an agent asks of the user", async () => {
			await write(".claude/keep", "");
			await write(".codex/keep", "");

			const plan = await planned();

			expect(plan?.nextSteps.setup).toEqual([
				"The hook runs the Rogen in node_modules/.bin, else the one on the PATH; install Rogen in the project or globally.",
				"Codex runs a new hook only once you trust it: open /hooks in Codex to review it.",
			]);
		});

		it("should fail rather than write over a file it can't read", async () => {
			await write(CLAUDE, "{}");
			jest.spyOn(fileSystem, "readFile").mockRejectedValueOnce(
				new Error("busy")
			);

			const result = await serviceFor(answersEverything()).plan();

			expect((result as ResultError<Error>).error.message).toBe(
				"Failed to read .claude/settings.json: busy"
			);
		});
	});

	describe("Darklua", () => {
		it("should set up nothing of Darklua's in a new project, where Darklua is found", async () => {
			processes.installed.delete("rojo");
			processes.installed.set("rokit", "/bin/rokit");
			await write(".darklua.json", "{}");

			const plan = (
				await serviceFor().plan({
					ask: false,
					choices: { sample: false, agentRules: false },
				})
			).unwrap();

			expect(plan?.files.map(({ fileName }) => fileName).sort()).toEqual([
				".gitignore",
				"default.rogen.json",
				"rokit.toml",
				"src/.gitkeep",
			]);
			expect(
				plan?.files.find(({ fileName }) => fileName === "rokit.toml")
					?.content
			).toBe(`[tools]\nrojo = "rojo-rbx/rojo@${RojoServer.PINNED}"\n`);
			expect(plan?.decided.map(({ question }) => question)).not.toContain(
				"darklua"
			);
		});

		describe("lifting a project whose processor writes a folder of its own", () => {
			const HAND_WRITTEN = {
				name: "mine",
				tree: {
					$className: "DataModel",
					ReplicatedStorage: { Shared: { $path: "build/shared" } },
					ServerScriptService: { Server: { $path: "build/server" } },
				},
			};

			const liftPlan = async () => {
				await write(
					"default.project.json",
					JSON.stringify(HAND_WRITTEN)
				);
				await write("src/shared/Util.luau");
				await write("src/server/Main.server.luau");
				await write("build/shared/Util.luau");
				await write("build/server/Main.server.luau");
				return (
					await serviceFor().plan({
						ask: false,
						choices: { agentRules: false },
					})
				).unwrap();
			};

			const configIn = (plan: InitPlan | undefined, fileName: string) =>
				JSON.parse(
					plan?.files.find((file) => file.fileName === fileName)
						?.content ?? "null"
				);

			it("should root the default at the source and read the folder in dist.rogen.json", async () => {
				await write(".darklua.json", "{}");

				const plan = await liftPlan();

				expect(configIn(plan, "default.rogen.json")).toEqual({
					name: "mine",
					sourcePaths: ["src"],
					routes: {
						shared: "ReplicatedStorage/Shared",
						server: "ServerScriptService/Server",
						client: "StarterPlayer/StarterPlayerScripts",
						"*": "ReplicatedStorage/Shared",
					},
					tree: { $className: "DataModel" },
				});
				expect(configIn(plan, "dist.rogen.json")).toEqual({
					...configIn(plan, "default.rogen.json"),
					compiledPath: "build",
				});
				expect(plan?.warnings).toEqual([]);
			});

			it("should serve with --json and say to run it in the background when the output is plain", async () => {
				for (const place of ["lobby", "match"]) {
					await write(
						`${place}.project.json`,
						JSON.stringify({
							name: place,
							tree: { $className: "DataModel" },
						})
					);
				}
				await write("src/A.luau");

				const plan = (
					await serviceFor(
						new MockPromptService([], false),
						directory,
						{},
						true
					).plan({ ask: false, choices: { agentRules: false } })
				).unwrap();

				expect(plan?.nextSteps.run).toEqual([
					"rogen serve lobby --json",
				]);
				expect(plan?.nextSteps.edits).toEqual([
					"Serve another place from a second terminal, with its own --port: 'rogen serve match --json --port 34873'.",
					expect.stringContaining("so edit lobby.rogen.json"),
					"Routing guide: https://rogen-roblox.vercel.app/docs/v2/routing",
					"'rogen serve' keeps running, so start it in the background.",
				]);
			});

			it("should say what it took from the project file and serve the processed config", async () => {
				await write(".darklua.json5", "{}");

				const plan = await liftPlan();

				expect(plan?.notes).toContain(
					"Took build as Darklua's output, since .darklua.json5 is here. default.rogen.json reads src, and dist.rogen.json reads build."
				);
				expect(plan?.nextSteps.run).toEqual(["rogen serve dist"]);
				expect(plan?.processed).toEqual({
					folder: "build",
					sourcePath: "src",
				});
			});

			it("should say the project file now builds the unprocessed code, and how to build the processed", async () => {
				await write(".darklua.json5", "{}");

				const plan = await liftPlan();

				expect(plan?.nextSteps.edits).toContain(
					"default.project.json built build before, and now builds src, which Darklua hasn't processed. Build releases with 'rogen build dist'."
				);
			});

			it("should route the mounted folder, when no processor config says who writes it", async () => {
				const plan = await liftPlan();

				expect(
					configIn(plan, "default.rogen.json").sourcePaths
				).toEqual(["build"]);
				expect(configIn(plan, "dist.rogen.json")).toBeNull();
				expect(plan?.notes.join("\n")).not.toContain("repeat");
				expect(plan?.processed).toBeUndefined();
				expect(plan?.nextSteps.run).toEqual(["rogen serve"]);
			});

			it("should not take a mirrored folder for the processor's output when a mounted folder lies outside it", async () => {
				await write(".darklua.json", "{}");
				await write(
					"default.project.json",
					JSON.stringify({
						name: "mine",
						tree: {
							$className: "DataModel",
							ReplicatedStorage: {
								Shared: { $path: "build/shared" },
								Lib: { $path: "lib" },
							},
						},
					})
				);
				await write("src/shared/Util.luau");
				await write("build/shared/Util.luau");
				await write("lib/A.luau");

				const plan = await serviceFor()
					.plan({ ask: false, choices: { agentRules: false } })
					.then((planned) => planned.unwrap());

				expect(plan?.notes.join("\n")).not.toContain(
					"Darklua's output"
				);
			});

			it("should leave a package folder alone", async () => {
				await write(".darklua.json", "{}");
				await write(
					"default.project.json",
					JSON.stringify({
						tree: {
							$className: "DataModel",
							ReplicatedStorage: {
								Packages: { $path: "Packages" },
								Shared: { $path: "src/shared" },
							},
						},
					})
				);
				await write("src/shared/Util.luau");
				await write("Packages/Promise.lua");

				const plan = (
					await serviceFor().plan({
						ask: false,
						choices: { agentRules: false },
					})
				).unwrap();

				expect(configIn(plan, "dist.rogen.json")).toBeNull();
				expect(
					configIn(plan, "default.rogen.json").tree.ReplicatedStorage
				).toEqual({ Packages: { $path: "Packages" } });
			});
		});
	});

	describe("source paths", () => {
		const planOf = async () =>
			(
				await serviceFor().plan({
					ask: false,
					choices: { agentRules: false },
				})
			).unwrap();

		const configOf = (plan: InitPlan | undefined) =>
			JSON.parse(
				plan?.files.find(
					({ fileName }) => fileName === "default.rogen.json"
				)?.content ?? "null"
			);

		const lift = (tree: object) =>
			write(
				"default.project.json",
				JSON.stringify({
					name: "mine",
					tree: { $className: "DataModel", ...tree },
				})
			);

		describe("the project's name", () => {
			it("should name a new project after its folder, as rojo init does", async () => {
				await write("src/Shop/Server/Main.server.luau", "print(1)");

				expect(configOf(await planOf()).name).toBe("my-game");
			});

			it("should keep the name of a lifted project file, else take the folder's", async () => {
				await lift({});
				const named = configOf(await planOf()).name;
				await write(
					"default.project.json",
					JSON.stringify({ tree: { $className: "DataModel" } })
				);

				expect([named, configOf(await planOf()).name]).toEqual([
					"mine",
					"my-game",
				]);
			});
		});

		describe("Rojo's template layout without a project file", () => {
			const rojoTemplate = {
				ReplicatedStorage: { Shared: { $path: "src/shared" } },
				ServerScriptService: { Server: { $path: "src/server" } },
				StarterPlayer: {
					StarterPlayerScripts: { Client: { $path: "src/client" } },
				},
			};

			it.each([
				["with init scripts", "init.server.luau", "init.client.luau"],
				[
					"without init scripts",
					"Main.server.luau",
					"Main.client.luau",
				],
			])(
				"should get the config a lift of the project file of 'rojo init' gets, %s",
				async (_, server, client) => {
					await write(`src/server/${server}`, "print(1)");
					await write(`src/client/${client}`, "print(1)");
					await write("src/shared/Hello.luau", "return 1");

					const planned = await planOf();
					await lift(rojoTemplate);
					const lifted = configOf(await planOf());

					expect(configOf(planned)).toEqual({
						...lifted,
						name: "my-game",
					});
					expect(planned?.action).toBe("create");
					expect(planned?.liftedFrom).toBeUndefined();
				}
			);

			it("should mount only the folders of the template that are there", async () => {
				await write("src/server/init.server.luau", "print(1)");

				const { tree } = configOf(await planOf());

				expect(tree).toEqual({
					$className: "DataModel",
					ServerScriptService: { Server: { $path: "src/server" } },
				});
			});

			it("should route as a new project does where no folder of the template holds code", async () => {
				await write("src/Shop/Server/Main.server.luau", "print(1)");
				await write("src/shared/.gitkeep");

				const { tree } = configOf(await planOf());

				expect(tree).toEqual({ $className: "DataModel" });
			});
		});

		describe("folders named after services without a project file", () => {
			it("should say it places a folder named after a service there", async () => {
				await write("ServerScriptService/Main.server.luau", "print(1)");

				expect((await planOf())?.notes).toContain(
					"ServerScriptService is named after the service it goes in, so default.rogen.json places it there."
				);
			});

			it.each([["src/"], [""]])(
				"should get the config a lift of the project file that mounts them gets, in '%s'",
				async (folder) => {
					await write(
						`${folder}ServerScriptService/Main.server.luau`,
						"print(1)"
					);
					await write(
						`${folder}ReplicatedStorage/Modules/Util.luau`,
						"return 1"
					);
					await write(
						`${folder}StarterPlayer/StarterPlayerScripts/Main.client.luau`,
						"print(1)"
					);

					const planned = await planOf();
					await lift({
						ReplicatedStorage: {
							$path: `${folder}ReplicatedStorage`,
						},
						ServerScriptService: {
							$path: `${folder}ServerScriptService`,
						},
						StarterPlayer: {
							StarterPlayerScripts: {
								$path: `${folder}StarterPlayer/StarterPlayerScripts`,
							},
						},
					});
					const lifted = configOf(await planOf());

					expect(configOf(planned)).toEqual({
						...lifted,
						name: "my-game",
					});
					expect(planned?.warnings).toEqual([]);
				}
			);
		});

		describe("folders named after services beside others", () => {
			it("should route the folders beside them from src, as features", async () => {
				await write(
					"src/ServerScriptService/Main.server.luau",
					"print(1)"
				);
				await write("src/Combat/server/Sword.server.luau", "print(1)");

				const config = configOf(await planOf());

				expect(config).toMatchObject({
					sourcePaths: ["src"],
					routes: {
						ServerScriptService: "ServerScriptService",
						server: "ServerScriptService",
					},
					tree: { $className: "DataModel" },
				});
			});

			it("should keep src the source path where one folder is named after a service", async () => {
				await write(
					"src/ServerScriptService/Main.server.luau",
					"print(1)"
				);
				await write("src/server/Main.server.luau", "print(1)");

				const config = configOf(await planOf());

				expect(config).toMatchObject({
					sourcePaths: ["src"],
					routes: {
						ServerScriptService: "ServerScriptService",
						server: "ServerScriptService",
					},
				});
			});
		});

		it("should take the closest folder that holds every folder of code the project file mounts", async () => {
			await lift({
				ServerScriptService: { Server: { $path: "code/server" } },
				StarterPlayer: {
					StarterPlayerScripts: {
						Client: { $path: "code/client" },
					},
				},
			});
			await write("code/server/Main.server.luau");
			await write("code/client/Main.client.luau");
			await write("src/.gitkeep");

			const plan = await planOf();

			expect(configOf(plan)).toMatchObject({
				sourcePaths: ["code"],
				routes: {
					server: "ServerScriptService/Server",
					client: "StarterPlayer/StarterPlayerScripts/Client",
				},
			});
			expect(plan?.warnings).toEqual([]);
		});

		it("should take the parent of a lone mounted folder named after a route, when its route places the files there", async () => {
			await lift({
				ServerScriptService: { Server: { $path: "src/server" } },
			});
			await write("src/server/Main.server.luau");
			await write("src/server/Admin/Ban.luau");

			const plan = await planOf();

			expect(configOf(plan)).toMatchObject({
				sourcePaths: ["src"],
				routes: { server: "ServerScriptService/Server" },
				tree: { $className: "DataModel" },
			});
			expect(plan?.warnings).toEqual([]);
		});

		it("should take the parent of a lone mounted folder named after a route when the parent also mounts a folder no route reaches, if that folder holds no code", async () => {
			await lift({
				ServerScriptService: { Server: { $path: "src/server" } },
				Workspace: { Map: { $path: "src/assets/map" } },
			});
			await write("src/server/Main.server.luau");
			await write("src/assets/map/Map.rbxm");

			const plan = await planOf();

			expect(configOf(plan)).toMatchObject({
				sourcePaths: ["src"],
				routes: { server: "ServerScriptService/Server" },
			});
		});

		describe("of feature folders", () => {
			const features = {
				ReplicatedStorage: {
					Shared: {
						$className: "Folder",
						Combat: { $path: "src/common/Combat/Shared" },
					},
				},
				ServerScriptService: {
					Combat: { $path: "src/common/Combat/Server" },
					Lobby: { $path: "src/lobby/Lobby/Server" },
				},
			};

			it("should take the folders that hold the features as source paths, and route each side", async () => {
				await lift(features);
				await write("src/common/Combat/Shared/Damage.luau");
				await write("src/common/Combat/Server/Hit.server.luau");
				await write("src/lobby/Lobby/Server/Queue.server.luau");

				const config = configOf(await planOf());

				expect(config.sourcePaths).toEqual(["src/common", "src/lobby"]);
				expect(config.routes).toMatchObject({
					Shared: "ReplicatedStorage/Shared",
					Server: "ServerScriptService",
				});
				expect(config.tree).toEqual({
					$className: "DataModel",
					ReplicatedStorage: { Shared: { $className: "Folder" } },
				});
			});

			it("should keep the mounts in the tree, under one source path, when a side can't be routed", async () => {
				await lift({
					...features,
					ServerStorage: {
						Ui: { $path: "src/lobby/Lobby/Client" },
					},
				});
				await write("src/common/Combat/Server/Hit.server.luau");
				await write("src/lobby/Lobby/Server/Queue.server.luau");
				await write("src/lobby/Lobby/Client/Ui.luau");

				const config = configOf(await planOf());

				expect(config.sourcePaths).toEqual(["src"]);
				expect(config.tree.ServerScriptService).toEqual(
					features.ServerScriptService
				);
			});

			it("should not take source paths that hold one another", async () => {
				await lift({
					ServerScriptService: {
						Combat: { $path: "src/Combat/Server" },
						Lobby: { $path: "src/Combat/Lobby/Lobby/Server" },
					},
				});
				await write("src/Combat/Server/Hit.server.luau");
				await write("src/Combat/Lobby/Lobby/Server/Queue.server.luau");

				const config = configOf(await planOf());

				expect(config.sourcePaths).toEqual(["src/Combat"]);
			});
		});

		it("should keep a lone folder named after a route at the top of the project in the tree", async () => {
			const tree = {
				ServerScriptService: { Server: { $path: "server" } },
			};
			await lift(tree);
			await write("server/Main.server.luau");

			const plan = await planOf();

			expect(configOf(plan)).toMatchObject({
				sourcePaths: ["src"],
				tree: { $className: "DataModel", ...tree },
			});
			expect(plan?.warnings).toEqual([]);
		});

		it("should keep folders mounted at the top of the project in the tree", async () => {
			const tree = {
				ServerScriptService: { Server: { $path: "server" } },
				StarterPlayer: {
					StarterPlayerScripts: { Client: { $path: "client" } },
				},
				ReplicatedStorage: { Shared: { $path: "shared" } },
			};
			await lift(tree);
			await write("server/Main.server.luau");
			await write("client/Main.client.luau");
			await write("shared/Util.luau");

			const plan = await planOf();

			expect(configOf(plan)).toMatchObject({
				sourcePaths: ["src"],
				tree: { $className: "DataModel", ...tree },
			});
			expect(plan?.warnings).toEqual([]);
		});

		it("should keep a lone mounted folder with an init file in the tree and route nothing", async () => {
			const tree = { ReplicatedStorage: { MyLib: { $path: "src" } } };
			await lift(tree);
			await write("src/init.luau");
			await write("src/Util.luau");

			const plan = await planOf();

			expect(configOf(plan)).toMatchObject({
				sourcePaths: [],
				tree: { $className: "DataModel", ...tree },
			});
			expect(plan?.warnings).toEqual([]);
		});

		it("should keep a folder inside a mounted folder with an init file in the tree, not make it the source path", async () => {
			const tree = {
				ReplicatedStorage: { Game: { $path: "src" } },
				ServerStorage: { Sub: { $path: "src/Sub" } },
			};
			await lift(tree);
			await write("src/init.luau");
			await write("src/Sub/X.luau");

			const plan = await planOf();

			expect(configOf(plan)).toMatchObject({
				sourcePaths: [],
				tree: { $className: "DataModel", ...tree },
			});
		});

		it("should leave out a standard route that folders in the lifted source path would move", async () => {
			await lift({ ReplicatedStorage: { Lib: { $path: "src" } } });
			await write("src/Signal.luau");
			await write("src/comm/init.luau");
			await write("src/comm/Server/init.luau");
			await write("src/comm/Client/init.luau");

			const plan = await planOf();

			expect(configOf(plan).routes).toEqual({
				Shared: "ReplicatedStorage/Shared",
				"*": "ReplicatedStorage/Lib",
			});
		});

		it("should leave out the server and client routes that a script suffix in a mounted source path would follow", async () => {
			await lift({ ReplicatedStorage: { Game: { $path: "src" } } });
			await write("src/Boot.server.luau");
			await write("src/Systems/Ui.client.luau");
			await write("src/Systems/Util.luau");

			const plan = await planOf();

			expect(configOf(plan).routes).toEqual({
				shared: "ReplicatedStorage/Shared",
				"*": "ReplicatedStorage/Game",
			});
		});

		it("should keep the standard routes when a derived route folder holds the script suffixes", async () => {
			await lift({
				ReplicatedStorage: { Shared: { $path: "src/shared" } },
				ServerScriptService: { Server: { $path: "src/server" } },
			});
			await write("src/shared/Util.luau");
			await write("src/server/Boot.server.luau");

			const plan = await planOf();

			expect(configOf(plan).routes).toMatchObject({
				shared: "ReplicatedStorage/Shared",
				server: "ServerScriptService/Server",
				client: "StarterPlayer/StarterPlayerScripts",
			});
		});

		it("should take the project's only code folder when the folder above a route-named one cannot route the mounts inside", async () => {
			const tree = {
				ReplicatedStorage: {
					X: { $path: "code/server/x" },
					Y: { $path: "code/server/y" },
				},
			};
			await lift(tree);
			await write("code/server/x/A.luau");
			await write("code/server/y/B.luau");

			const plan = await planOf();

			expect(configOf(plan).sourcePaths).toEqual(["code"]);
		});

		it("should never take the project's own folder or a package folder", async () => {
			await lift({
				Workspace: { Map: { $path: "." } },
				ReplicatedStorage: {
					Packages: { $path: "Packages" },
					Shared: { $path: "code/shared" },
				},
				ServerScriptService: { Server: { $path: "code/server" } },
			});
			await write("wally.toml");
			await write("Packages/Promise.luau");
			await write("code/shared/Util.luau");
			await write("code/server/Main.server.luau");

			expect(configOf(await planOf()).sourcePaths).toEqual(["code"]);
		});

		it("should take roblox-ts's source path from the rootDir of tsconfig.json", async () => {
			await write(
				"package.json",
				JSON.stringify({ devDependencies: { "roblox-ts": "^3.0.0" } })
			);
			await write(
				"tsconfig.json",
				JSON.stringify({
					compilerOptions: { rootDir: "game", outDir: "out" },
				})
			);
			await lift({
				ServerScriptService: { Server: { $path: "out/server" } },
				ReplicatedStorage: { Shared: { $path: "out/shared" } },
			});
			await write("game/server/main.server.ts");
			await write("out/server/main.server.luau");
			await write("out/shared/util.luau");

			expect(configOf(await planOf())).toMatchObject({
				sourcePaths: ["game"],
				compiledPath: "out",
			});
		});

		it("should warn of code that no source path holds, by code", async () => {
			await write("game/Main.server.luau");
			await write("lib/Util.luau");

			const plan = await planOf();

			expect(configOf(plan).sourcePaths).toEqual(["src"]);
			expect(plan?.warnings).toEqual([
				warningDiagnostic(
					"init.codeOutsideSourcePaths",
					{ resource: "default.rogen.json" },
					`game and lib hold code outside the source paths and mounts, so it is not placed. Move it into src, or add its folder to "sourcePaths".`
				),
			]);
		});

		it("should name no source path to move code into when Rojo's template folders all hold init files", async () => {
			await write("src/server/init.server.luau");
			await write("src/client/init.client.luau");
			await write("src/shared/init.luau");
			await write("tools/Gen.luau");

			const plan = await planOf();

			expect(configOf(plan).sourcePaths).toEqual([]);
			expect(plan?.warnings.map(({ message }) => message)).toEqual([
				`tools holds code outside the source paths and mounts, so it is not placed. Add its folder to "sourcePaths".`,
			]);
		});

		it("should not call a TypeScript file at the root code, since it is a tool's configuration", async () => {
			await write("game/Main.server.luau");
			await write("eslint.config.ts");
			await write("vite.config.tsx");

			const plan = await planOf();

			expect(plan?.warnings).toEqual([]);
		});

		it("should not warn of code outside the source paths and mounts of a lifted project, since Rojo left it out too", async () => {
			await lift({
				ServerScriptService: { Admin: { $path: "src/server/Admin" } },
				ReplicatedStorage: { Packages: { $path: "Packages" } },
			});
			await write("wally.toml");
			await write("Packages/Promise.luau");
			await write("src/server/Admin/Ban.luau");
			await write("src/server/Main.server.luau");

			const plan = await planOf();

			expect(configOf(plan).sourcePaths).toEqual(["src/server/Admin"]);
			expect(plan?.warnings).toEqual([]);
		});

		it("should not warn of code that another project file of the folder mounts, since a demo place or a test runner places it", async () => {
			await write("src/server/Main.server.luau");
			await write("ci/RunTests.luau");
			await write("tools/Gen.luau");
			await write(
				"test.project.json",
				JSON.stringify({ name: "test", tree: { $path: "ci" } })
			);

			const plan = await planOf();

			expect(plan?.warnings.map(({ message }) => message)).toEqual([
				expect.stringMatching(/^tools holds code outside/),
			]);
		});
	});

	describe("comments of a lifted project file", () => {
		const commented = `{
  // why this game exists
  "name": "mine",
  "tree": {
    "$className": "DataModel",
    // keep in sync with wally.toml
    "ReplicatedStorage": { "Packages": { "$path": "Packages" } }
  }
}`;

		it("should warn which comments the config doesn't keep, before it writes over the project file", async () => {
			await write("default.project.json", commented);
			await write("Packages/P.luau", "return 1");
			await write("src/server/a.server.luau", "print(1)");

			const plan = (await serviceFor().plan()).unwrap();

			expect(
				plan?.warnings.filter(
					({ code }) => code === "init.commentsDropped"
				)
			).toEqual([
				warningDiagnostic(
					"init.commentsDropped",
					{ resource: "default.project.json" },
					"default.rogen.json keeps 1 of the 2 comments of default.project.json, and init writes default.project.json over it, so the others are lost. 'rogen init --dry-run' shows this first."
				),
			]);
		});

		it("should say git has the comments when it tracks the project file", async () => {
			await write("default.project.json", commented);
			await write("Packages/P.luau", "return 1");
			processes.installed.set("git", "/bin/git");
			processes.outputs.set("/bin/git", {
				code: 0,
				stdout: "",
				stderr: "",
			});

			const plan = (await serviceFor().plan()).unwrap();

			expect(
				plan?.warnings.find(
					({ code }) => code === "init.commentsDropped"
				)?.message
			).toContain(
				"so the others are lost from the folder, though git still has them."
			);
		});

		it("should not warn of a project file with no comments, or one whose comments all stay", async () => {
			await write(
				"default.project.json",
				JSON.stringify({
					name: "mine",
					tree: { $className: "DataModel" },
				})
			);

			const plan = (await serviceFor().plan()).unwrap();

			expect(plan?.warnings).toEqual([]);
		});
	});

	describe("Rojo", () => {
		const PIN = `rojo-rbx/rojo@${RojoServer.PINNED}`;
		const PLUGIN_LINE =
			"Run 'rogen plugin install' to install Rojo's Studio plugin.";
		const names = (plan: { files: readonly PlannedFile[] } | undefined) =>
			plan?.files.map(({ fileName }) => fileName);
		const fileOf = (
			plan: { files: readonly PlannedFile[] } | undefined,
			name: string
		) => plan?.files.find(({ fileName }) => fileName === name);

		beforeEach(() => {
			processes.installed.delete("rojo");
		});

		it("should do nothing when Rojo runs and no tool manager is installed", async () => {
			processes.installed.set("rojo", "/bin/rojo");
			processes.outputs.set("/bin/rojo", ROJO_VERSION);

			const plan = (await serviceFor().plan()).unwrap();

			expect(plan?.nextSteps.setup).toEqual([]);
			expect(names(plan)).not.toContain("rokit.toml");
		});

		it("should pin Rojo when it runs and a tool manager is installed", async () => {
			processes.installed.set("rojo", "/bin/rojo");
			processes.outputs.set("/bin/rojo", ROJO_VERSION);
			processes.installed.set("rokit", "/bin/rokit");

			const plan = (await serviceFor().plan()).unwrap();

			expect(fileOf(plan, "rokit.toml")).toEqual({
				fileName: "rokit.toml",
				content: `[tools]\nrojo = "${PIN}"\n`,
			});
			expect(plan?.nextSteps.setup).toContainEqual(
				"Run 'rokit install' to install Rojo."
			);
		});

		it("should write the pin into a new file of the manager found, and name its install command", async () => {
			processes.installed.set("rokit", "/bin/rokit");

			const plan = (await serviceFor().plan()).unwrap();

			expect(fileOf(plan, "rokit.toml")).toEqual({
				fileName: "rokit.toml",
				content: `[tools]\nrojo = "${PIN}"\n`,
			});
			expect(plan?.commands).toEqual([]);
			expect(plan?.nextSteps.setup).toEqual([
				"Run 'rokit install' to install Rojo.",
				PLUGIN_LINE,
			]);
		});

		it("should add to the Rokit file that is there, keeping what it has", async () => {
			processes.installed.set("rokit", "/bin/rokit");
			await write(
				"rokit.toml",
				'[tools]\nwally = "UpliftGames/wally@0.3.2"\n'
			);

			const plan = (await serviceFor().plan()).unwrap();

			expect(fileOf(plan, "rokit.toml")).toEqual({
				fileName: "rokit.toml",
				content: `[tools]\nwally = "UpliftGames/wally@0.3.2"\nrojo = "${PIN}"\n`,
				addition: "Rojo's pin",
			});
		});

		it("should use Aftman for Aftman alone", async () => {
			processes.installed.set("aftman", "/bin/aftman");

			const plan = (await serviceFor().plan()).unwrap();

			expect(fileOf(plan, "aftman.toml")?.content).toBe(
				`[tools]\nrojo = "${PIN}"\n`
			);
			expect(plan?.nextSteps.setup[0]).toBe(
				"Run 'aftman install' to install Rojo."
			);
		});

		it("should write Foreman's line itself and name foreman install", async () => {
			processes.installed.set("foreman", "/bin/foreman");
			await write("foreman.toml", "[tools]\n");

			const plan = (await serviceFor().plan()).unwrap();

			expect(fileOf(plan, "foreman.toml")).toEqual({
				fileName: "foreman.toml",
				content: `[tools]\nrojo = { github = "rojo-rbx/rojo", version = "${RojoServer.PINNED}" }\n`,
				addition: "Rojo's pin",
			});
			expect(plan?.nextSteps.setup[0]).toBe(
				"Run 'foreman install' to install Rojo."
			);
		});

		it("should write rokit.toml and print Rokit's installer when no manager is installed", async () => {
			const plan = (await serviceFor().plan()).unwrap();

			expect(fileOf(plan, "rokit.toml")?.content).toBe(
				`[tools]\nrojo = "${PIN}"\n`
			);
			expect(plan?.commands).toEqual([]);
			expect(plan?.nextSteps.setup[0]).toMatch(
				/^Install Rokit with '.*rojo-rbx\/rokit\/main\/scripts\/install.*' \(https:\/\/github\.com\/rojo-rbx\/rokit\), then run 'rokit install' here\.$/
			);
			expect(plan?.nextSteps.setup[1]).toBe(PLUGIN_LINE);
		});

		it("should still add the pin to the folder's manager file when that manager is not installed", async () => {
			await write("aftman.toml", "[tools]\n");

			const plan = (await serviceFor().plan()).unwrap();

			expect(fileOf(plan, "aftman.toml")).toMatchObject({
				content: `[tools]\nrojo = "${PIN}"\n`,
				addition: "Rojo's pin",
			});
			expect(names(plan)).not.toContain("rokit.toml");
			expect(plan?.nextSteps.setup[0]).toBe(
				"Install Aftman (https://github.com/LPGhatguy/aftman), then run 'aftman install' here."
			);
		});

		it("should run nothing, and decide nothing about it, in a run that can't ask", async () => {
			processes.installed.set("rokit", "/bin/rokit");

			const plan = (await serviceFor().plan()).unwrap();

			expect(plan?.commands).toEqual([]);
			expect(
				plan?.decided.filter(({ flag }) => /rojo|studio/.test(flag))
			).toEqual([]);
		});

		it("should ask nothing about it in a terminal", async () => {
			processes.installed.set("rokit", "/bin/rokit");
			const prompts = new MockPromptService({});

			await serviceFor(askingEach(prompts)).plan();

			expect(prompts.asked.join("\n")).not.toMatch(/Pin|Install|Rokit/);
		});

		it("should not pin it once Rojo is pinned, here or above", async () => {
			processes.installed.set("rokit", "/bin/rokit");
			await write("rokit.toml", "[tools]\n");
			await fileSystem.writeFile(
				path.resolve("/mock/aftman.toml"),
				`[tools]\nrojo = "${PIN}"\n`
			);

			const plan = (await serviceFor().plan()).unwrap();

			expect(fileOf(plan, "rokit.toml")).toBeUndefined();
			expect(plan?.nextSteps.setup).toEqual([]);
		});

		it("should not pin it when the file uses the name rojo for another tool", async () => {
			processes.installed.set("rokit", "/bin/rokit");
			await write("rokit.toml", '[tools]\nrojo = "someone/fork@1.0.0"\n');

			const plan = (await serviceFor().plan()).unwrap();

			expect(fileOf(plan, "rokit.toml")).toBeUndefined();
		});
	});

	describe("a project of a kind", () => {
		const files = (plan: InitPlan | undefined) =>
			Object.fromEntries(
				(plan?.files ?? []).map(({ fileName, content }) => [
					fileName,
					content,
				])
			);

		it("should start a model with Rojo's template and no routes", async () => {
			const plan = (
				await serviceFor().plan({ choices: { kind: "model" } })
			).unwrap();

			expect(Object.keys(files(plan))).toEqual([
				"README.md",
				".gitignore",
				"src/init.luau",
				"AGENTS.md",
				"default.rogen.json",
			]);
			expect(JSON.parse(files(plan)["default.rogen.json"])).toEqual({
				name: "my-game",
				tree: { $path: "src" },
			});
			expect(plan?.nextSteps.run).toEqual([
				'rogen build -o "my-game.rbxmx"',
			]);
		});

		it.each(["src", "lib"])(
			"should start a model that mounts %s where that folder is one module",
			async (folder) => {
				await write(`${folder}/init.luau`, "return {}");
				await write(`${folder}/Util.luau`, "return {}");

				const plan = (await serviceFor().plan()).unwrap();

				expect(JSON.parse(files(plan)["default.rogen.json"])).toEqual({
					name: "my-game",
					tree: { $path: folder },
				});
				expect(Object.keys(files(plan))).not.toContain("src/init.luau");
				expect(plan?.decided).toContainEqual({
					question: "kind",
					value: "model",
					flag: "--kind",
				});
				expect(plan?.nextSteps.run).toEqual([
					'rogen build -o "my-game.rbxmx"',
				]);
			}
		);

		it.each([
			["a folder of code", "lib/Util.luau"],
			["a script at the root", "Main.server.luau"],
		])(
			"should start a place, and warn, where the module folder has %s beside it",
			async (_, other) => {
				await write("src/init.luau", "return {}");
				await write(other, "return {}");

				const plan = (await serviceFor().plan()).unwrap();

				expect(plan?.decided).toContainEqual({
					question: "kind",
					value: "place",
					flag: "--kind",
				});
				expect(plan?.warnings.map(({ code }) => code)).toContain(
					"init.codeOutsideSourcePaths"
				);
			}
		);

		it.each([
			["init.luau", "model", 'rogen build -o "lib.rbxmx"'],
			["init.server.luau", "plugin", 'rogen build -p "lib.rbxm"'],
		])(
			"should lift a project file whose root is %s as the kind it is, with that kind's steps",
			async (init, kind, step) => {
				await write(`src/${init}`, "return {}");
				await write(
					"default.project.json",
					JSON.stringify({ name: "lib", tree: { $path: "src" } })
				);

				const plan = (await serviceFor().plan()).unwrap();

				expect(plan?.decided).toContainEqual({
					question: "kind",
					value: kind,
					flag: "--kind",
				});
				expect(plan?.nextSteps.run).toEqual([step]);
				expect(plan?.nextSteps.edits.join("\n")).not.toContain(
					"feature folder"
				);
				expect(files(plan)).not.toHaveProperty(["README.md"]);
			}
		);

		it("should start a place where the folder's init is a script", async () => {
			await write("src/init.server.luau", "print(1)");

			const plan = (await serviceFor().plan()).unwrap();

			expect(plan?.decided).toContainEqual({
				question: "kind",
				value: "place",
				flag: "--kind",
			});
		});

		it("should start a plugin with a script that runs", async () => {
			const plan = (
				await serviceFor().plan({ choices: { kind: "plugin" } })
			).unwrap();

			expect(Object.keys(files(plan))).toContain("src/init.server.luau");
			expect(plan?.nextSteps.run).toEqual([
				'rogen build -p "my-game.rbxm"',
			]);
		});

		it("should leave a file of the template alone where one exists", async () => {
			await write("README.md", "mine");
			await write("src/init.luau", "return 1");

			const plan = (
				await serviceFor().plan({ choices: { kind: "model" } })
			).unwrap();

			expect(Object.keys(files(plan))).not.toContain("README.md");
			expect(Object.keys(files(plan))).not.toContain("src/init.luau");
		});

		describe("in a Wally package", () => {
			const gitignore = (plan: Awaited<ReturnType<typeof planOf>>) =>
				files(plan)[".gitignore"];
			const planOf = async () => (await serviceFor().plan()).unwrap();

			it("should leave the project files out of a new .gitignore, which Wally would leave out of the package", async () => {
				await write("wally.toml", '[package]\nname = "a/b"\n');

				expect(gitignore(await planOf())).not.toContain(
					"*.project.json"
				);
			});

			it("should leave an existing .gitignore as it is", async () => {
				await write("wally.toml", '[package]\nname = "a/b"\n');
				await write(".gitignore", "node_modules\n");

				const plan = await planOf();

				expect(Object.keys(files(plan))).not.toContain(".gitignore");
				expect(plan?.nextSteps.edits.join("\n")).not.toContain(
					"*.project.json"
				);
			});

			it("should hint at no ignore line under skipGit", async () => {
				await write("wally.toml", '[package]\nname = "a/b"\n');

				const plan = (
					await serviceFor().plan({ choices: { skipGit: true } })
				).unwrap();

				expect(plan?.nextSteps.edits.join("\n")).not.toContain(
					"*.project.json"
				);
			});

			it("should ignore the project files of a private package", async () => {
				await write(
					"wally.toml",
					'[package]\nname = "a/b"\nprivate = true\n'
				);

				expect(gitignore(await planOf())).toContain("*.project.json");
			});
		});

		describe("over places in subfolders", () => {
			const place = (name: string, className = "DataModel") =>
				write(
					`places/${name}/default.project.json`,
					JSON.stringify({ name, tree: { $className: className } })
				);

			it("should refuse, and name the places", async () => {
				await place("game");
				await place("lobby");

				const planned = await serviceFor().plan();

				expect(planned.isErr() && planned.error).toBeInstanceOf(
					UsageError
				);
				const message = planned.isErr() ? planned.error.message : "";
				expect(message).toContain("places/game");
				expect(message).toContain("places/lobby");
			});

			it("should say it for one place", async () => {
				await place("game");

				const planned = await serviceFor().plan();

				expect(planned.isErr() && planned.error.message).toContain(
					"places/game is a place of its own"
				);
			});

			it("should plan a project whose subfolders hold models", async () => {
				await place("lib", "Folder");

				expect((await serviceFor().plan()).isOk()).toBe(true);
			});

			it("should plan a lift of a project file at the root", async () => {
				await place("game");
				await write(
					"default.project.json",
					JSON.stringify({
						name: "x",
						tree: { $className: "DataModel" },
					})
				);

				expect((await serviceFor().plan()).isOk()).toBe(true);
			});
		});

		it("should write no .gitignore, and ask for no git, with skipGit", async () => {
			const plan = (
				await serviceFor().plan({ choices: { skipGit: true } })
			).unwrap();

			expect(Object.keys(files(plan))).not.toContain(".gitignore");
			expect(plan?.gitInit).toBe(false);
		});

		it("should ask for git init where git is installed and no work tree holds the folder", async () => {
			processes.installed.set("git", "/bin/git");

			const plan = (await serviceFor().plan()).unwrap();

			expect(plan?.gitInit).toBe(true);
		});

		it("should run git init when it writes, and only say so in a dry run", async () => {
			processes.installed.set("git", "/bin/git");
			processes.outputs.set("/bin/git", {
				code: 0,
				stdout: "",
				stderr: "",
			});
			const service = serviceFor();
			const plan = (await service.plan()).unwrap()!;
			const written: InitWritten[] = [];
			processes.execs.length = 0;

			await service.write(plan, (item) => written.push(item), true);
			expect(processes.execs).toEqual([]);
			await service.write(plan, (item) => written.push(item));

			expect(processes.execs.map(({ args }) => args)).toEqual([["init"]]);
			expect(written.filter(({ kind }) => kind === "git")).toHaveLength(
				2
			);
		});

		it("should say a git init that fails, and write the project all the same", async () => {
			processes.installed.set("git", "/bin/git");
			processes.outputs.set("/bin/git", {
				code: 128,
				stdout: "",
				stderr: "fatal: no\n",
			});
			const service = serviceFor();
			const plan = (await service.plan()).unwrap()!;
			const written: InitWritten[] = [];

			const result = await service.write(plan, (item) =>
				written.push(item)
			);

			expect(result.isOk()).toBe(true);
			expect(written).toContainEqual({
				kind: "git",
				failed: "fatal: no",
			});
		});

		it("should not ask for git init inside a work tree, here or above", async () => {
			processes.installed.set("git", "/bin/git");
			await fileSystem.createDirectory(path.resolve("/mock/.git"));

			const plan = (await serviceFor().plan()).unwrap();

			expect(plan?.gitInit).toBe(false);
			expect(plan?.files.map(({ fileName }) => fileName)).toContain(
				".gitignore"
			);
		});

		it("should not ask for git init without git", async () => {
			const plan = (await serviceFor().plan()).unwrap();

			expect(plan?.gitInit).toBe(false);
		});

		it("should take no source path when a lifted project takes no routes, and name none in the steps", async () => {
			await write("tsconfig.json", "{}");
			await write(
				"default.project.json",
				JSON.stringify({ name: "lib", tree: { $path: "src" } })
			);

			const plan = (await serviceFor().plan()).unwrap();

			expect(JSON.stringify(plan?.nextSteps)).not.toContain("undefined");
			expect(plan?.directories).toEqual([]);
		});

		it("should write the kind and the git step it took down when it can't ask", async () => {
			const plan = (await serviceFor().plan()).unwrap();

			expect(plan?.decided).toEqual(
				expect.arrayContaining([
					{ question: "kind", value: "place", flag: "--kind" },
					{ question: "skipGit", value: false, flag: "--skip-git" },
				])
			);
		});
	});

	describe("a roblox-ts model in a folder with no code", () => {
		it("should be refused, since a model starts as Luau", async () => {
			const result = await serviceFor().plan({
				choices: { kind: "model", language: "roblox-ts" },
			});

			expect(result.isErr() && result.error).toBeInstanceOf(UsageError);
			expect(result.isErr() && result.error.message).toContain(
				"--kind model starts a Luau model"
			);
		});
	});

	describe("a roblox-ts folder", () => {
		beforeEach(async () => {
			await write(
				"tsconfig.json",
				JSON.stringify({ compilerOptions: { outDir: "build" } })
			);
			await write("src/Shop/server/Main.server.ts", "print(1)");
		});

		it("should ignore what the compiler and npm write in a new .gitignore", async () => {
			await write(
				"package.json",
				JSON.stringify({ devDependencies: { "roblox-ts": "^3.0.0" } })
			);

			const plan = (await serviceFor().plan()).unwrap();

			expect(
				plan?.files.find(({ fileName }) => fileName === ".gitignore")
					?.content
			).toContain(
				"/build\n/include\n*.tsbuildinfo\n\n# Installed packages\n/node_modules\n"
			);
		});

		it("should take the folder a processor writes from the compiled code of a lifted project", async () => {
			await write(
				"tsconfig.json",
				JSON.stringify({
					compilerOptions: { rootDir: "src", outDir: "build" },
				})
			);
			await write(".darklua.json", "{}");
			await write("dist/Shop/Util.luau");
			await write(
				"default.project.json",
				JSON.stringify({
					name: "n",
					tree: {
						$className: "DataModel",
						ReplicatedStorage: { Game: { $path: "dist" } },
					},
				})
			);

			const plan = (await serviceFor().plan()).unwrap();

			expect(plan?.notes).toContain(
				"Took dist as Darklua's output, since .darklua.json is here. default.rogen.json reads src, and dist.rogen.json reads dist."
			);
		});

		it("should keep hand-written project files out of the ignored project files", async () => {
			await write("src/shared/Lib/default.project.json", "{}");
			await write("src/shared/Lib/src/init.luau", "return 1");
			await write("lobby.project.json", "{}");
			await write("src/server/a.server.luau", "print(1)");
			await write(
				"default.project.json",
				JSON.stringify({
					name: "n",
					tree: {
						$className: "DataModel",
						ServerScriptService: {
							Server: { $path: "src/server" },
						},
					},
				})
			);

			const plan = (await serviceFor().plan()).unwrap();

			const ignore = plan?.files.find(
				({ fileName }) => fileName === ".gitignore"
			)?.content;
			expect(ignore).toContain(
				"# Project files Rogen doesn't write\n!/lobby.project.json\n!/src/shared/Lib/default.project.json\n"
			);
			expect(ignore).not.toContain("!/default.project.json");
		});

		it("should watch with the project's own watch script", async () => {
			await write(
				"package.json",
				JSON.stringify({ scripts: { watch: "rbxtsc -w" } })
			);

			const plan = (await serviceFor().plan()).unwrap();

			expect(plan?.nextSteps.run).toEqual([
				"npm run watch",
				"rogen serve",
			]);
		});
	});

	describe("the sample", () => {
		const sampleFiles = (plan: InitPlan | undefined) =>
			(plan?.files ?? [])
				.map(({ fileName }) => fileName)
				.filter((fileName) =>
					/greeter|Greeter\/|^place\//.test(fileName)
				);

		it("should be left out where a script lies at the root of the folder", async () => {
			await write("Main.server.luau", "print(1)");

			const plan = (await serviceFor().plan()).unwrap();

			expect(sampleFiles(plan)).toEqual([]);
		});

		it("should be written where the root holds only files that are not code", async () => {
			await write("notes.md", "hi");

			const plan = (await serviceFor().plan()).unwrap();

			expect(sampleFiles(plan)).not.toEqual([]);
		});
	});

	describe("empty source folders", () => {
		const keptIn = async (choices: InitChoices) => {
			const plan = (await serviceFor().plan({ choices })).unwrap();
			return {
				gitkeeps: (plan?.files ?? [])
					.filter(({ fileName }) => fileName.endsWith(".gitkeep"))
					.map(({ fileName, content }) => [fileName, content]),
				directories: plan?.directories,
			};
		};

		it("should keep the source folder it makes in git with a .gitkeep", async () => {
			expect(await keptIn({ sample: false })).toEqual({
				gitkeeps: [["src/.gitkeep", ""]],
				directories: [],
			});
		});

		it("should keep each source folder of a multi-place game", async () => {
			expect(
				(await keptIn({ sample: false, places: true })).gitkeeps
			).toEqual([
				["src/common/.gitkeep", ""],
				["src/lobby/.gitkeep", ""],
			]);
		});

		it("should write none where the sample fills the folder", async () => {
			expect((await keptIn({})).gitkeeps).toEqual([]);
		});

		it("should write none in a folder that is there", async () => {
			await fileSystem.createDirectory(path.join(directory, "src"));

			expect(await keptIn({ sample: false })).toEqual({
				gitkeeps: [],
				directories: ["src"],
			});
		});
	});

	describe("a folder named on the command line", () => {
		it("should refuse a name that is a file, saying init needs a folder", async () => {
			await write("afile", "");

			const result = await serviceFor().plan({ place: "afile" });

			expect(result.isErr() && result.error).toMatchObject({
				message:
					"\"afile\" is a file, and init needs a folder. Name a folder, such as 'rogen init my-game'.",
			});
		});

		it("should refuse a folder below a file, saying init needs a folder", async () => {
			await write("afile", "");

			const result = await serviceFor().plan({ place: "afile/sub" });

			expect(result.isErr() && result.error).toMatchObject({
				message:
					"\"afile\" is a file, and init needs a folder. Name a folder, such as 'rogen init my-game'.",
			});
		});

		it("should refuse a link that points at nothing, saying init needs a folder", async () => {
			const readDirectory = fileSystem.readDirectory.bind(fileSystem);
			jest.spyOn(fileSystem, "readDirectory").mockImplementation(
				async (folder) => [
					...(await readDirectory(folder)),
					...(folder === directory
						? [
								["dangling", FileType.SymbolicLink] as [
									string,
									FileType,
								],
							]
						: []),
				]
			);

			const result = await serviceFor().plan({ place: "dangling" });

			expect(result.isErr() && result.error).toMatchObject({
				message:
					"\"dangling\" is a link to nothing, and init needs a folder. Name a folder, such as 'rogen init my-game'.",
			});
		});

		it("should start a project there, and make the folder", async () => {
			const plan = (
				await serviceFor().plan({ place: "newproj" })
			).unwrap();

			expect(plan?.directory).toBe(path.join(directory, "newproj"));
			expect(plan?.configs).toEqual(["newproj/default.rogen.json"]);
			expect(
				await fileSystem.exists(path.join(directory, "newproj"))
			).toBe(false);
		});

		it("should refuse a folder inside a source path of a config above it", async () => {
			await write(
				"default.rogen.json",
				JSON.stringify({ routes: { "*": "ReplicatedStorage" } })
			);
			await write("src/A.luau");

			const planned = await serviceFor().plan({ place: "src/inner" });

			expect(planned.isErr() && planned.error).toBeInstanceOf(UsageError);
			expect(planned.isErr() && planned.error.message).toContain(
				"src/inner is inside a source path of default.rogen.json"
			);
		});

		it("should start a model inside a source path of a config above it", async () => {
			await write(
				"default.rogen.json",
				JSON.stringify({ routes: { "*": "ReplicatedStorage" } })
			);
			await write("src/A.luau");

			const planned = await serviceFor().plan({
				place: "src/pkg",
				choices: { kind: "model" },
			});

			expect(planned.isOk()).toBe(true);
		});

		it("should add agent files beside a model config inside a source path", async () => {
			await write(
				"default.rogen.json",
				JSON.stringify({ routes: { "*": "ReplicatedStorage" } })
			);
			await write("src/A.luau");
			await write(
				"src/Lib/default.rogen.json",
				JSON.stringify({ tree: { $className: "Folder" } })
			);

			const planned = await serviceFor().plan({
				place: "src/Lib",
				choices: { agentRules: true },
			});

			expect(planned.isOk()).toBe(true);
		});

		it("should refuse the working folder when it is inside a source path", async () => {
			await write(
				"default.rogen.json",
				JSON.stringify({ routes: { "*": "ReplicatedStorage" } })
			);
			await write("src/A.luau");

			const planned = await serviceFor(
				new MockPromptService([], false),
				path.join(directory, "src")
			).plan();

			expect(planned.isErr() && planned.error.message).toContain(
				". is inside a source path"
			);
		});

		it("should start a project in a folder beside the source paths of a config above it", async () => {
			await write(
				"default.rogen.json",
				JSON.stringify({ routes: { "*": "ReplicatedStorage" } })
			);

			expect((await serviceFor().plan({ place: "inner" })).isOk()).toBe(
				true
			);
		});

		it("should name the folder after the project it starts", async () => {
			const plan = (
				await serviceFor().plan({
					place: "newproj",
					choices: { kind: "model" },
				})
			).unwrap();

			expect(plan?.nextSteps.run).toEqual([
				'rogen build -o "newproj.rbxmx"',
			]);
		});
		it("should look for Rojo from the root when no folder of the path is there, as on a drive that isn't mounted", async () => {
			jest.spyOn(fileSystem, "exists").mockResolvedValue(false);

			(await serviceFor().plan({ place: "newproj" })).unwrap();

			expect(processes.execs.map(({ cwd }) => cwd)).toContain(
				path.parse(directory).root
			);
		});
	});

	describe("plan", () => {
		it("should take every default when it can't ask", async () => {
			const plan = (await serviceFor().plan()).unwrap();

			expect(plan?.files.map(({ fileName }) => fileName)).toEqual([
				".gitignore",
				"src/Greeter/shared/Greeting.luau",
				"src/Greeter/server/Greeter.server.luau",
				"src/Greeter/client/Greeter.client.luau",
				"README.md",
				"AGENTS.md",
				"default.rogen.json",
			]);
			expect(plan?.configs).toEqual(["default.rogen.json"]);
			expect(plan?.nextSteps.run).toEqual(["rogen serve"]);
		});

		it("should resolve to nothing when the user cancels", async () => {
			const result = await serviceFor(
				new MockPromptService([CANCEL])
			).plan();

			expect(result.unwrap()).toBeUndefined();
		});

		it("should lift a hand-written project file into default.rogen.json", async () => {
			await write(
				"default.project.json",
				JSON.stringify({
					name: "mine",
					tree: { $className: "DataModel", Workspace: {} },
				})
			);

			const plan = (await serviceFor().plan()).unwrap();

			expect(plan?.files.at(-1)?.fileName).toBe("default.rogen.json");
			expect(
				JSON.parse(plan?.files.at(-1)?.content ?? "{}")
			).toMatchObject({
				name: "mine",
				tree: { $className: "DataModel", Workspace: {} },
			});
			expect(plan?.notes).toEqual([]);
		});

		it("should fail when the hand-written project file is not a project file", async () => {
			await write("default.project.json", "[]");

			const result = await serviceFor().plan();

			expect(
				result.isErr() &&
					result.error instanceof DiagnosticsError &&
					result.error.diagnostics
			).toMatchObject([{ code: "init.projectUnreadable" }]);
		});
	});

	describe("the summary of a new project", () => {
		const CREATE = "Create this project?";
		const review = (prompts: PromptService) => serviceFor(prompts).plan();

		it("should ask the language and the layout of an empty folder, then show the summary only", async () => {
			const prompts = new MockPromptService({
				"Which language?": "luau",
				"Single place or multi-place?": "one",
				[CREATE]: "yes",
			});

			const plan = (await review(prompts)).unwrap();

			expect(prompts.asked).toEqual([
				"Which language?",
				"Single place or multi-place?",
				CREATE,
			]);
			expect(plan?.files.map(({ fileName }) => fileName)).toContain(
				"default.rogen.json"
			);
			expect(plan?.decided).toEqual([]);
		});

		it("should not ask the language of a folder that has a tsconfig.json", async () => {
			await write("tsconfig.json", "{}");
			await write(
				"package.json",
				JSON.stringify({ devDependencies: { "roblox-ts": "^3.0.0" } })
			);
			const prompts = new MockPromptService({ [CREATE]: "yes" });

			await review(prompts);

			expect(prompts.asked).toEqual([CREATE]);
		});

		it("should show the choices and every file the plan writes", async () => {
			const prompts = new MockPromptService({
				"Which language?": "luau",
				[CREATE]: "yes",
			});

			await review(prompts);
			const shown = prompts.prompts.at(-1)?.description ?? "";

			expect(shown).toMatch(
				/^Luau, single place, with the Greeter sample$/m
			);
			expect(shown).toMatch(/^ {2}server {7}→ ServerScriptService$/m);
			expect(shown).not.toContain("Darklua");
			expect(shown).toMatch(
				/^Writes {3}default\.rogen\.json, \.gitignore, README\.md, AGENTS\.md, src\/$/m
			);
		});

		it("should plan nothing on Cancel", async () => {
			const prompts = new MockPromptService({
				"Which language?": "luau",
				"Single place or multi-place?": "one",
				[CREATE]: "cancel",
			});

			expect((await review(prompts)).unwrap()).toBeUndefined();
		});

		it("should ask on Customize only the questions the summary answered by default, then show it again", async () => {
			const prompts = new MockPromptService([
				"luau",
				"one",
				"customize",
				ACCEPT_DEFAULT,
				false,
				"yes",
			]);

			const plan = (await review(prompts)).unwrap();

			expect(prompts.asked).toEqual([
				"Which language?",
				"Single place or multi-place?",
				CREATE,
				"Add the Greeter sample?",
				"Add Rogen's rules for coding agents to AGENTS.md?",
				CREATE,
			]);
			expect(prompts.prompts.at(-1)?.description).not.toContain(
				"AGENTS.md"
			);
			expect(
				plan?.files.some(({ fileName }) => fileName === "AGENTS.md")
			).toBe(false);
		});

		it("should go back to the summary it showed when Customize is cancelled", async () => {
			const prompts = new MockPromptService([
				"luau",
				"one",
				"customize",
				false,
				CANCEL,
				"yes",
			]);

			const plan = (await review(prompts)).unwrap();

			expect(prompts.asked).toEqual([
				"Which language?",
				"Single place or multi-place?",
				CREATE,
				"Add the Greeter sample?",
				"Add Rogen's rules for coding agents to AGENTS.md?",
				CREATE,
			]);
			expect(prompts.prompts.at(-1)?.description).toEqual(
				prompts.prompts[2].description
			);
			expect(
				plan?.files.some(({ fileName }) =>
					fileName.includes("Greeter/")
				)
			).toBe(true);
		});

		it("should keep the answers it had when Customize is cancelled", async () => {
			const prompts = new MockPromptService([
				"luau",
				"one",
				"customize",
				false,
				CANCEL,
				"customize",
				ACCEPT_DEFAULT,
				ACCEPT_DEFAULT,
				"yes",
			]);

			const plan = (await review(prompts)).unwrap();

			expect(
				plan?.files.some(({ fileName }) =>
					fileName.includes("Greeter/")
				)
			).toBe(true);
		});

		it("should read the folder and look at the tools once, however often the plan is shown", async () => {
			const detect = jest.spyOn(CoreToolchainService.prototype, "detect");
			const prompts = new MockPromptService([
				"luau",
				"one",
				"customize",
				ACCEPT_DEFAULT,
				ACCEPT_DEFAULT,
				"customize",
				ACCEPT_DEFAULT,
				ACCEPT_DEFAULT,
				"yes",
			]);

			await review(prompts);

			expect(prompts.asked.filter((one) => one === CREATE)).toHaveLength(
				3
			);
			expect(detect).toHaveBeenCalledTimes(1);
			expect(
				processes.execs.filter(({ file }) => file === "/bin/rojo")
			).toHaveLength(1);
		});

		it("should leave the sample out when Customize is answered so", async () => {
			const prompts = new MockPromptService([
				"luau",
				"one",
				"customize",
				false,
				true,
				"yes",
			]);

			const plan = (await review(prompts)).unwrap();

			expect(prompts.asked.slice(3, 5)).toEqual([
				"Add the Greeter sample?",
				"Add Rogen's rules for coding agents to AGENTS.md?",
			]);
			expect(plan?.summary.map(({ area }) => area)).not.toContain(
				"Sample"
			);
			expect(
				plan?.files.some(({ fileName }) =>
					fileName.includes("Greeter/")
				)
			).toBe(false);
		});

		it("should show the language and layout it didn't ask", async () => {
			await write("src/Combat/Hit.server.luau");
			const prompts = new MockPromptService({ [CREATE]: "yes" });

			const plan = (await review(prompts)).unwrap();

			expect(plan?.summary).toContainEqual({
				area: "Project",
				text: "Luau, single place",
			});
		});

		it("should show a warning of the plan before it is accepted", async () => {
			await write("src/Combat/Hit.server.luau");
			await write("tools/Gen.luau");
			const prompts = new MockPromptService({ [CREATE]: "yes" });

			await serviceFor(prompts).plan();
			const shown = prompts.prompts.at(-1)?.description ?? "";

			expect(shown).toMatch(
				/^Warning {2}tools holds code outside the source/m
			);
		});

		it("should ask whether to set Rogen up in a project it lifts", async () => {
			await write(
				"default.project.json",
				JSON.stringify({ name: "g", tree: { $className: "DataModel" } })
			);
			const prompts = new MockPromptService([ACCEPT_DEFAULT], true);

			await serviceFor(prompts).plan({ choices: { language: "luau" } });

			expect(prompts.prompts.at(-1)?.message).toBe(
				"Set up Rogen in this project?"
			);
		});

		it.each([
			[0, true],
			[1, false],
		])(
			"should tell a lifted project to stop tracking default.project.json only when git tracks it (git ls-files exits %i)",
			async (code, told) => {
				await write(
					"default.project.json",
					JSON.stringify({
						name: "g",
						tree: { $className: "DataModel" },
					})
				);
				processes.installed.set("git", "/bin/git");
				processes.outputs.set("/bin/git", {
					code,
					stdout: "",
					stderr: "",
				});

				const plan = (await serviceFor().plan({ ask: false })).unwrap();

				expect(
					plan?.nextSteps.edits.some((edit) =>
						edit.includes("git rm --cached default.project.json")
					)
				).toBe(told);
			}
		);

		it.each([
			[0, false],
			[1, true],
		])(
			"should leave an installed packages folder out of the new .gitignore only when git tracks it (git ls-files exits %i)",
			async (code, ignored) => {
				await write("wally.toml", "");
				await write("Packages/_Index/x.luau");
				await write("src/Main.luau");
				processes.installed.set("git", "/bin/git");
				processes.outputs.set("/bin/git", {
					code,
					stdout: "",
					stderr: "",
				});

				const plan = (
					await serviceFor().plan({
						ask: false,
						choices: { language: "luau" },
					})
				).unwrap();
				const gitignore = plan?.files.find(
					({ fileName }) => fileName === ".gitignore"
				)?.content;

				expect(gitignore?.includes("/Packages\n")).toBe(ignored);
				expect(
					plan?.notes.includes(
						"Left /Packages out of .gitignore, since git tracks it."
					)
				).toBe(!ignored);
			}
		);

		it("should name every installed folder that the repository tracks as left out of the new .gitignore", async () => {
			await write("wally.toml", "");
			await write("Packages/_Index/x.luau");
			await write("ServerPackages/_Index/y.luau");
			await write("src/Main.luau");
			processes.installed.set("git", "/bin/git");
			processes.outputs.set("/bin/git", {
				code: 0,
				stdout: "",
				stderr: "",
			});

			const plan = (
				await serviceFor().plan({
					ask: false,
					choices: { language: "luau" },
				})
			).unwrap();

			expect(plan?.notes).toContain(
				"Left /Packages and /ServerPackages out of .gitignore, since git tracks them."
			);
		});

		it("should ask whether to add the agent files beside a config", async () => {
			await write("default.rogen.json", "{}");
			await fileSystem.createDirectory(path.join(directory, ".claude"));
			const prompts = new MockPromptService([ACCEPT_DEFAULT], true);

			await serviceFor(prompts).plan({ choices: { agentRules: true } });

			expect(prompts.prompts.at(-1)?.message).toBe(
				"Add these agent files?"
			);
		});

		it("should name the sample in one line that names no flag", async () => {
			const asked = (
				await review(new MockPromptService(["luau", "one", "yes"]))
			).unwrap();
			const unasked = (await serviceFor().plan({ ask: false })).unwrap();

			for (const planned of [asked, unasked]) {
				expect(planned?.notes).toContain(
					`Greeter sample in ${path.join("src", "Greeter")}, Rojo's Baseplate in default.rogen.json.`
				);
				expect(planned?.notes.join("\n")).not.toContain("--no-sample");
			}
		});

		it("should not plan the starter's places for a folder that holds code", async () => {
			await write("src/Combat/Hit.server.luau");
			const search = jest.spyOn(StarterPlaces.prototype, "plan");

			await review(new MockPromptService(["yes"]));

			expect(search).not.toHaveBeenCalled();
		});

		it("should not ask the layout of a folder that holds code, even under Customize", async () => {
			await write("lib/Combat/Hit.luau");
			const prompts = new MockPromptService([
				"customize",
				ACCEPT_DEFAULT,
				ACCEPT_DEFAULT,
				"yes",
			]);

			const plan = (await review(prompts)).unwrap();

			expect(prompts.asked).toEqual([
				CREATE,
				"Which language?",
				"Add Rogen's rules for coding agents to AGENTS.md?",
				CREATE,
			]);
			expect(plan?.configs).toEqual(["default.rogen.json"]);
		});

		it("should offer no Customize when every question the summary shows was asked", async () => {
			const prompts = new MockPromptService({
				"Single place or multi-place?": "one",
				[CREATE]: "yes",
			});

			await serviceFor(prompts).plan({
				choices: { language: "luau", agentRules: false, sample: false },
			});

			expect(prompts.prompts.at(-1)?.choices).toEqual(["yes", "cancel"]);
		});

		it("should list every file and command of the plan, as a dry run would write them", async () => {
			processes.installed.set("rokit", "/bin/rokit");
			processes.installed.delete("rojo");
			const prompts = new MockPromptService({
				"Which language?": "luau",
				[CREATE]: "yes",
			});
			const service = serviceFor(prompts);

			const plan = (await service.plan()).unwrap()!;
			const written: string[] = [];
			await service.write(
				plan,
				(item) => {
					if (item.kind === "file") written.push(item.file.fileName);
					if (item.kind === "command")
						written.push(item.command.command);
				},
				true
			);
			const shown = prompts.prompts
				.at(-1)
				?.description?.replace(/\n\s{9}/g, " ");

			expect(written).toContain("rokit.toml");
			expect(written.length).toBeGreaterThan(5);
			for (const item of written)
				expect(shown).toContain(item.replace(/\/.*/, "/"));
		});
	});

	describe("check", () => {
		it("should leave the code's own errors to the write after init, and return them", async () => {
			await write("src/Inventory/@server");
			await write("src/Inventory/@client");
			await write("src/Inventory/Bag.luau", "return 1");
			const service = serviceFor();
			const plan = (await service.plan()).unwrap();

			const checked = await service.check(plan!);

			expect(checked.unwrap().map(({ code }) => code)).toContain(
				"route.markerClash"
			);
		});

		it("should leave to the write after init an error that names two files of the code, beside the renames it plans", async () => {
			await write("src/Shop/Server/A.luau", "return 1");
			await write("src/Bag/Server/B.luau", "return 1");
			await write("src/Trading/server/C.luau", "return 1");
			await write("src/Inventory/Server/Bag.luau", "return 1");
			await write("src/Inventory/Server/Bag.lua", "return 1");
			const service = serviceFor();
			const plan = (await service.plan()).unwrap()!;

			const checked = await service.check(plan);

			expect(plan.moves).not.toEqual([]);
			expect(checked.unwrap()).toContainEqual(
				expect.objectContaining({
					code: "tree.instanceClash",
					related: [
						expect.objectContaining({
							resource: expect.any(String),
						}),
					],
				})
			);
		});

		it("should fail on an error about a folder of the files it writes", async () => {
			await write("src/Inventory/@Server", "");
			const service = serviceFor();
			const plan = (await service.plan()).unwrap();

			const checked = await service.check(plan!);

			expect(checked.isErr()).toBe(true);
		});

		it("should check the project with the files it plans in place", async () => {
			const service = serviceFor();
			const plan = (
				await service.plan({ choices: { sample: false } })
			).unwrap();

			const checked = await service.check(plan!);

			expect(checked.isOk()).toBe(true);
		});
	});

	describe("write", () => {
		const planned = async (): Promise<InitPlan> =>
			(
				await serviceFor().plan({ choices: { sample: false } })
			).unwrap() as InitPlan;

		it("should write the config and the agent file into the directory", async () => {
			await write("tsconfig.json", "{}");
			const plan = await planned();
			const names = plan.files.map(({ fileName }) => fileName);

			const result = await serviceFor().write(plan, () => undefined);

			expect(result.isOk()).toBe(true);
			expect(names).toContain("default.rogen.json");
			for (const name of names) {
				expect(
					await fileSystem.exists(path.join(directory, name))
				).toBe(true);
			}
		});

		it("should report each file as it is written", async () => {
			const onWritten = jest.fn<(written: InitWritten) => void>();

			await serviceFor().write(await planned(), onWritten);

			expect(onWritten).toHaveBeenCalledWith({
				kind: "file",
				file: expect.objectContaining({
					fileName: "default.rogen.json",
				}),
			});
		});

		it("should stop at the file it can't write and name it", async () => {
			const onWritten = jest.fn<(written: InitWritten) => void>();
			jest.spyOn(fileSystem, "writeFile").mockRejectedValue(
				new Error("disk full")
			);

			const result = await serviceFor().write(await planned(), onWritten);

			expect(
				(result as ResultError<Error>).error.message.replaceAll(
					"\\",
					"/"
				)
			).toBe("Failed to write src/.gitkeep: disk full");
			expect(onWritten).not.toHaveBeenCalled();
		});

		it("should name the file from the folder init ran in, not the folder it starts", async () => {
			jest.spyOn(fileSystem, "writeFile").mockRejectedValue(
				new Error("disk full")
			);
			const plan = (
				await serviceFor().plan({
					place: "newproj",
					choices: { sample: false },
				})
			).unwrap() as InitPlan;

			const result = await serviceFor().write(plan, () => undefined);

			expect((result as ResultError<Error>).error.message).toBe(
				`Failed to write ${path.join("newproj", "src", ".gitkeep")}: disk full`
			);
		});

		it("should create a directory that doesn't exist after the files, and report it", async () => {
			const onWritten = jest.fn<(written: InitWritten) => void>();
			const plan = {
				...(await planned()),
				directories: ["lib"],
			};

			const result = await serviceFor().write(plan, onWritten);

			expect(result.isOk()).toBe(true);
			expect(await fileSystem.exists(path.join(directory, "lib"))).toBe(
				true
			);
			const last = onWritten.mock.calls[onWritten.mock.calls.length - 1];
			expect(last[0]).toEqual({
				kind: "directory",
				directory: "lib",
			});
		});

		it("should leave a directory that exists alone and not report it", async () => {
			await write("src/Keep.luau", "");
			const onWritten = jest.fn<(written: InitWritten) => void>();
			const plan = { ...(await planned()), directories: ["src"] };

			await serviceFor().write(plan, onWritten);

			expect(
				onWritten.mock.calls.filter(
					([written]) => written.kind === "directory"
				)
			).toEqual([]);
			expect(
				await fileSystem.exists(path.join(directory, "src/Keep.luau"))
			).toBe(true);
		});

		it("should name the directory it can't create", async () => {
			jest.spyOn(fileSystem, "createDirectory").mockRejectedValue(
				new Error("read-only")
			);
			const plan = {
				...(await planned()),
				files: [],
				directories: ["lib"],
			};

			const result = await serviceFor().write(plan, () => undefined);

			expect((result as ResultError<Error>).error.message).toBe(
				"Failed to create lib: read-only"
			);
		});

		it("should stop at the file it can't rename and name both names", async () => {
			const onWritten = jest.fn<(written: InitWritten) => void>();
			jest.spyOn(fileSystem, "rename").mockRejectedValue(
				new Error("busy")
			);
			const plan = {
				...(await planned()),
				moves: [{ from: "old.rogen.json", to: "old.rogen.json.v1" }],
			};

			const result = await serviceFor().write(plan, onWritten);

			expect((result as ResultError<Error>).error.message).toBe(
				"Failed to rename old.rogen.json to old.rogen.json.v1: busy"
			);
			expect(onWritten).not.toHaveBeenCalled();
		});
	});

	describe("a lifted project file compared with Rojo's", () => {
		const sourcemap = (folder: string) =>
			JSON.stringify({
				name: "mine",
				className: "DataModel",
				filePaths: ["default.project.json"],
				children: [
					{
						name: "ReplicatedStorage",
						className: "ReplicatedStorage",
						children: [
							{
								name: folder,
								className: "Folder",
								children: [
									{
										name: "Util",
										className: "ModuleScript",
										filePaths: ["src/Util.luau"],
									},
								],
							},
						],
					},
				],
			});

		const sourcemaps = () =>
			processes.execs.filter(({ args }) => args[0] === "sourcemap");

		const answer = (stdout: string, code = 0, stderr = "") =>
			jest
				.spyOn(processes, "exec")
				.mockImplementation(async (file, args, options) => {
					processes.execs.push({ file, args, cwd: options.cwd });
					return ok(
						args[0] === "sourcemap"
							? { code, stdout, stderr }
							: ROJO_VERSION
					);
				});

		const planned = async () => (await serviceFor().plan()).unwrap();

		beforeEach(async () => {
			await write(
				"default.project.json",
				JSON.stringify({
					name: "mine",
					tree: {
						$className: "DataModel",
						ReplicatedStorage: { Game: { $path: "src" } },
					},
				})
			);
			await write("src/Util.luau", "return 1");
		});

		it("should plan the lift when every file lands where Rojo put it", async () => {
			answer(sourcemap("Game"));

			const plan = await planned();

			expect(plan?.action).toBe("lift");
			expect(plan?.notes.join("\n")).not.toContain(
				"Rojo isn't available"
			);
			expect(sourcemaps()).toMatchObject([
				{
					args: [
						"sourcemap",
						"--include-non-scripts",
						"default.project.json",
					],
					cwd: directory,
				},
			]);
		});

		it("should refuse the lift, and name what differs, when a file lands elsewhere", async () => {
			answer(sourcemap("Other"));

			const result = await serviceFor().plan();

			expect(
				result.isErr() &&
					result.error instanceof DiagnosticsError &&
					result.error.diagnostics
			).toMatchObject([
				{
					code: "init.liftDiffers",
					resource: path.join(directory, "default.project.json"),
					message:
						"the config init would write builds a different place than default.project.json (1 instance differs), so init writes nothing. Keep using default.project.json, which Rogen runs as Rojo does, or report this project.",
					details: [
						"ReplicatedStorage/Other/Util: Rojo puts src/Util.luau here; the lifted config puts it at ReplicatedStorage/Game/Util.",
					],
				},
			]);
		});

		it("should show the first differences and count the rest", async () => {
			const files = Array.from(
				{ length: 10 },
				(_, at) => `src/F${at}.luau`
			);
			for (const file of files) await write(file, "return 1");
			answer(
				JSON.stringify({
					name: "mine",
					className: "DataModel",
					children: files.map((file, at) => ({
						name: `Gone${at}`,
						className: "ModuleScript",
						filePaths: [file],
					})),
				})
			);

			const result = await serviceFor().plan();

			const [{ message, details }] =
				result.isErr() && result.error instanceof DiagnosticsError
					? result.error.diagnostics
					: [];
			expect(message).toContain("(11 instances differ)");
			expect(details).toHaveLength(9);
			expect(details?.at(-1)).toBe("and 3 more");
		});

		it("should say it didn't compare when Rojo isn't there", async () => {
			processes.installed.delete("rojo");

			const plan = await planned();

			expect(plan?.notes.at(-1)).toBe(
				"Rojo isn't available here, so init couldn't check that the lifted config builds what Rojo builds from default.project.json."
			);
		});

		it("should say it didn't compare when Rojo can't read the project file", async () => {
			answer("", 1);

			const plan = await planned();

			expect(plan?.action).toBe("lift");
			expect(plan?.notes.at(-1)).toBe(
				"Rojo couldn't read default.project.json, so init couldn't check that the lifted config builds what Rojo builds from it."
			);
		});

		it("should refuse a project file that Rojo can't parse", async () => {
			answer(
				"",
				1,
				"[ERROR rojo] Error parsing Rojo project in path default.project.json"
			);

			const result = await serviceFor().plan();

			expect(
				result.isErr() &&
					result.error instanceof DiagnosticsError &&
					result.error.diagnostics
			).toMatchObject([
				{
					code: "init.projectUnreadable",
					message:
						"Rojo can't parse this file, so it can't be lifted. Fix the file, or move it away to start a new project.",
				},
			]);
		});

		it("should not compare when Rojo prints no sourcemap", async () => {
			answer("not a sourcemap");

			expect((await planned())?.action).toBe("lift");
		});

		it("should compare the processed folder with the source it mirrors", async () => {
			await write(".darklua.json", "{}");
			await write("build/Util.luau", "return 1");
			await write(
				"default.project.json",
				JSON.stringify({
					name: "mine",
					tree: {
						$className: "DataModel",
						ReplicatedStorage: { Game: { $path: "build" } },
					},
				})
			);
			answer(
				JSON.stringify({
					name: "mine",
					className: "DataModel",
					children: [
						{
							name: "ReplicatedStorage",
							className: "ReplicatedStorage",
							children: [
								{
									name: "Game",
									className: "Folder",
									children: [
										{
											name: "Util",
											className: "ModuleScript",
											filePaths: ["build/Util.luau"],
										},
									],
								},
							],
						},
					],
				})
			);

			const plan = await planned();

			expect(plan?.processed).toEqual({
				folder: "build",
				sourcePath: "src",
			});
		});

		it("should not hold it against a lift that the plan warned narrows a mount", async () => {
			await write("src/props/B.luau", "return 2");
			await write(
				"default.project.json",
				JSON.stringify({
					name: "mine",
					tree: {
						$className: "DataModel",
						Workspace: {
							Map: { $path: "src" },
							Props: { $path: "src/props" },
						},
					},
				})
			);
			answer(
				JSON.stringify({
					name: "mine",
					className: "DataModel",
					children: [
						{
							name: "Workspace",
							className: "Workspace",
							children: [
								{
									name: "Map",
									className: "Folder",
									children: [
										{
											name: "Util",
											className: "ModuleScript",
											filePaths: ["src/Util.luau"],
										},
										{
											name: "props",
											className: "Folder",
											children: [
												{
													name: "B",
													className: "ModuleScript",
													filePaths: [
														"src/props/B.luau",
													],
												},
											],
										},
									],
								},
								{
									name: "Props",
									className: "Folder",
									children: [
										{
											name: "B",
											className: "ModuleScript",
											filePaths: ["src/props/B.luau"],
										},
									],
								},
							],
						},
					],
				})
			);

			const plan = await planned();

			expect(plan?.warnings).toMatchObject([
				{ code: "init.mountNarrowed" },
			]);
		});

		it("should not compare when the config can't be selected", async () => {
			answer(sourcemap("Other"));
			jest.spyOn(CoreConfigService.prototype, "select").mockResolvedValue(
				err(new UsageError("no such config"))
			);

			expect((await planned())?.action).toBe("lift");
		});

		it("should not compare when the routes stop at an error", async () => {
			answer(sourcemap("Other"));
			jest.spyOn(
				CoreWriteService.prototype,
				"landings"
			).mockResolvedValue(err(new DiagnosticsError([])));

			expect((await planned())?.action).toBe("lift");
		});

		it("should not compare a project it doesn't lift", async () => {
			await fileSystem.delete(
				path.join(directory, "default.project.json")
			);
			answer("");

			await planned();

			expect(sourcemaps()).toEqual([]);
		});

		it("should read Rojo's sourcemap once for a plan that is made again", async () => {
			answer(sourcemap("Game"));

			await serviceFor(
				askingEach(new MockPromptService({ "Which language?": "luau" }))
			).plan();

			expect(sourcemaps()).toHaveLength(1);
		});
	});

	describe("place project files compared with Rojo's", () => {
		const sourcemapOf = (file: string, folder: string) =>
			JSON.stringify({
				name: "mine",
				className: "DataModel",
				filePaths: [file],
				children: [
					{
						name: "ReplicatedStorage",
						className: "ReplicatedStorage",
						children: [
							{
								name: folder,
								className: "Folder",
								children: [
									{
										name: "Util",
										className: "ModuleScript",
										filePaths: ["src/Util.luau"],
									},
								],
							},
						],
					},
				],
			});

		const answer = (folders: Readonly<Record<string, string>>) =>
			jest
				.spyOn(processes, "exec")
				.mockImplementation(async (file, args, options) => {
					processes.execs.push({ file, args, cwd: options.cwd });
					const project = args.at(-1)!;
					return ok(
						args[0] === "sourcemap"
							? {
									code: 0,
									stdout: sourcemapOf(
										project,
										folders[project]
									),
									stderr: "",
								}
							: ROJO_VERSION
					);
				});

		beforeEach(async () => {
			for (const place of ["arena", "lobby"])
				await write(
					`${place}.project.json`,
					JSON.stringify({
						name: place,
						tree: {
							$className: "DataModel",
							ReplicatedStorage: { Game: { $path: "src" } },
						},
					})
				);
			await write("src/Util.luau", "return 1");
		});

		it("should compare each with the config lifted from it", async () => {
			answer({
				"arena.project.json": "Game",
				"lobby.project.json": "Game",
			});

			const plan = (await serviceFor().plan()).unwrap();

			expect(plan?.liftedFrom).toEqual([
				"arena.project.json",
				"lobby.project.json",
			]);
			expect(
				processes.execs
					.filter(({ args }) => args[0] === "sourcemap")
					.map(({ args }) => args.at(-1))
			).toEqual(["arena.project.json", "lobby.project.json"]);
		});

		it("should excuse a node only in the place whose plan warned it narrows it", async () => {
			await write(
				"lobby.project.json",
				JSON.stringify({
					name: "lobby",
					tree: {
						$className: "DataModel",
						ReplicatedStorage: { Game: { $path: "src" } },
						ServerScriptService: {
							Server: { $path: "src/server" },
						},
					},
				})
			);
			await write(
				"arena.project.json",
				JSON.stringify({
					name: "arena",
					tree: {
						$className: "DataModel",
						ReplicatedStorage: { Game: { $path: "src" } },
						ServerStorage: { Tools: { $path: "src/my-tools" } },
					},
				})
			);
			await write("src/my-tools/T.luau", "return 2");
			const tool = {
				name: "T",
				className: "ModuleScript",
				filePaths: ["src/my-tools/T.luau"],
			};
			const withTool = (file: string) => {
				const sourcemap = JSON.parse(sourcemapOf(file, "Game"));
				sourcemap.children[0].children[0].children.push({
					name: "my-tools",
					className: "Folder",
					children: [tool],
				});
				return sourcemap;
			};
			const ghost = withTool("arena.project.json");
			ghost.children.push({
				name: "ServerStorage",
				className: "ServerStorage",
				children: [
					{ name: "Tools", className: "Folder", children: [tool] },
				],
			});
			jest.spyOn(processes, "exec").mockImplementation(
				async (file, args, options) => {
					processes.execs.push({ file, args, cwd: options.cwd });
					const project = args.at(-1)!;
					return ok(
						args[0] === "sourcemap"
							? {
									code: 0,
									stdout:
										project === "arena.project.json"
											? JSON.stringify(ghost)
											: JSON.stringify(withTool(project)),
									stderr: "",
								}
							: ROJO_VERSION
					);
				}
			);

			const result = await serviceFor().plan();

			expect(
				result.isErr() &&
					result.error instanceof DiagnosticsError &&
					result.error.diagnostics.map(({ resource }) =>
						path.relative(directory, resource!)
					)
			).toEqual(["arena.project.json"]);
		});

		it("should refuse the lift, and name the project file that differs", async () => {
			answer({
				"arena.project.json": "Game",
				"lobby.project.json": "Other",
			});

			const result = await serviceFor().plan();

			expect(
				result.isErr() &&
					result.error instanceof DiagnosticsError &&
					result.error.diagnostics
			).toMatchObject([
				{
					code: "init.liftDiffers",
					resource: path.join(directory, "lobby.project.json"),
				},
			]);
		});

		it("should say for each that it didn't compare when Rojo isn't there", async () => {
			processes.installed.delete("rojo");

			const plan = (await serviceFor().plan()).unwrap();

			expect(plan?.notes.slice(-2)).toEqual([
				"Rojo isn't available here, so init couldn't check that the lifted config builds what Rojo builds from arena.project.json.",
				"Rojo isn't available here, so init couldn't check that the lifted config builds what Rojo builds from lobby.project.json.",
			]);
		});
	});

	describe("a registered migration", () => {
		const migrated = (
			changes: Partial<MigratedProject> = {}
		): MigratedProject => ({
			label: "an old config",
			from: ["old.rogen.json"],
			configs: [
				{
					fileName: "old.rogen.json",
					config: {
						sourcePaths: ["src"],
						routes: { Server: "ServerScriptService/server" },
					},
				},
			],
			moves: [
				{ from: "old.rogen.json", to: "old.rogen.json.v1" },
				{ from: "src/A_Server.luau", to: "src/A@Server.luau" },
			],
			notes: ["Took the tree from the old config."],
			warnings: [
				warningDiagnostic(
					"old.tags",
					{ resource: path.join(directory, "old.rogen.json") },
					"tags are gone."
				),
			],
			edits: ["Run 'rogen check' and fix what it reports."],
			...changes,
		});

		const migrating = (
			project: MigratedProject | undefined = migrated(),
			promptService?: PromptService
		) => {
			const service = serviceFor(promptService);
			const asked: string[] = [];
			const registration = service.registerMigration({
				find: async (folder) => {
					asked.push(folder);
					return ok(project);
				},
			});
			return { service, asked, registration };
		};

		beforeEach(async () => {
			await write("old.rogen.json", '{ "source": "src" }');
			await write("src/A_Server.luau", "return {}");
		});

		it("should plan its configs, moves, notes and warnings in place of a new project", async () => {
			const { service } = migrating();

			const plan = (await service.plan({ ask: false })).unwrap()!;

			expect(plan.moves).toEqual([
				{ from: "src/A_Server.luau", to: "src/A@Server.luau" },
				{ from: "old.rogen.json", to: "old.rogen.json.v1" },
			]);
			expect(plan.configs).toEqual(["old.rogen.json"]);
			expect(
				JSON.parse(
					plan.files.find(
						({ fileName }) => fileName === "old.rogen.json"
					)?.content ?? "{}"
				)
			).toEqual(migrated().configs[0].config);
			expect(plan.files.map(({ fileName }) => fileName)).not.toContain(
				".gitignore"
			);
			expect(plan.notes).toContain("Took the tree from the old config.");
			expect(plan.warnings.map(({ code }) => code)).toEqual(["old.tags"]);
			expect(plan.nextSteps.edits[0]).toBe(
				"Run 'rogen check' and fix what it reports."
			);
			expect(plan.nextSteps.run).toEqual(["rogen serve old"]);
		});

		it("should sum up a config that names no source paths and no routes", async () => {
			const { service } = migrating(
				migrated({
					configs: [{ fileName: "old.rogen.json", config: {} }],
				})
			);

			const plan = (await service.plan({ ask: false })).unwrap()!;

			expect(plan.summary.filter(({ area }) => area === "Code")).toEqual([
				{
					area: "Code",
					routes: {
						config: "old.rogen.json",
						sourcePaths: [],
						routes: {},
					},
				},
			]);
		});

		it("should serve nothing when the migration writes no config", async () => {
			const { service } = migrating(migrated({ configs: [] }));

			const plan = (await service.plan({ ask: false })).unwrap()!;

			expect(plan.nextSteps.run).toEqual([]);
		});

		it("should ask to ignore the project files in a .gitignore that doesn't", async () => {
			await write(".gitignore", "node_modules\n");
			const { service } = migrating();

			const plan = (await service.plan({ ask: false })).unwrap()!;

			expect(plan.nextSteps.edits).toContainEqual(
				expect.stringContaining("Add *.project.json to .gitignore")
			);
		});

		it("should serve a config by its file when a folder of its name holds a project", async () => {
			await write("old/default.project.json", "{}");
			const { service } = migrating();

			const plan = (await service.plan({ ask: false })).unwrap()!;

			expect(plan.nextSteps.run).toEqual(["rogen serve old.rogen.json"]);
		});

		it("should sum up the code of each config it writes", async () => {
			const { service } = migrating(
				migrated({
					configs: [
						{
							fileName: "old.rogen.json",
							config: {
								sourcePaths: ["src"],
								routes: {
									Server: "ServerScriptService/server",
								},
							},
						},
						{
							fileName: "lobby.rogen.json",
							config: {
								sourcePaths: ["src", "lobby"],
								routes: {
									Client: "StarterPlayer/StarterPlayerScripts",
									"*": "ReplicatedStorage",
								},
							},
						},
					],
				})
			);

			const plan = (await service.plan({ ask: false })).unwrap()!;

			expect(plan.summary.filter(({ area }) => area === "Code")).toEqual([
				{
					area: "Code",
					routes: {
						config: "old.rogen.json",
						sourcePaths: ["src"],
						routes: { Server: "ServerScriptService/server" },
					},
				},
				{
					area: "Code",
					routes: {
						config: "lobby.rogen.json",
						sourcePaths: ["src", "lobby"],
						routes: {
							Client: "StarterPlayer/StarterPlayerScripts",
							"*": "ReplicatedStorage",
						},
					},
				},
			]);
		});

		it("should come before the folder's stale configs that it covers", async () => {
			checks.registerFolderCheck(async (folder) => [
				errorDiagnostic(
					"stale.config",
					{ resource: path.join(folder, "old.rogen.json") },
					"is old."
				),
			]);

			expect(
				(await migrating().service.plan({ ask: false })).isOk()
			).toBe(true);
		});

		it("should still stop for a stale config it doesn't cover", async () => {
			checks.registerFolderCheck(async (folder) => [
				errorDiagnostic(
					"stale.config",
					{ resource: path.join(folder, "other.rogen.json") },
					"is old."
				),
			]);

			const planned = await migrating().service.plan({ ask: false });

			expect(
				planned.isErr() &&
					planned.error instanceof DiagnosticsError &&
					planned.error.diagnostics.map(({ code }) => code)
			).toEqual(["stale.config"]);
		});

		it("should refuse a flag that shapes a new config", async () => {
			const planned = await migrating().service.plan({
				ask: false,
				choices: { language: "luau" },
			});

			expect(planned.isErr() && planned.error).toBeInstanceOf(UsageError);
		});

		it("should show every rename before it asks", async () => {
			const prompts = new MockPromptService([ACCEPT_DEFAULT], true);

			(await migrating(undefined, prompts).service.plan()).unwrap();

			expect(
				prompts.prompts.at(-1)?.description?.replace(/\s+/g, " ")
			).toContain("src/A_Server.luau → A@Server.luau");
		});

		it("should ask whether to migrate the project", async () => {
			const prompts = new MockPromptService([ACCEPT_DEFAULT], true);

			(await migrating(undefined, prompts).service.plan()).unwrap();

			expect(prompts.prompts.at(-1)?.message).toBe(
				"Migrate this project?"
			);
		});

		it("should move the files before it writes, and move nothing in a dry run", async () => {
			const { service } = migrating();
			const plan = (await service.plan({ ask: false })).unwrap()!;
			const written: InitWritten[] = [];

			(await service.write(plan, () => {}, true)).unwrap();
			expect(
				await fileSystem.exists(
					path.join(directory, "src/A@Server.luau")
				)
			).toBe(false);
			(await service.write(plan, (item) => written.push(item))).unwrap();

			expect(written.slice(0, 2)).toEqual(
				plan.moves.map((move) => ({ kind: "move", move }))
			);
			expect(
				await fileSystem.readFile(
					path.join(directory, "old.rogen.json.v1")
				)
			).toBe('{ "source": "src" }');
			expect(
				JSON.parse(
					await fileSystem.readFile(
						path.join(directory, "old.rogen.json")
					)
				)
			).toMatchObject({ sourcePaths: ["src"] });
			expect(
				await fileSystem.exists(
					path.join(directory, "src/A@Server.luau")
				)
			).toBe(true);
		});

		const shopRenamed = migrated({
			configs: [
				{
					fileName: "old.rogen.json",
					config: {
						name: "old",
						sourcePaths: ["src"],
						routes: { Server: "ServerScriptService/server" },
						tree: { $className: "DataModel" },
					},
				},
			],
			moves: [
				{ from: "old.rogen.json", to: "old.rogen.json.v1" },
				{
					from: "src/Shop/server/Shop_Server.luau",
					to: "src/Shop/server/Shop@Server.luau",
				},
			],
		});

		it("should respell a folder after it moves the files inside, and set the old config aside last", async () => {
			for (const file of [
				"src/Shop/server/Shop_Server.luau",
				"src/Shop/server/sub/server/Deep.luau",
				"src/Bag/Server/B.luau",
			])
				await write(file, "return {}");
			const { service } = migrating(shopRenamed);

			const plan = (await service.plan({ ask: false })).unwrap()!;

			expect(plan.moves.map(({ from, to }) => [from, to])).toEqual([
				[
					"src/Shop/server/Shop_Server.luau",
					"src/Shop/server/Shop@Server.luau",
				],
				["src/Shop/server/sub/server", "src/Shop/server/sub/Server"],
				["src/Shop/server", "src/Shop/Server"],
				["old.rogen.json", "old.rogen.json.v1"],
			]);
			expect((await service.check(plan)).isOk()).toBe(true);
			(await service.write(plan, () => {})).unwrap();
			for (const file of [
				"src/Shop/Server/Shop@Server.luau",
				"src/Shop/Server/sub/Server/Deep.luau",
			])
				expect(
					await fileSystem.exists(path.join(directory, file))
				).toBe(true);
		});

		it("should put a respelled folder and the files it moved inside back when it stops", async () => {
			for (const file of [
				"src/Shop/server/Shop_Server.luau",
				"src/Bag/Server/B.luau",
			])
				await write(file, "return {}");
			const { service } = migrating(shopRenamed);
			const plan = (await service.plan({ ask: false })).unwrap()!;
			expect(plan.moves).toHaveLength(3);
			const rename = fileSystem.rename.bind(fileSystem);
			jest.spyOn(fileSystem, "rename").mockImplementation((from, to) =>
				to.endsWith(".v1")
					? Promise.reject(new Error("busy"))
					: rename(from, to)
			);

			const written = await service.write(plan, () => {});

			expect(written.isErr() && written.error.message).toBe(
				"Failed to rename old.rogen.json to old.rogen.json.v1: busy"
			);
			expect(
				await fileSystem.exists(
					path.join(directory, "src/Shop/server/Shop_Server.luau")
				)
			).toBe(true);
			expect(
				await fileSystem.exists(path.join(directory, "src/Shop/Server"))
			).toBe(false);
		});

		it("should fail with what the migration finds wrong with the old config", async () => {
			const service = serviceFor();
			service.registerMigration({
				find: async (folder) =>
					err([
						errorDiagnostic(
							"old.broken",
							{ resource: path.join(folder, "old.rogen.json") },
							"can't be read."
						),
					]),
			});

			const planned = await service.plan({ ask: false });

			expect(
				planned.isErr() &&
					planned.error instanceof DiagnosticsError &&
					planned.error.diagnostics.map(({ code }) => code)
			).toEqual(["old.broken"]);
		});

		it("should fail rather than write over an agent file it can't read", async () => {
			await write("AGENTS.md", "# Rules\n");
			failReading("AGENTS.md");

			const planned = await migrating().service.plan({ ask: false });

			expect(planned.isErr() && planned.error.message).toBe(
				"Failed to read AGENTS.md: busy"
			);
		});

		it("should fail when a config it migrates to would write over a file it doesn't move", async () => {
			await write("game.rogen.json", "{}");
			const { service } = migrating(
				migrated({
					configs: [
						{
							fileName: "game.rogen.json",
							config: { sourcePaths: ["src"] },
						},
					],
				})
			);

			const planned = await service.plan({ ask: false });

			expect(
				planned.isErr() &&
					planned.error instanceof DiagnosticsError &&
					planned.error.diagnostics.map(({ code }) => code)
			).toEqual(["init.configExists"]);
		});

		it("should plan a new project once it is removed", async () => {
			await fileSystem.delete(path.join(directory, "old.rogen.json"));
			const { service, asked, registration } = migrating();
			registration[Symbol.dispose]();

			const plan = (await service.plan({ ask: false })).unwrap()!;

			expect(asked).toEqual([]);
			expect(plan.moves).toEqual([]);
		});
	});

	describe("when something fails", () => {
		it("should throw an error that is not about how it was called", async () => {
			jest.spyOn(
				CoreConfigService.prototype,
				"staleConfigsIn"
			).mockRejectedValue(new Error("disk on fire"));

			await expect(serviceFor().plan()).rejects.toThrow("disk on fire");
		});

		it("should plan nothing when the summary's question is dismissed", async () => {
			const prompts = new MockPromptService({
				"Which language?": "luau",
				"Single place or multi-place?": "one",
				"Create this project?": CANCEL,
			});

			expect((await serviceFor(prompts).plan()).unwrap()).toBeUndefined();
		});

		it("should fail beside a config rather than write over an agent file it can't read", async () => {
			await write("default.rogen.json", "{}");
			await write("AGENTS.md", "# Rules\n");
			failReading("AGENTS.md");

			const planned = await serviceFor().plan({
				choices: { agentRules: true },
			});

			expect(planned.isErr() && planned.error.message).toBe(
				"Failed to read AGENTS.md: busy"
			);
		});

		it("should fail the check when the configs it plans can't be selected", async () => {
			const service = serviceFor();
			const plan = (
				await service.plan({ choices: { sample: false } })
			).unwrap()!;
			jest.spyOn(CoreConfigService.prototype, "select").mockResolvedValue(
				err(new UsageError("no such config"))
			);

			const checked = await service.check(plan);

			expect(checked.isErr() && checked.error.message).toBe(
				"no such config"
			);
		});

		it("should fail the check with a write failure that names no diagnostics", async () => {
			const service = serviceFor();
			const plan = (
				await service.plan({ choices: { sample: false } })
			).unwrap()!;
			const failure = new Error("write broke");
			jest.spyOn(CoreWriteService.prototype, "check").mockResolvedValue({
				failure: () => failure,
			} as unknown as Awaited<ReturnType<CoreWriteService["check"]>>);

			const checked = await service.check(plan);

			expect(checked.isErr() && checked.error).toBe(failure);
		});
	});
});
