import path from "path";
import { LogService } from "../../../platform/log/log-service.js";
import { instantiationOf } from "../../../platform/instantiation/__tests__/instantiation-of.js";
import { MockLogService } from "../../../platform/log/__tests__/mock-log-service.js";
import {
	errorDiagnostic,
	warningDiagnostic,
} from "../../../platform/diagnostics/diagnostic.js";
import { mockConfig } from "../../../domain/config/__tests__/mock-config-service.js";
import {
	FailedConfig,
	SyncWarnings,
	WriteRun,
	WrittenConfig,
} from "../../../domain/write/write.js";
import {
	InitPlan,
	InitWritten,
	PlannedCommand,
} from "../../../domain/init/init-service.js";
import { InitJsonLog, InitLog } from "../init-log.js";

const cwd = path.resolve("/repo");

const planOf = (overrides: Partial<InitPlan> = {}): InitPlan => ({
	directory: cwd,
	action: "create",
	summary: [],
	moves: [],
	files: [],
	directories: [],
	commands: [],
	configs: [],
	notes: [],
	warnings: [],
	nextSteps: { setup: [], run: [], edits: [] },
	asked: false,
	decided: [],
	gitInit: false,
	...overrides,
});

const commandOf = (command: string): PlannedCommand => ({
	command,
	file: command.split(" ")[0],
	args: [],
	timeout: 1000,
});

const textLog = (dryRun = false) => {
	const logService = new MockLogService();
	const log = instantiationOf([LogService, logService]).createInstance(
		InitLog,
		cwd,
		dryRun
	);
	return { logService, log };
};

const jsonLog = (dryRun = false) => {
	const logService = new MockLogService();
	const log = instantiationOf([LogService, logService]).createInstance(
		InitJsonLog,
		cwd,
		cwd,
		dryRun
	);
	return { logService, log };
};

const writtenLines = (items: readonly InitWritten[], dryRun = false) => {
	const { logService, log } = textLog(dryRun);
	log.begin(planOf());
	for (const item of items) log.written(item);
	return logService.lines;
};

const writtenJson = (items: readonly InitWritten[], dryRun = false) => {
	const { logService, log } = jsonLog(dryRun);
	log.begin(planOf());
	for (const item of items) log.written(item);
	log.planned(planOf());
	return logService.json();
};

const wroteConfig = () =>
	new WrittenConfig(
		mockConfig(),
		"wrote",
		{ warnings: [], sync: SyncWarnings.known([]) },
		{ roots: [], routes: [], unrouted: 0, replaced: 0, displaced: 0 },
		[]
	);

describe("InitLog", () => {
	it("should name every default it took, and point to the help for the flags", () => {
		const { logService, log } = textLog();

		log.begin(
			planOf({
				decided: [
					{ question: "kind", value: "place", flag: "--kind" },
					{ question: "kind", value: "model", flag: "--kind" },
					{ question: "places", value: true, flag: "--places" },
					{ question: "places", value: false, flag: "--no-places" },
					{ question: "sample", value: true, flag: "--sample" },
					{ question: "sample", value: false, flag: "--no-sample" },
					{ question: "skipGit", value: true, flag: "--skip-git" },
					{ question: "skipGit", value: false, flag: "--git" },
					{
						question: "agentRules",
						value: true,
						flag: "--agent-rules",
					},
					{
						question: "agentRules",
						value: false,
						flag: "--no-agent-rules",
					},
					{
						question: "agentHook",
						value: true,
						flag: "--agent-hook",
					},
					{
						question: "agentHook",
						value: false,
						flag: "--no-agent-hook",
					},
				],
			})
		);

		expect(logService.texts("info")).toEqual([
			"Defaults: a model, multi-place, a single place, the Greeter sample, no sample, no git, git, agent rules, no agent rules, the agent hook, no agent hook. See 'rogen init --help' to change them.",
		]);
	});

	it.each([
		[false, 1],
		[true, 0],
	])(
		"should write the plan's warnings unless its review showed them, reviewed %s",
		(reviewed, shown) => {
			const { logService, log } = textLog();

			log.begin(
				planOf({
					...(reviewed && { reviewed }),
					warnings: [
						warningDiagnostic(
							"W",
							{ resource: "/repo/x" },
							"Careful."
						),
					],
				})
			);

			expect(logService.texts("diagnosticWarning")).toHaveLength(shown);
		}
	);

	it("should report git, folders, renames and additions as done", () => {
		expect(
			writtenLines([
				{ kind: "git" },
				{ kind: "directory", directory: "src" },
				{
					kind: "move",
					move: {
						from: "a.json",
						to: "b.json",
						reason: "since Rojo reads b",
					},
				},
				{
					kind: "file",
					file: {
						fileName: ".gitignore",
						content: "",
						addition: "x",
					},
				},
			])
		).toEqual([
			"success: Initialized a git repository.",
			"success: Created src/.",
			"success: Renamed a.json to b.json, since Rojo reads b.",
			"success: Added x to .gitignore.",
		]);
	});

	it("should report git, renames and additions as planned in a dry run", () => {
		expect(
			writtenLines(
				[
					{ kind: "git" },
					{ kind: "move", move: { from: "a.json", to: "b.json" } },
					{
						kind: "file",
						file: {
							fileName: ".gitignore",
							content: "",
							addition: "x",
						},
					},
				],
				true
			)
		).toEqual([
			"info: Writes   nothing",
			"success: Would initialize a git repository.",
			"success: Would rename a.json to b.json.",
			"success: Would add x to .gitignore.",
		]);
	});

	it("should not list a file it wrote, but list one it would write", () => {
		const file = {
			kind: "file" as const,
			file: { fileName: "a.json", content: "" },
		};

		expect(writtenLines([file])).toEqual([]);
		expect(writtenLines([file], true)).toEqual([
			"info: Writes   nothing",
			"success: Would create a.json.",
		]);

		const { logService, log } = textLog(true);
		log.begin(planOf({ directory: path.join(cwd, "lobby") }));
		log.written(file);
		expect(logService.lines).toEqual([
			"info: Writes   nothing",
			"success: Would create lobby/a.json.",
		]);
	});

	it("should name the commands left to run after one fails", () => {
		expect(
			writtenLines([
				{
					kind: "command",
					command: commandOf("npm i"),
					failed: "exit 1",
				},
				{
					kind: "command",
					command: commandOf("npm i"),
					failed: "exit 1",
					skipped: [commandOf("npm run build")],
				},
			])
		).toEqual([
			"warn: npm i failed (exit 1). Run it yourself: npm i.",
			"warn: npm i failed (exit 1). Run these yourself: npm i, then npm run build.",
		]);
	});

	it("should count renames in a dry run's outro", () => {
		const { logService, log } = textLog(true);

		log.planned(planOf({ moves: [{ from: "a", to: "b" }] }));

		expect(logService.texts("outro")).toEqual([
			"Would write 0 files and make 1 rename. Nothing was written.",
		]);
	});

	it("should count the project files in a dry run's outro", () => {
		const { logService, log } = textLog(true);

		log.planned(
			planOf({
				files: [{ fileName: "default.rogen.json", content: "" }],
				configs: ["default.rogen.json"],
			})
		);

		expect(logService.texts("outro")).toEqual([
			"Would write 2 files. Nothing was written.",
		]);
	});

	it("should name the project files a dry run would write", () => {
		const { logService, log } = textLog(true);

		log.planned(planOf({ configs: ["default.rogen.json"] }));

		expect(logService.texts("success")).toEqual([
			"Would write default.project.json from default.rogen.json.",
		]);
	});

	it("should say the lifted project is untouched when the project file fails", () => {
		const { logService, log } = textLog();
		const run = new WriteRun([
			new FailedConfig(mockConfig(), [
				errorDiagnostic("E", { resource: "/repo/x" }, "Broken."),
			]),
		]);

		const result = log.done(
			planOf({ liftedFrom: ["default.project.json"] }),
			run,
			false
		);

		expect(result.isErr()).toBe(true);
		expect(logService.texts("outro")).toEqual([
			"Wrote 0 files, but writing the project file failed. default.project.json is as it was, so Rojo still reads it. Fix default.rogen.json and run 'rogen write'.",
		]);
	});
	it("should say the lifted places are untouched when a project file fails", () => {
		const { logService, log } = textLog();
		const run = new WriteRun([
			new FailedConfig(mockConfig(), [
				errorDiagnostic("E", { resource: "/repo/x" }, "Broken."),
			]),
		]);

		const result = log.done(
			planOf({
				liftedFrom: ["arena.project.json", "lobby.project.json"],
			}),
			run,
			false
		);

		expect(result.isErr()).toBe(true);
		expect(logService.texts("outro")).toEqual([
			"Wrote 0 files, but writing the project file failed. arena.project.json and lobby.project.json are as they were, so Rojo still reads them. Fix default.rogen.json and run 'rogen write'.",
		]);
	});

	it("should not send a project file that could not be written back to its config", () => {
		const { logService, log } = textLog();

		log.done(
			planOf(),
			new WriteRun([
				new FailedConfig(mockConfig(), [
					errorDiagnostic(
						"output.writeFailed",
						{ resource: "/repo/default.project.json" },
						"the project file could not be written: permission denied."
					),
				]),
			]),
			false
		);

		expect(logService.texts("outro")).toEqual([
			"Wrote 0 files, but writing the project file failed. Fix the errors above and run 'rogen write'.",
		]);
	});

	it("should name each config that failed to write", () => {
		const { logService, log } = textLog();
		const failed = (file: string) =>
			new FailedConfig(mockConfig({ file }), [
				errorDiagnostic("E", { resource: file }, "Broken."),
			]);

		log.done(
			planOf(),
			new WriteRun([
				failed("/repo/lobby.rogen.json"),
				failed("/repo/match.rogen.json"),
			]),
			false
		);

		expect(logService.texts("outro")).toEqual([
			"Wrote 0 files, but writing the project file failed. Fix lobby.rogen.json and match.rogen.json and run 'rogen write'.",
		]);
	});

	it("should list next steps without a run step or a Studio step when there is nothing to run", () => {
		const { logService, log } = textLog();

		log.done(
			planOf({
				nextSteps: { setup: ["npm i"], run: [], edits: ["Edit a."] },
			}),
			new WriteRun([]),
			false
		);

		expect(logService.lines).toEqual([
			"step: Next steps",
			"info: npm i",
			"info: Edit a.",
			"outro: Nothing to write.",
		]);
	});

	it("should name up to three files it wrote that no line above names", () => {
		const fileOf = (fileName: string) => ({ fileName, content: "" });
		const { logService, log } = textLog();
		log.begin(planOf({ directory: path.join(cwd, "game") }));

		log.done(
			planOf({
				files: [fileOf("default.rogen.json"), fileOf("AGENTS.md")],
			}),
			new WriteRun([wroteConfig()]),
			false
		);

		expect(logService.texts("outro")).toEqual([
			`Wrote ${path.join("game", "default.rogen.json")} and ${path.join("game", "AGENTS.md")}.`,
		]);
	});

	it("should count the files it wrote, its project file too, past three", () => {
		const { logService, log } = textLog();
		const files = ["a", "b", "c", "d"].map((fileName) => ({
			fileName,
			content: "",
		}));

		log.done(planOf({ files }), new WriteRun([wroteConfig()]), false);

		expect(logService.texts("outro")).toEqual(["Wrote 5 files."]);
	});

	it("should end with Done. when the lines above name everything it wrote", () => {
		const added = {
			fileName: "AGENTS.md",
			content: "",
			addition: "Rogen's rules",
		};
		const doneWith = (files: InitPlan["files"], run: WriteRun) => {
			const { logService, log } = textLog();
			log.done(planOf({ files }), run, false);
			return logService.texts("outro");
		};

		expect(doneWith([added], new WriteRun([]))).toEqual(["Done."]);
		expect(doneWith([], new WriteRun([wroteConfig()]))).toEqual(["Done."]);
	});

	it("should leave out the next steps when there are none", () => {
		const { logService, log } = textLog();

		log.done(planOf(), new WriteRun([]), false);

		expect(logService.lines).toEqual(["outro: Nothing to write."]);
	});

	it("should leave out the Studio step when nothing serves", () => {
		const { logService, log } = textLog();

		log.done(
			planOf({
				nextSteps: {
					setup: [],
					run: ["rogen build", "npm run watch"],
					edits: [],
				},
			}),
			new WriteRun([]),
			false
		);

		expect(logService.texts("info")).toEqual([
			"Run each in its own terminal:",
			"  rogen build",
			"  npm run watch",
		]);
	});
});

describe("InitJsonLog", () => {
	it("should record git, folders, commands and moves as done", () => {
		expect(
			writtenJson([
				{ kind: "git" },
				{ kind: "directory", directory: "src" },
				{ kind: "command", command: commandOf("npm i") },
				{ kind: "move", move: { from: "a", to: "b" } },
			])
		).toEqual({
			changed: true,
			moves: [
				{
					from: path.join(cwd, "a"),
					to: path.join(cwd, "b"),
					outcome: "moved",
				},
			],
			files: [],
			directories: [path.join(cwd, "src")],
			git: "initialised",
			commands: [{ command: "npm i", outcome: "ran" }],
			notes: [],
			nextSteps: { setup: [], run: [], edits: [] },
		});
	});

	it("should count a command that ran as a change", () => {
		expect(
			writtenJson([{ kind: "command", command: commandOf("npm i") }])
		).toMatchObject({ changed: true });
	});

	it("should record git and commands as planned in a dry run", () => {
		expect(
			writtenJson(
				[
					{ kind: "git" },
					{ kind: "command", command: commandOf("npm i") },
				],
				true
			)
		).toMatchObject({
			changed: false,
			dryRun: true,
			git: "wouldInitialise",
			commands: [{ command: "npm i", outcome: "wouldRun" }],
		});
	});

	it("should record a failed git and a failed command with the ones it skipped", () => {
		expect(
			writtenJson([
				{ kind: "git", failed: "no git" },
				{
					kind: "command",
					command: commandOf("npm i"),
					failed: "exit 1",
					skipped: [commandOf("npm run build")],
				},
			])
		).toMatchObject({
			changed: false,
			git: "failed",
			commands: [
				{ command: "npm i", outcome: "failed", error: "exit 1" },
				{ command: "npm run build", outcome: "skipped" },
			],
		});
	});

	it("should give the project file a lift replaces and the routes of each config", () => {
		const { logService, log } = jsonLog(true);
		const plan = planOf({
			directory: path.join(cwd, "game"),
			configs: ["game/default.rogen.json"],
			liftedFrom: ["default.project.json"],
			summary: [
				{
					area: "Code",
					routes: {
						sourcePaths: ["src"],
						routes: { server: "ServerScriptService" },
					},
				},
				{
					area: "Code",
					routes: {
						config: "lobby.rogen.json",
						sourcePaths: ["src/lobby"],
						routes: { "*": "ReplicatedStorage/Shared" },
					},
				},
			],
		});

		log.begin(plan);
		log.planned(plan);

		expect(logService.json()).toMatchObject({
			liftedFrom: [path.join(cwd, "game", "default.project.json")],
			routes: [
				{
					config: path.join("game", "default.rogen.json"),
					sourcePaths: [path.join(cwd, "game", "src")],
					routes: { server: "ServerScriptService" },
				},
				{
					config: path.join("game", "lobby.rogen.json"),
					sourcePaths: [path.join(cwd, "game", "src", "lobby")],
					routes: { "*": "ReplicatedStorage/Shared" },
				},
			],
		});
	});

	it("should list the plan's warnings", () => {
		const { logService, log } = jsonLog(true);

		log.planned(
			planOf({
				warnings: [
					warningDiagnostic("W", { resource: "/repo/x" }, "Careful."),
				],
			})
		);

		expect(logService.json()).toMatchObject({
			warnings: [{ code: "W", message: "Careful." }],
		});
	});

	it("should give the file of a warning in the folder it sets up as an absolute path", () => {
		const { logService, log } = jsonLog(true);

		log.planned(
			planOf({
				directory: path.join(cwd, "lobby"),
				warnings: [
					warningDiagnostic(
						"W",
						{ resource: "default.rogen.json" },
						"Careful."
					),
				],
			})
		);

		expect(logService.json()).toMatchObject({
			warnings: [{ file: path.join(cwd, "lobby", "default.rogen.json") }],
		});
	});

	it("should count a written project file as a change", () => {
		const { logService, log } = jsonLog();

		log.done(planOf(), new WriteRun([wroteConfig()]));

		expect(logService.json()).toMatchObject({
			changed: true,
			projects: [{ outcome: "wrote" }],
		});
	});
});
