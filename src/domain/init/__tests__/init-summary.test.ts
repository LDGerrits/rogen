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
			"b.rogen.json",
			"a.rogen.json: src",
			"  Server  → ServerScriptService",
		]);
	});

	it("should list the routes every config has alike once, above each config's own", () => {
		const place = (name: string, sourcePaths: string[]) => ({
			area: "Code" as const,
			routes: {
				config: `${name}.rogen.json`,
				sourcePaths,
				routes: {
					shared: "ReplicatedStorage/Shared",
					[name]: `ServerScriptService/${name}`,
					"*": "ReplicatedStorage/Shared",
				},
			},
		});
		const routesOf = (summary: InitPlan["summary"]) =>
			InitSummary.lines(planOf({ summary })).slice(0, -2);

		expect(
			routesOf([place("arena", ["src"]), place("lobby", ["src"])])
		).toEqual([
			"Every place: src",
			"  shared       → ReplicatedStorage/Shared",
			"  other files  → ReplicatedStorage/Shared",
			"arena.rogen.json",
			"  arena        → ServerScriptService/arena",
			"lobby.rogen.json",
			"  lobby        → ServerScriptService/lobby",
		]);
		expect(
			routesOf([place("arena", ["src/arena"]), place("lobby", ["src"])])
		).toEqual([
			"Every place",
			"  shared       → ReplicatedStorage/Shared",
			"  other files  → ReplicatedStorage/Shared",
			"arena.rogen.json: src/arena",
			"  arena        → ServerScriptService/arena",
			"lobby.rogen.json: src",
			"  lobby        → ServerScriptService/lobby",
		]);
	});

	describe("with places that have routes alike", () => {
		const place = (
			name: string,
			sourcePaths: string[],
			routes: Record<string, string> = {}
		) => ({
			area: "Code" as const,
			routes: {
				config: `${name}.rogen.json`,
				sourcePaths,
				routes: { shared: "ReplicatedStorage/Shared", ...routes },
			},
		});
		const routesOf = (summary: InitPlan["summary"]) =>
			InitSummary.lines(planOf({ summary })).slice(0, -2);

		it("should name no place that has no routes of its own", () => {
			expect(
				routesOf([
					place("arena", ["src"], { client: "StarterPlayerScripts" }),
					place("lobby", ["src"]),
				])
			).toEqual([
				"Every place: src",
				"  shared  → ReplicatedStorage/Shared",
				"arena.rogen.json",
				"  client  → StarterPlayerScripts",
			]);
		});

		it("should say where each place's code is before the routes they share", () => {
			expect(
				routesOf([
					place("arena", ["places/arena"]),
					place("lobby", ["places/lobby"]),
				])
			).toEqual([
				"arena.rogen.json: places/arena",
				"lobby.rogen.json: places/lobby",
				"Every place",
				"  shared  → ReplicatedStorage/Shared",
			]);
		});

		it("should list a key apart for each place that routes it somewhere else", () => {
			expect(
				routesOf([
					place("arena", ["src"], { client: "StarterPlayerScripts" }),
					place("lobby", ["src"], { client: "StarterGui" }),
				])
			).toEqual([
				"Every place: src",
				"  shared  → ReplicatedStorage/Shared",
				"arena.rogen.json",
				"  client  → StarterPlayerScripts",
				"lobby.rogen.json",
				"  client  → StarterGui",
			]);
		});
	});

	it("should list the routes of the project's own folders apart from those of feature folders", () => {
		const lines = InitSummary.lines(
			planOf({
				summary: [
					{
						area: "Code",
						routes: {
							sourcePaths: ["src"],
							routes: {
								ServerScriptService: "ServerScriptService",
								Server: "ServerScriptService",
								"*": "ReplicatedStorage/Shared",
							},
							kept: ["ServerScriptService"],
						},
					},
				],
			})
		).slice(0, -2);

		expect(lines).toEqual([
			"src",
			"  ServerScriptService  → ServerScriptService",
			"Feature folders",
			"  Server               → ServerScriptService",
			"  other files          → ReplicatedStorage/Shared",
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
