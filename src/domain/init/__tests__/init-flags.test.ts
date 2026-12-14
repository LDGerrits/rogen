import path from "path";
import { UsageError } from "../../../base/errors.js";
import { MemoryFileSystemService } from "../../../platform/file-system/memory-file-system-service.js";
import { MockPromptService } from "../../../platform/prompt/__tests__/mock-prompt-service.js";
import { InitQuestions } from "../init-questions.js";
import { InitChoices } from "../init-service.js";
import { NewStarter } from "../new-starter.js";
import { SampleGame } from "../sample-game.js";
import { WorkspaceSpec, directory, directoryOf } from "./init-fixtures.js";
import { questionsOf } from "./init-of.js";
import { setupOf } from "./init-of.js";

const luau: WorkspaceSpec = {};
const withPackages: WorkspaceSpec = {
	packageManager: "wally",
	packageDirs: ["Packages"],
};
const rbxts: WorkspaceSpec = { language: "roblox-ts" };

async function run(
	workspace: WorkspaceSpec,
	choices: InitChoices,
	interactive = false,
	existing: readonly string[] = []
) {
	const prompts = new MockPromptService([], interactive);
	const questions = questionsOf(prompts, interactive, choices);
	const fileSystem = new MemoryFileSystemService();
	await fileSystem.createDirectory(directory);
	for (const file of existing)
		await fileSystem.writeFile(path.join(directory, file), "{}");
	const setup = setupOf(
		directoryOf({ workspace, existing }),
		questions,
		fileSystem
	);
	const asked = (await setup.ask()).map((projects) => projects?.[0]);
	return { questions, prompts, asked };
}

const starterOf = (asked: Awaited<ReturnType<typeof run>>["asked"]) => {
	const project = asked.unwrap();
	if (!(project instanceof NewStarter)) throw new Error("No new starter.");
	return project;
};

const decidedFlags = (questions: InitQuestions) =>
	questions.decided.map(({ flag }) => flag);

const refused = async (
	promise: Promise<{ asked: { isErr(): boolean; error?: unknown } }>
) => {
	const { asked } = await promise;
	expect(asked.isErr()).toBe(true);
	expect(asked.error).toBeInstanceOf(UsageError);
	return asked.error as UsageError;
};

describe("init choices given as flags", () => {
	describe("a run that can't ask", () => {
		it("should write down each choice it took, with the flag that changes it", async () => {
			const { questions } = await run(luau, {});

			expect(questions.decided).toEqual([
				{ question: "kind", value: "place", flag: "--kind" },
				{ question: "language", value: "luau", flag: "--language" },
				{ question: "places", value: false, flag: "--places" },
				{ question: "sample", value: true, flag: "--no-sample" },
				{ question: "skipGit", value: false, flag: "--skip-git" },
			]);
		});

		it("should write down nothing for a choice it was given", async () => {
			const { questions } = await run(luau, {
				kind: "place",
				skipGit: true,
				language: "luau",
				places: false,
				sample: false,
			});

			expect(questions.decided).toEqual([]);
		});
	});

	describe("a terminal", () => {
		it("should not ask what the flags answered, and write nothing down", async () => {
			const { questions, prompts, asked } = await run(
				withPackages,
				{
					language: "luau",
					places: false,
					sample: false,
				},
				true
			);

			expect(prompts.asked).toEqual([]);
			expect(questions.decided).toEqual([]);
			expect(asked.unwrap()?.code.mounts.map(({ path }) => path)).toEqual(
				["Packages"]
			);
		});
	});

	describe("the sample", () => {
		const fileNames = async (choices: InitChoices) =>
			(await run(luau, choices)).asked
				.unwrap()
				?.writes.files.map(({ fileName }) => fileName);

		it("should write the Greeter sample and Rojo's game in an empty folder", async () => {
			const { asked } = await run(luau, {});

			expect(starterOf(asked).game).toBeDefined();
			expect(asked.unwrap()?.tree).toEqual({
				kind: "new",
				game: new SampleGame(),
			});
			expect(await fileNames({})).toEqual([
				".gitignore",
				"src/Greeter/shared/Greeting.luau",
				"src/Greeter/server/Greeter.server.luau",
				"src/Greeter/client/Greeter.client.luau",
				"README.md",
			]);
		});

		it("should write none with --no-sample, and say nothing about it", async () => {
			const { asked, questions } = await run(luau, { sample: false });

			expect(starterOf(asked).game).toBeUndefined();
			expect(asked.unwrap()?.tree).toEqual({ kind: "new" });
			expect(await fileNames({ sample: false })).toEqual([".gitignore"]);
			expect(decidedFlags(questions)).not.toContain("--no-sample");
		});

		it("should write it with --sample, and say nothing about it", async () => {
			const { asked, questions } = await run(luau, { sample: true });

			expect(starterOf(asked).game).toBeDefined();
			expect(decidedFlags(questions)).not.toContain("--no-sample");
		});

		it("should write none in a folder with code, and take that for the default", async () => {
			const { asked, questions } = await run(
				{ ...luau, codeFolders: ["src"] },
				{}
			);

			expect(starterOf(asked).game).toBeUndefined();
			expect(decidedFlags(questions)).not.toContain("--no-sample");
		});

		it("should write it in a new roblox-ts project, whose starter tool sets the folder up", async () => {
			const { asked } = await run(luau, { language: "roblox-ts" });

			expect(starterOf(asked).game).toBeDefined();
			expect(starterOf(asked).scaffold?.tool.command.file).toBe("npm");
		});

		it("should write none where roblox-ts is set up already", async () => {
			const { asked } = await run(rbxts, {});

			expect(starterOf(asked).game).toBeUndefined();
			expect(starterOf(asked).scaffold).toBeUndefined();
		});
	});

	describe("--language", () => {
		it("should take a language the workspace offers", async () => {
			const { asked } = await run(luau, { language: "roblox-ts" });

			expect(asked.unwrap()?.code.language.id).toBe("roblox-ts");
		});

		it("should refuse another, naming the languages with the closest first", async () => {
			const error = await refused(run(luau, { language: "lua" }));

			expect(error.reason).toBe("'lua' is not a language.");
			expect(error.hint).toBe(
				"The values of --language are luau and roblox-ts."
			);
		});
	});

	describe("beside a hand-written project file", () => {
		const beside = (choices: InitChoices) =>
			run(luau, choices, false, ["default.project.json"]);

		it("should lift it, and write down no choice for it", async () => {
			const { asked, questions } = await beside({});

			expect(asked.unwrap()?.tree).toMatchObject({
				kind: "lift",
				from: "default.project.json",
			});
			expect(decidedFlags(questions)).not.toContain("--project-file");
		});

		it("should refuse --places, saying to move the file away first", async () => {
			expect((await refused(beside({ places: true }))).message).toBe(
				"--places starts a new tree, and default.project.json is here, which init lifts. Move default.project.json away first, or leave --places out."
			);
		});

		it.each(["model", "plugin"] as const)(
			"should refuse --kind %s when the file is a place's",
			async (kind) => {
				expect((await refused(beside({ kind }))).message).toBe(
					`--kind ${kind} starts a new ${kind}, and default.project.json is here, which init lifts as a place. Move default.project.json away first, or leave --kind out.`
				);
			}
		);
	});
});

describe("the yes or no questions", () => {
	const questions = (choices: InitChoices) =>
		questionsOf(new MockPromptService([], false), false, choices);

	it("should take the flag, either way, over the default", async () => {
		expect(
			await questions({ agentRules: false }).addAgentInstructions("A.md")
		).toBe(false);
		expect(await questions({ agentHook: true }).addAgentHook(["x"])).toBe(
			true
		);
	});

	it("should write down the default it took, with its flag", async () => {
		const asked = questions({});
		await asked.addAgentInstructions("A.md");
		await asked.addAgentHook(["x"]);

		expect(asked.decided).toEqual([
			{ question: "agentRules", value: true, flag: "--no-agent-rules" },
			{ question: "agentHook", value: false, flag: "--agent-hook" },
		]);
	});
});
