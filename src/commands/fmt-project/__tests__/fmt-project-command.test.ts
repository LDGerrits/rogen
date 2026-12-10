import path from "path";
import { jest } from "@jest/globals";
import { ResultError } from "../../../base/result.js";
import { LogLevel } from "../../../platform/log/log-service.js";
import { MockLogService } from "../../../platform/log/__tests__/mock-log-service.js";
import {
	CommandHarness,
	commandHarness,
} from "../../__tests__/command-harness.js";
import "../fmt-project-command.js";

const CONFIG = JSON.stringify({
	name: "Game",
	sourcePaths: ["src"],
	routes: { "*": "ReplicatedStorage" },
});

const REFUSED = JSON.stringify({ name: "Game", bogus: 1 });

describe("fmt-project command", () => {
	let logService: MockLogService;
	let harness: CommandHarness<MockLogService>;

	const fmt = (...positionals: string[]) =>
		harness.run("fmt-project", { positionals });

	beforeEach(() => {
		logService = new MockLogService();
		harness = commandHarness({ log: logService });
	});

	it("should format the config here and print nothing, as Rojo does, bar under -v", async () => {
		await harness.fs.writeFile("/repo/default.rogen.json", CONFIG);
		logService.setLevel(LogLevel.Debug);

		const result = await fmt();

		expect(result.isOk()).toBe(true);
		expect(logService.lines).toEqual([
			"debug: Formatted default.rogen.json.",
		]);
		expect(
			Object.keys(
				JSON.parse(
					await harness.fs.readFile("/repo/default.rogen.json")
				)
			)
		).toEqual(["name", "sourcePaths", "routes"]);
	});

	it("should say nothing when the file is already formatted", async () => {
		await harness.fs.writeFile("/repo/default.rogen.json", CONFIG);
		await fmt();
		logService.clear();

		const result = await fmt();

		expect(result.isOk()).toBe(true);
		expect(logService.lines).toEqual([]);
	});

	it("should format the config of a place it is given, and not the one at the root", async () => {
		await harness.fs.createDirectory("/repo/places/lobby");
		await harness.fs.writeFile("/repo/default.rogen.json", CONFIG);
		await harness.fs.writeFile(
			"/repo/places/lobby/default.rogen.json",
			JSON.stringify({
				name: "Lobby",
				sourcePaths: ["src"],
				routes: { "*": "ReplicatedStorage" },
			})
		);

		logService.setLevel(LogLevel.Debug);

		await fmt("places/lobby");

		expect(logService.texts("debug")).toEqual([
			"Formatted places/lobby/default.rogen.json.",
		]);
	});

	it("should tell each file's outcome with --json", async () => {
		await harness.fs.writeFile("/repo/default.rogen.json", CONFIG);

		await harness.run("fmt-project", {
			positionals: [],
			options: { json: true },
		});
		await harness.run("fmt-project", {
			positionals: [],
			options: { json: true },
		});

		const [first, second] = logService
			.texts("result")
			.map((text) => JSON.parse(text));
		expect(first).toEqual({
			changed: true,
			files: [
				{
					file: "/repo/default.rogen.json",
					outcome: "wrote",
					diagnostics: [],
				},
			],
		});
		expect(second.changed).toBe(false);
		expect(second.files[0].outcome).toBe("unchanged");
		expect(logService.texts("result")).toHaveLength(2);
	});

	it("should tell a refused file in the document, and exit 1", async () => {
		await harness.fs.writeFile("/repo/default.rogen.json", REFUSED);

		const result = await harness.run("fmt-project", {
			positionals: [],
			options: { json: true },
		});

		expect(result.isErr()).toBe(true);
		const document = JSON.parse(logService.texts("result")[0]);
		expect(document.files[0]).toMatchObject({
			file: "/repo/default.rogen.json",
			outcome: "notWritten",
			diagnostics: [{ code: "config.unknownField", severity: "error" }],
		});
	});

	it("should refuse a config that check refuses and exit with the diagnostic", async () => {
		await harness.fs.writeFile("/repo/default.rogen.json", REFUSED);

		const result = await fmt();

		expect((result as ResultError<Error>).error.message).toContain(
			"config.unknownField"
		);
		expect(await harness.fs.readFile("/repo/default.rogen.json")).toBe(
			REFUSED
		);
	});

	it("should format a default.rogen.jsonc and keep its comments", async () => {
		await harness.fs.writeFile(
			"/repo/default.rogen.jsonc",
			'{ // the game\n"name": "Game" }'
		);

		const result = await fmt();

		expect(result.isOk()).toBe(true);
		expect(await harness.fs.readFile("/repo/default.rogen.jsonc")).toBe(
			'{ // the game\n  "name": "Game"\n}'
		);
	});

	it("should fail when there is no config to format", async () => {
		const result = await fmt();

		expect(result.isErr()).toBe(true);
	});

	it("should warn which config it took when a name is both a folder and a file", async () => {
		await harness.fs.writeFile("/repo/lobby/default.rogen.json", CONFIG);
		await harness.fs.writeFile("/repo/lobby.rogen.json", CONFIG);

		await fmt("lobby");

		expect(logService.texts("warn")).toEqual([
			'"lobby" is a folder with a default config and also lobby.rogen.json: using the folder. To use the file, name it: lobby.rogen.json.',
		]);
	});

	it("should tell a config it can't write, leave the file, and exit 1", async () => {
		await harness.fs.writeFile("/repo/default.rogen.json", CONFIG);
		jest.spyOn(harness.fs, "writeFile").mockRejectedValue(
			new Error("disk full")
		);

		const result = await harness.run("fmt-project", {
			positionals: [],
			options: { json: true },
		});

		expect(result.isErr()).toBe(true);
		const document = JSON.parse(logService.texts("result")[0]);
		expect(document.files[0]).toMatchObject({
			outcome: "notWritten",
			diagnostics: [{ code: "format.writeFailed", severity: "error" }],
		});
		expect(document.changed).toBe(false);
	});

	it("should say it could not look for a config when the folder can't be listed", async () => {
		jest.spyOn(harness.fs, "readDirectory").mockRejectedValue(
			new Error("permission denied")
		);

		const result = await fmt();

		expect((result as ResultError<Error>).error.message).toBe(
			`Could not look for a config file in ${path.resolve("/repo")}: permission denied`
		);
	});

	it("should tell a config it can't read, and exit 1", async () => {
		await harness.fs.writeFile("/repo/default.rogen.json", CONFIG);
		jest.spyOn(harness.fs, "readFile").mockRejectedValue(
			new Error("permission denied")
		);

		const result = await fmt();

		expect((result as ResultError<Error>).error.message).toContain(
			"config.unreadable"
		);
	});

	it("should leave out a config that is gone by the time it formats", async () => {
		await harness.fs.writeFile("/repo/default.rogen.json", CONFIG);
		const exists = harness.fs.exists.bind(harness.fs);
		jest.spyOn(harness.fs, "exists").mockImplementation(async (file) =>
			file.endsWith("default.rogen.json") ? false : exists(file)
		);

		const result = await fmt();

		expect(result.isOk()).toBe(true);
		expect(await harness.fs.readFile("/repo/default.rogen.json")).toBe(
			CONFIG
		);
	});
});
