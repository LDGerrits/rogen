import path from "path";
import { InitPlan, PlannedCommand } from "../init-service.js";
import { InitSummary } from "../init-summary.js";

const planOf = (overrides: Partial<InitPlan> = {}): InitPlan => ({
	directory: path.resolve("/repo"),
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
	args: command.split(" ").slice(1),
	timeout: 1000,
});

const fileOf = (fileName: string, addition?: string) => ({
	fileName,
	content: "",
	...(addition !== undefined && { addition }),
});

describe("InitSummary", () => {
	it("should say that no file is written", () => {
		expect(InitSummary.lines(planOf())).toEqual(["Writes   nothing"]);
	});

	it("should run git init, the starter tool up to its own flags and the commands after", () => {
		const lines = InitSummary.lines(
			planOf({
				gitInit: true,
				scaffold: {
					command: commandOf("npm create roblox-ts -- game --yes"),
					replaces: [],
					refusesOver: [],
				},
				commands: [commandOf("npm run build")],
			})
		);

		expect(lines).toEqual([
			"Writes   nothing",
			"Runs     git init, npm create roblox-ts, npm run build",
		]);
	});

	it("should head the summary with the project and lay out its routes, other files last", () => {
		const lines = InitSummary.lines(
			planOf({
				summary: [
					{ area: "Project", text: "Luau, single place" },
					{ area: "Sample", text: "Greeter" },
					{
						area: "Code",
						routes: {
							sourcePaths: ["src"],
							routes: {
								"*": "ReplicatedStorage/Shared",
								server: "ServerScriptService",
							},
						},
					},
				],
			})
		);

		expect(lines).toEqual([
			"Luau, single place, with the Greeter sample",
			"",
			"src",
			"  server       → ServerScriptService",
			"  other files  → ReplicatedStorage/Shared",
			"",
			"Writes   nothing",
		]);
	});

	it("should name the config of each set of routes", () => {
		const lines = InitSummary.lines(
			planOf({
				summary: [
					{
						area: "Code",
						routes: {
							config: "a.rogen.json",
							sourcePaths: ["src"],
							routes: { Server: "ServerScriptService" },
						},
					},
					{
						area: "Code",
						routes: {
							config: "b.rogen.json",
							sourcePaths: [],
							routes: {},
						},
					},
				],
			})
		);

		expect(lines.slice(0, 3)).toEqual([
			"a.rogen.json: src",
			"  Server  → ServerScriptService",
			"b.rogen.json",
		]);
	});

	it("should list the configs first and each folder once, and name the files it edits apart", () => {
		const lines = InitSummary.lines(
			planOf({
				configs: ["game/default.rogen.json"],
				files: [
					fileOf(".gitignore"),
					fileOf("src/greeter/a.luau"),
					fileOf("src/greeter/b.luau"),
					fileOf("default.rogen.json"),
					fileOf("rokit.toml", "Rojo's pin"),
				],
			})
		);

		expect(lines).toEqual([
			"Writes   default.rogen.json, .gitignore, src/",
			"Edits    rokit.toml",
		]);
	});

	it("should shorten a rename within a folder to the new name", () => {
		const lines = InitSummary.lines(
			planOf({
				moves: [
					{ from: "src/A_Server.luau", to: "src/A@Server.luau" },
					{ from: "src/x/B.luau", to: "src/y/B.luau" },
				],
			})
		);

		expect(lines).toContain(
			"Renames  src/A_Server.luau → A@Server.luau, src/x/B.luau → src/y/B.luau"
		);
	});

	it("should name only the edits when it writes no file of its own", () => {
		expect(
			InitSummary.lines(planOf({ files: [fileOf("AGENTS.md", "rules")] }))
		).toEqual(["Edits    AGENTS.md"]);
	});

	it("should lay out routes that name no config and no source path", () => {
		const lines = InitSummary.lines(
			planOf({
				summary: [
					{
						area: "Code",
						routes: { sourcePaths: [], routes: { a: "X" } },
					},
				],
			})
		);

		expect(lines[0]).toBe("  a  → X");
	});
});
