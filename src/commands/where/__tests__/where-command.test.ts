import { toNative, toPosix } from "../../../base/path.js";
import "../where-command.js";
import { whereDocumentShape } from "../where-document.js";
import { OutputShape } from "../../../platform/output/output-shape.js";
import { commandHarness } from "../../__tests__/command-harness.js";
import { Result } from "../../../base/result.js";
import { CommandLine } from "../../../platform/environment/args.js";
import { LogLevel } from "../../../platform/log/log-service.js";
import { MemoryFileSystemService } from "../../../platform/file-system/memory-file-system-service.js";
import { MockInputService } from "../../../platform/input/__tests__/mock-input-service.js";
import { UsageError } from "../../../base/errors.js";
import { MockLogService } from "../../../platform/log/__tests__/mock-log-service.js";
import { ReportedError } from "../../../base/errors.js";
import { DiagnosticsError } from "../../../platform/diagnostics/diagnostics-error.js";

const ROUTES = {
	Server: "ServerScriptService",
	Client: "StarterPlayer/StarterPlayerScripts",
	"*": "ReplicatedStorage/Shared",
};

const MOUNTS_SOURCE_PATH = {
	routes: ROUTES,
	tree: { $className: "DataModel", ReplicatedStorage: { $path: "src" } },
};

describe("where command", () => {
	let fs: MemoryFileSystemService;
	let logService: MockLogService;
	let run: (
		args: CommandLine["options"] & { _?: string[] }
	) => Promise<Result<void, Error>>;

	const write = async (...paths: string[]) => {
		for (const p of paths) await fs.writeFile(`/repo/${p}`, "");
	};

	const writeConfig = (file: string, config: Record<string, unknown>) =>
		fs.writeFile(`/repo/${file}`, JSON.stringify(config));

	const printed = () =>
		logService.texts("result").flatMap((text) => text.split("\n"));

	beforeEach(async () => {
		const harness = commandHarness();
		({ fs } = harness);
		logService = harness.log;
		run = ({ _ = [], ...options }) =>
			harness.run("where", { positionals: _, options });
	});

	it("should print the keys of a placed file in the order its declared shape lists them", async () => {
		await writeConfig("default.rogen.json", { routes: ROUTES });
		await write("src/Util.luau");

		await run({ _: ["src/Util.luau"], json: true });

		const placed = (shape: OutputShape): string[] | undefined => {
			if (shape.kind === "object")
				return "locations" in shape.fields
					? placed(shape.fields["locations"] as OutputShape)
					: Object.keys(shape.fields);
			if (shape.kind === "array") return placed(shape.of);
			if (shape.kind === "union")
				return shape.of
					.map(placed)
					.find((keys) => keys?.includes("route"));
			return undefined;
		};
		const [entry] = JSON.parse(printed().join("\n")).locations;
		expect(Object.keys(entry)).toEqual(
			placed(whereDocumentShape)!.filter((key) => key in entry)
		);
	});

	it("should print where each path lands and why, relative to the working directory", async () => {
		await writeConfig("default.rogen.json", {
			globIgnorePaths: ["**/*.spec.luau"],
			routes: ROUTES,
		});
		await write(
			"src/Net/Http@Client.luau",
			"src/Net/Http.spec.luau",
			"src/Util.luau"
		);

		const result = await run({
			_: [
				"src/Net/Http@Client.luau",
				"src/Net/Http.spec.luau",
				"src/Util.luau",
				"src/Combat/Server/Hit.luau",
			],
		});

		expect(result.isOk()).toBe(true);
		expect(printed()).toEqual([
			"src/Net/Http@Client.luau -> StarterPlayer/StarterPlayerScripts/Net/Http · route Client by suffix",
			"src/Net/Http.spec.luau -> ignored · matches **/*.spec.luau",
			"src/Util.luau -> ReplicatedStorage/Shared/Util · route * as fallback",
			"src/Combat/Server/Hit.luau -> ServerScriptService/Combat/Hit · route Server by folder · the file does not exist yet",
		]);
	});

	it("should fail when a config is named by two files", async () => {
		await writeConfig("game.rogen.json", { routes: ROUTES });
		await writeConfig("game.rogen.jsonc", { routes: ROUTES });

		const result = await run({ _: ["game"] });

		expect((result as { error: Error }).error.message).toContain(
			"game.rogen.json"
		);
		expect(printed()).toEqual([]);
	});

	it("should fail when an error stops the write of the config an instance is asked of", async () => {
		await writeConfig("default.rogen.json", MOUNTS_SOURCE_PATH);
		await write("src/Main.server.luau");

		const result = await run({ _: ["ServerScriptService.Main"] });

		expect(result.isErr()).toBe(true);
		expect(printed()).toEqual([]);
	});

	it("should print a file name's control characters as escapes", async () => {
		await writeConfig("default.rogen.json", { routes: ROUTES });
		await write("src/Combat/Server/a\u001b[2J.luau");

		await run({ _: ["src/Combat/Server/a\u001b[2J.luau"] });

		expect(printed().join("\n")).not.toContain("\u001b");
		expect(printed()[0]).toContain("a\\u001b[2J");
	});

	describe("a file in no source path", () => {
		beforeEach(async () => {
			await writeConfig("default.rogen.json", {
				routes: ROUTES,
			});
			await write("src/Util.luau", "lib/x.luau");
		});

		it("should say it is outside once, on stdout", async () => {
			const result = await run({ _: ["lib/x.luau"] });

			expect(result.isOk()).toBe(true);
			expect(printed()).toEqual([
				"lib/x.luau -> outside the source paths",
			]);
			expect(logService.texts("notice")).toEqual([]);
		});

		it("should list it under skipped in the JSON document", async () => {
			await run({ _: ["lib/x.luau", "src/Util.luau"], json: true });

			expect(JSON.parse(printed().join("\n")).skipped).toEqual([
				{
					path: "/repo/lib/x.luau",
					reason: "outsideSourcePaths",
					config: "default.rogen.json",
				},
			]);
		});

		it("should not list a path some write reads", async () => {
			await run({ _: ["src/Util.luau"], json: true });

			expect(JSON.parse(printed().join("\n"))).not.toHaveProperty(
				"skipped"
			);
		});
	});

	describe("a project file that is out of date", () => {
		beforeEach(async () => {
			await writeConfig("default.rogen.json", {
				routes: ROUTES,
			});
			await write("src/Util.luau");
			await fs.writeFile("/repo/default.project.json", "{}");
		});

		it("should not be said with a path", async () => {
			const result = await run({ _: ["src/Util.luau"] });

			expect(result.isOk()).toBe(true);
			expect(printed()).toEqual([
				"src/Util.luau -> ReplicatedStorage/Shared/Util · route * as fallback",
			]);
			expect(logService.texts("diagnosticWarning")).toEqual([]);
		});

		it("should not be said with no path", async () => {
			await run({ _: [] });

			expect(logService.texts("diagnosticWarning")).toEqual([]);
		});

		it("should not be in the JSON document", async () => {
			await run({ _: ["src/Util.luau"], json: true });

			expect(JSON.parse(printed().join("\n")).diagnostics).toEqual([]);
		});
	});

	it("should say a file that is no instance is not one", async () => {
		await writeConfig("default.rogen.json", { routes: ROUTES });
		await write("src/Notes.md", "src/Util.luau");

		await run({ _: ["src/Notes.md"] });

		expect(printed()).toEqual(["src/Notes.md -> not an instance"]);
	});

	describe("when an error elsewhere stops the build", () => {
		beforeEach(async () => {
			await writeConfig("default.rogen.json", {
				routes: { Shared: "ReplicatedStorage/Shared", ...ROUTES },
			});
			await write(
				"src/F/Shared/Good.luau",
				"src/F/Shared/Bad@Server.luau"
			);
		});

		it("should place the file and pass, as the error is about another file, still printing what stops the write", async () => {
			const result = await run({ _: ["src/F/Shared/Good.luau"] });

			expect(result.isOk()).toBe(true);
			expect(printed()).toEqual([
				"src/F/Shared/Good.luau -> ReplicatedStorage/Shared/F/Good · route Shared by folder",
			]);
			expect(logService.texts("diagnosticError")).toEqual([
				expect.stringContaining("(route.ignoredAt)"),
			]);
			expect(logService.texts("notice")).toEqual([
				"The error above stops the write, but none of it is about what you asked; 'rogen check' lists everything to fix.",
			]);
		});

		it("should print every error that stops it", async () => {
			await write("src/F/Shared/Worse@Client.luau");

			await run({ _: ["src/F/Shared/Good.luau"] });

			expect(logService.texts("diagnosticError")).toEqual([
				expect.stringContaining("Bad@Server.luau"),
				expect.stringContaining("Worse@Client.luau"),
			]);
		});

		it("should fail when the error is about a file asked about", async () => {
			const result = await run({ _: ["src/F"] });

			expect(result.isErr()).toBe(true);
		});

		it("should fail on an error about a folder inside the folder asked about", async () => {
			await write("src/G/.server/X.luau");

			const result = await run({ _: ["src/G"] });

			expect(result.isErr()).toBe(true);
			expect(logService.texts("notice")).toEqual([
				"The error above stops the write, but none of it is about what you asked; 'rogen check' lists everything to fix.",
			]);
		});

		it("should place a file with the error too, the error under it", async () => {
			await run({ _: ["src/F"] });

			expect(printed()).toEqual([
				"src/F/Shared/Bad@Server.luau -> ReplicatedStorage/Shared/F/Bad@Server · route Shared by folder",
				expect.stringMatching(/^ {2}error: .*\(route\.ignoredAt\)$/),
				"src/F/Shared/Good.luau -> ReplicatedStorage/Shared/F/Good · route Shared by folder",
			]);
		});

		it("should place the file in the JSON document, and list what stops the write elsewhere under stoppedBy, as check does", async () => {
			const result = await run({
				_: ["src/F/Shared/Good.luau"],
				json: true,
			});

			expect(result.isOk()).toBe(true);
			const document = JSON.parse(printed().join("\n"));
			expect(document.locations[0]).toMatchObject({ status: "placed" });
			expect(document.diagnostics).toEqual([]);
			expect(document.stoppedBy).toMatchObject([
				{
					file: "/repo/src/F/Shared/Bad@Server.luau",
					code: "route.ignoredAt",
				},
			]);
		});
	});

	describe("when a meta error stops the write", () => {
		beforeEach(async () => {
			await writeConfig("default.rogen.json", { routes: ROUTES });
			await write("src/A/M.luau", "src/B.luau");
			await fs.writeFile(
				"/repo/src/A/M.meta.json",
				'{"properties":{"RunContext":"Server"}}'
			);
		});

		it("should fail with the error under a line, with no path", async () => {
			const result = await run({});

			expect(result.isErr() && result.error).toBeInstanceOf(
				ReportedError
			);
			expect(printed()).toContainEqual(
				expect.stringMatching(/^ {2}error: /)
			);
		});

		it("should pass with the error on its own when no line shows it", async () => {
			const result = await run({ _: ["src/B.luau"] });

			expect(result.isOk()).toBe(true);
			expect(printed()).toEqual([
				"src/B.luau -> ReplicatedStorage/Shared/B · route * as fallback",
			]);
		});

		it("should list the error that stops the write elsewhere under stoppedBy in the JSON document", async () => {
			const result = await run({ _: ["src/B.luau"], json: true });

			const document = JSON.parse(printed().join("\n"));
			expect(result.isOk()).toBe(true);
			expect(document.diagnostics).toEqual([]);
			expect(document.stoppedBy).toHaveLength(1);
		});
	});

	it("should show the warning about a folder a named file lies in, but not under a directory's files", async () => {
		await writeConfig("default.rogen.json", { routes: ROUTES });
		await write("src/F/Net.Server/A.luau");

		await run({ _: ["src/F/Net.Server/A.luau"] });
		const named = printed();
		logService.clear();
		await run({ _: ["src/F"] });

		expect(named.join("\n")).toContain("route.dotRoute");
		expect(printed().join("\n")).not.toContain("route.dotRoute");
	});

	it("should read an argument as a path when the working directory holds a folder named after its service", async () => {
		await writeConfig("default.rogen.json", {
			sourcePaths: ["."],
			routes: { ...ROUTES, ReplicatedFirst: "ReplicatedFirst" },
		});
		await write("ReplicatedFirst/Boot.client.luau");

		await run({ _: ["ReplicatedFirst/Boot.client.luau"] });

		expect(printed()).toEqual([
			"ReplicatedFirst/Boot.client.luau -> ReplicatedFirst/Boot · route ReplicatedFirst by folder",
		]);
	});

	it("should print every file in the tree when given no path", async () => {
		await writeConfig("default.rogen.json", { routes: ROUTES });
		await write("src/B.luau", "src/A/Server/C.luau");

		await run({});

		expect(printed()).toEqual([
			"src/A/Server/C.luau -> ServerScriptService/A/C · route Server by folder",
			"src/B.luau -> ReplicatedStorage/Shared/B · route * as fallback",
		]);
	});

	describe("when no source path places a file", () => {
		beforeEach(async () => {
			await writeConfig("default.rogen.json", { routes: ROUTES });
			await write("src/Server/Main.lang");
		});

		it("should print why instead of saying there are no files", async () => {
			const result = await run({});

			expect(result.isOk()).toBe(true);
			expect(printed()).toEqual([
				'src - warning: this source path places nothing: Rojo reads none of its files (Server/Main.lang). Add a "syncRules" entry for their extension, and a "compiledPath" if a compiler compiles them. (scan.noSyncedFiles)',
			]);
		});

		it("should list why in --json", async () => {
			await run({ json: true });

			expect(
				JSON.parse(printed().join("\n")).diagnostics.map(
					({ code }: { code: string }) => code
				)
			).toEqual(["scan.noSyncedFiles"]);
		});
	});

	it("should say there are no files when a source path is only missing", async () => {
		await writeConfig("default.rogen.json", {
			routes: ROUTES,
			sourcePaths: ["src", "lib"],
		});
		await fs.createDirectory("/repo/src");

		await run({});

		expect(printed()).toEqual(["No files in the source paths (src, lib)."]);
	});

	it("should say there are no files rather than print nothing", async () => {
		await writeConfig("default.rogen.json", { routes: ROUTES });
		await fs.createDirectory("/repo/src");

		const result = await run({});

		expect(result.isOk()).toBe(true);
		expect(printed()).toEqual(["No files in the source paths (src)."]);
	});

	it("should say why it lists nothing when the config has no routes", async () => {
		await writeConfig("default.rogen.json", {});
		await fs.writeFile("/repo/src/A.luau", "");

		const result = await run({});

		expect(result.isOk()).toBe(true);
		expect(printed()).toEqual([
			"default.rogen.json has no routes, so it places no file. Name a file to see how Rojo reads it.",
		]);
	});

	describe("a config without routes", () => {
		beforeEach(async () => {
			await writeConfig("default.rogen.json", {
				routes: ROUTES,
			});
			await writeConfig("lib.rogen.json", {
				name: "Lib",
				tree: {
					$className: "DataModel",
					ReplicatedStorage: { Lib: { $path: "src" } },
				},
			});
			await write("src/Util.luau");
		});

		it("should answer a path named with it through its mount, not through the default", async () => {
			const result = await run({ _: ["lib", "src/Util.luau"] });

			expect(result.isOk()).toBe(true);
			expect(printed()).toEqual([
				"src/Util.luau -> ReplicatedStorage/Lib/Util · inside the mount at ReplicatedStorage/Lib, which Rojo reads",
			]);
			expect(logService.texts("notice")).toEqual([]);
		});

		it("should say why it lists nothing for the config, though another config is named", async () => {
			const result = await run({ _: ["lib", "default"] });

			expect(result.isOk()).toBe(true);
			expect(logService.texts("notice")).toEqual([
				"lib.rogen.json has no routes; its tree mounts src. Name a file to see how Rojo reads it.",
			]);
		});

		it("should carry the reason in the JSON document", async () => {
			await run({ _: ["lib"], json: true });

			expect(JSON.parse(printed().join("\n"))).toMatchObject({
				locations: [],
				notes: [
					"lib.rogen.json has no routes; its tree mounts src. Name a file to see how Rojo reads it.",
				],
			});
		});
	});

	describe("when the source path is not there", () => {
		beforeEach(() => writeConfig("default.rogen.json", { routes: ROUTES }));

		it("should fail with the error on its own, with no path", async () => {
			const result = await run({});

			expect(result.isErr() && result.error).toBeInstanceOf(
				DiagnosticsError
			);
			expect(printed()).toEqual([]);
		});

		it("should fail with the error under a file named in it", async () => {
			const result = await run({ _: ["src/A.luau"] });

			expect(result.isErr() && result.error).toBeInstanceOf(
				ReportedError
			);
			expect(printed()[0]).toEqual("src/A.luau -> does not exist");
			expect(printed()[1]).toMatch(/^ {2}error: /);
		});
	});

	it("should fail with the config's errors", async () => {
		await writeConfig("default.rogen.json", {
			extends: "base",
			routes: ROUTES,
		});

		const result = await run({ _: ["src/A.luau"] });

		expect(result.isErr()).toBe(true);
		expect(printed()).toEqual([]);
	});

	it.each([
		[
			"a file that doesn't exist yet",
			"src\\Combat\\Hit.luau",
			"src/Combat/Hit.luau",
		],
		["a folder", "src\\", "src/"],
		[
			"a path through ..",
			"src\\Combat\\..\\A.luau",
			"src/Combat/../A.luau",
		],
	])(
		"should read a backslash as a separator, so %s answers as with slashes",
		async (_, backslashed, slashed) => {
			await writeConfig("default.rogen.json", {
				routes: ROUTES,
			});
			await write("src/A.luau");

			await run({ _: [slashed] });
			const expected = printed();
			logService.clear();
			await run({ _: [backslashed] });

			expect(printed()).toEqual(expected);
		}
	);

	describe("in a multi-place game", () => {
		beforeEach(async () => {
			for (const place of ["lobby", "arena"])
				await writeConfig(`places/${place}/default.rogen.json`, {
					name: place,
					sourcePaths: ["../shared/src", "src"],
					routes: ROUTES,
				});
			await write(
				"places/shared/src/Common/Util.luau",
				"places/lobby/src/Server/Only.luau",
				"places/arena/src/Server/Main.luau"
			);
		});

		it("should answer a file of a place from the root, by the config of that place", async () => {
			const result = await run({
				_: ["places/lobby/src/Server/Only.luau"],
			});

			expect(result.isOk()).toBe(true);
			expect(printed()).toEqual([
				"places/lobby/src/Server/Only.luau -> ServerScriptService/Only · route Server by folder",
			]);
		});

		it("should answer files of two places, each by its own config, in the order given", async () => {
			const result = await run({
				_: [
					"places/arena/src/Server/Main.luau",
					"places/lobby/src/Server/Only.luau",
				],
			});

			expect(result.isOk()).toBe(true);
			expect(printed()).toEqual([
				"places/arena/default.rogen.json: places/arena/src/Server/Main.luau -> ServerScriptService/Main · route Server by folder",
				"places/lobby/default.rogen.json: places/lobby/src/Server/Only.luau -> ServerScriptService/Only · route Server by folder",
			]);
		});

		it("should answer shared code through the places beside it that read it", async () => {
			const result = await run({
				_: ["places/shared/src/Common/Util.luau"],
			});

			expect(result.isOk()).toBe(true);
			expect(printed()).toEqual([
				"places/shared/src/Common/Util.luau -> ReplicatedStorage/Shared/Common/Util · route * as fallback",
			]);
			expect(logService.texts("notice")).toEqual([]);
		});

		it("should answer shared code through the place named with it alone", async () => {
			await writeConfig("places/arena/default.rogen.json", {
				name: "Arena",
				sourcePaths: ["../shared/src", "src"],
				routes: { ...ROUTES, "*": "ReplicatedStorage/Arena" },
			});

			const result = await run({
				_: [
					"places/arena/default.rogen.json",
					"places/shared/src/Common/Util.luau",
				],
			});

			expect(result.isOk()).toBe(true);
			expect(printed()).toEqual([
				"places/shared/src/Common/Util.luau -> ReplicatedStorage/Arena/Common/Util · route * as fallback",
			]);
			expect(logService.texts("note")).toEqual([
				'  require(game:GetService("ReplicatedStorage").Arena.Common.Util)',
			]);
		});

		it("should list a file that no config reads under skipped in the JSON document", async () => {
			await write("places/shared/Common/Util.luau");

			await run({
				_: ["places/shared/Common/Util.luau"],
				json: true,
			});

			expect(JSON.parse(printed().join("\n"))).toMatchObject({
				skipped: [
					{
						path: "/repo/places/shared/Common/Util.luau",
						reason: "noConfig",
					},
				],
			});
		});

		it("should answer the files it can and skip the one it can't", async () => {
			await write("places/shared/Common/Util.luau");

			const result = await run({
				_: [
					"places/shared/Common/Util.luau",
					"places/lobby/src/Server/Only.luau",
				],
			});

			expect(result.isOk()).toBe(true);
			expect(printed()).toEqual([
				"places/lobby/src/Server/Only.luau -> ServerScriptService/Only · route Server by folder",
			]);
			expect(logService.texts("notice")).toHaveLength(1);
		});

		it("should list every file of a config named by its file", async () => {
			const result = await run({
				_: ["places/lobby/default.rogen.json"],
			});

			expect(result.isOk()).toBe(true);
			expect(printed()).toEqual([
				"places/lobby/src/Server/Only.luau -> ServerScriptService/Only · route Server by folder",
				"places/shared/src/Common/Util.luau -> ReplicatedStorage/Shared/Common/Util · route * as fallback",
			]);
		});

		it("should fail at the root with no path, where no config is", async () => {
			const result = await run({});

			expect(result.isErr()).toBe(true);
			expect((result as { error: Error }).error.message).toContain(
				"No default.rogen.json or default.project.json in this folder"
			);
		});

		it("should not read the places beside when the place's own config answers, so their errors stay out", async () => {
			await fs.createDirectory("/repo/.git");
			await fs.writeFile(
				"/repo/places/lobby/default.rogen.json",
				"{ nope"
			);
			const harness = commandHarness({ fs, cwd: "/repo/places/arena" });

			const result = await harness.run("where", {
				positionals: ["ServerScriptService.Main"],
				options: {},
			});

			expect(result.isOk()).toBe(true);
			expect(harness.log.texts("result")).toEqual([
				"src/Server/Main.luau -> ServerScriptService/Main · route Server by folder",
			]);
		});

		it("should not answer by the places beside when the place's own config is broken", async () => {
			await fs.createDirectory("/repo/.git");
			await fs.writeFile(
				"/repo/places/lobby/default.rogen.json",
				"{ nope"
			);
			const harness = commandHarness({ fs, cwd: "/repo/places/lobby" });

			const result = await harness.run("where", {
				positionals: ["ServerScriptService.Main"],
				options: {},
			});

			expect(result.isErr()).toBe(true);
			expect(harness.log.texts("result").join("\n")).not.toContain(
				"arena"
			);
		});

		it("should answer a path and an instance only a place beside has together, passing over places beside it can't read", async () => {
			await fs.createDirectory("/repo/.git");
			await fs.writeFile(
				"/repo/places/broken/default.rogen.json",
				"{ nope"
			);
			await writeConfig("places/twice/default.rogen.json", {});
			await writeConfig("places/twice/default.rogen.jsonc", {});
			const harness = commandHarness({ fs, cwd: "/repo/places/arena" });

			const result = await harness.run("where", {
				positionals: [
					"src/Server/Main.luau",
					"ServerScriptService.Only",
				],
				options: {},
			});

			expect(result.isOk()).toBe(true);
			expect(harness.log.texts("result")).toEqual([
				"default.rogen.json: src/Server/Main.luau -> ServerScriptService/Main · route Server by folder",
				"../lobby/default.rogen.json: ../lobby/src/Server/Only.luau -> ServerScriptService/Only · route Server by folder",
			]);
		});

		it("should answer an instance from a place's folder by that place first, else by the places beside it", async () => {
			await fs.createDirectory("/repo/.git");
			const harness = commandHarness({ fs, cwd: "/repo/places/arena" });

			await harness.run("where", {
				positionals: [
					"ServerScriptService.Main",
					"ServerScriptService.Only",
				],
				options: {},
			});

			expect(harness.log.texts("result")).toEqual([
				"default.rogen.json: src/Server/Main.luau -> ServerScriptService/Main · route Server by folder",
				"../lobby/default.rogen.json: ../lobby/src/Server/Only.luau -> ServerScriptService/Only · route Server by folder",
			]);
		});

		it("should read the place's config for a bare instance from the place's folder", async () => {
			const harness = commandHarness({ fs, cwd: "/repo/places/lobby" });

			const result = await harness.run("where", {
				positionals: ["ServerScriptService.Only"],
				options: {},
			});

			expect(result.isOk()).toBe(true);
			expect(harness.log.texts("result")).toEqual([
				"src/Server/Only.luau -> ServerScriptService/Only · route Server by folder",
			]);
		});
	});

	describe("with root-level places", () => {
		beforeEach(async () => {
			for (const place of ["game", "lobby"])
				await writeConfig(`${place}.rogen.json`, {
					name: place,
					sourcePaths: ["src/common", `src/${place}`],
					routes: ROUTES,
				});
			await write(
				"src/common/Util.luau",
				"src/game/Server/Main.luau",
				"src/lobby/Server/Main.luau"
			);
		});

		it("should answer a file of a place by the config that holds it", async () => {
			const result = await run({ _: ["src/game/Server/Main.luau"] });

			expect(result.isOk()).toBe(true);
			expect(printed()).toEqual([
				"src/game/Server/Main.luau -> ServerScriptService/Main · route Server by folder",
			]);
		});

		it("should list every file of a config named by its bare name", async () => {
			const byName = await run({ _: ["game"] });
			const named = printed();
			logService.clear();
			const byFile = await run({ _: ["game.rogen.json"] });

			expect(byName.isOk()).toBe(true);
			expect(byFile.isOk()).toBe(true);
			expect(named).toEqual(printed());
			expect(named).toEqual(
				expect.arrayContaining([
					expect.stringContaining(toNative("src/common/Util.luau")),
					expect.stringContaining(
						toNative("src/game/Server/Main.luau")
					),
				])
			);
			expect(named.join("\n")).not.toContain("src/lobby");
		});

		it("should answer an instance by the config named beside it", async () => {
			const result = await run({
				_: ["game", "ServerScriptService.Main"],
			});

			expect(result.isOk()).toBe(true);
			expect(printed()).toEqual([
				"src/game/Server/Main.luau -> ServerScriptService/Main · route Server by folder",
			]);
		});

		it("should answer an instance through every place here, and leave out the places without it", async () => {
			await write("src/game/Server/Only.luau");

			const result = await run({ _: ["ServerScriptService.Only"] });

			expect(result.isOk()).toBe(true);
			expect(printed()).toEqual([
				"src/game/Server/Only.luau -> ServerScriptService/Only · route Server by folder",
			]);
		});

		it("should not call a place without routes empty when another place has the instance", async () => {
			await writeConfig("world.rogen.json", {
				name: "world",
				tree: { $className: "DataModel" },
			});
			await write("src/game/Server/Only.luau");

			await run({ _: ["ServerScriptService.Only"] });

			expect(logService.texts("notice")).toEqual([]);
		});

		it("should keep the answer of each place named for an instance, though only one has it", async () => {
			await write("src/game/Server/Only.luau");

			await run({ _: ["game", "lobby", "ServerScriptService.Only"] });

			expect(printed()).toEqual([
				"game.rogen.json: src/game/Server/Only.luau -> ServerScriptService/Only · route Server by folder",
				"lobby.rogen.json: ServerScriptService.Only -> no file places it · a new file goes in src/lobby/Server/",
			]);
		});

		it("should answer an instance no place has through each place, by where a new file goes", async () => {
			const result = await run({ _: ["ServerScriptService.None"] });

			expect(result.isOk()).toBe(true);
			expect(printed()).toEqual([
				"game.rogen.json: ServerScriptService.None -> no file places it · a new file goes in src/game/Server/",
				"lobby.rogen.json: ServerScriptService.None -> no file places it · a new file goes in src/lobby/Server/",
			]);
		});

		it("should refuse a name that is no config and no file, and name the configs", async () => {
			const result = await run({ _: ["lobbby", "src/common/Util.luau"] });

			const { error } = result as { error: Error };
			expect(error).toBeInstanceOf(UsageError);
			expect(error.message).toBe(
				'"lobbby" is not a config here, and no file or folder has that name. Name one of game, lobby, or a path.'
			);
		});

		it("should still place a file that no config is named for", async () => {
			const result = await run({ _: ["src/game/Server/New.luau"] });

			expect(result.isOk()).toBe(true);
			expect(printed()).toEqual([
				"src/game/Server/New.luau -> ServerScriptService/New · route Server by folder · the file does not exist yet",
			]);
		});

		it("should print a shared file once when every config places it alike", async () => {
			const result = await run({ _: ["src/common/Util.luau"] });

			expect(result.isOk()).toBe(true);
			expect(printed()).toEqual([
				"src/common/Util.luau -> ReplicatedStorage/Shared/Util · route * as fallback",
			]);
		});

		it("should head a shared file's line with each config that places it apart", async () => {
			await writeConfig("lobby.rogen.json", {
				name: "lobby",
				sourcePaths: ["src/common", "src/lobby"],
				routes: { "*": "ReplicatedFirst" },
			});

			await run({ _: ["src/common/Util.luau"] });

			expect(printed()).toEqual([
				"game.rogen.json: src/common/Util.luau -> ReplicatedStorage/Shared/Util · route * as fallback",
				"lobby.rogen.json: src/common/Util.luau -> ReplicatedFirst/Util · route * as fallback",
			]);
		});

		it("should give one entry per config for a shared file in the JSON document", async () => {
			await run({ _: ["src/common/Util.luau"], json: true });

			const { locations } = JSON.parse(printed().join("\n")) as {
				locations: { config: string; source: string }[];
			};
			expect(
				locations.map(({ config, source }) => [config, source])
			).toEqual([
				["game.rogen.json", "/repo/src/common/Util.luau"],
				["lobby.rogen.json", "/repo/src/common/Util.luau"],
			]);
		});

		it("should skip a file that no config holds with a note, and succeed", async () => {
			const result = await run({ _: ["tools/Run.luau"] });

			expect(result.isOk()).toBe(true);
			expect(printed()).toEqual([]);
			expect(logService.texts("notice")).toHaveLength(1);
		});

		it("should answer for every config of the folder with no path", async () => {
			const result = await run({});

			expect(result.isOk()).toBe(true);
			const lines = printed();
			expect(
				lines.filter((l) => toPosix(l).includes("src/game"))
			).toHaveLength(1);
			expect(
				lines.filter((l) => toPosix(l).includes("src/lobby"))
			).toHaveLength(1);
			expect(
				lines.filter((l) => toPosix(l).includes("src/common"))
			).toHaveLength(1);
		});
	});

	describe("the require of a named file", () => {
		const notes = () => logService.texts("note");

		beforeEach(async () => {
			await writeConfig("default.rogen.json", {
				routes: ROUTES,
			});
		});

		it("should print a module's require as a note under its line", async () => {
			await write("src/Util.luau");

			await run({ _: ["src/Util.luau"] });

			expect(
				logService.entries.map(({ kind, text }) => [kind, text])
			).toEqual([
				[
					"result",
					expect.stringContaining(toNative("src/Util.luau ->")),
				],
				[
					"note",
					'  require(game:GetService("ReplicatedStorage").Shared.Util)',
				],
			]);
		});

		it("should print the require of a module inside a mounted folder, and none for a script", async () => {
			await writeConfig("default.rogen.json", {
				routes: ROUTES,
				tree: {
					$className: "DataModel",
					ReplicatedStorage: { Packages: { $path: "Packages" } },
				},
			});
			await write("Packages/Promise.luau", "Packages/Tool.server.luau");

			await run({ _: ["Packages/Promise.luau"] });
			await run({ _: ["Packages/Tool.server.luau"] });

			expect(notes()).toEqual([
				'  require(game:GetService("ReplicatedStorage").Packages.Promise)',
				"  no require by this path: a script runs on its own and is not a module",
			]);
		});

		it("should print a listing's requires under --verbose, as debug lines", async () => {
			await write(
				"src/Util.luau",
				"src/Inventory/Server/Hit.server.luau"
			);
			logService.setLevel(LogLevel.Debug);

			await run({ _: ["src"], verbose: [true] });

			expect(
				logService.entries
					.filter(({ kind }) => kind === "result" || kind === "debug")
					.map(({ kind, text }) => [kind, text])
			).toEqual([
				[
					"result",
					expect.stringContaining(
						toNative("src/Inventory/Server/Hit.server.luau ->")
					),
				],
				[
					"result",
					expect.stringContaining(toNative("src/Util.luau ->")),
				],
				[
					"debug",
					'require: game:GetService("ReplicatedStorage").Shared.Util',
				],
			]);
			expect(notes()).toEqual([]);
		});

		it("should not print the expression of a listing without --verbose", async () => {
			await write("src/Util.luau");

			await run({ _: ["src"] });

			expect(
				logService.entries.filter(({ kind }) => kind === "debug")
			).toEqual([]);
		});

		it("should not repeat a named file's require as a debug line under --verbose", async () => {
			await write("src/Util.luau");
			logService.setLevel(LogLevel.Debug);

			await run({ _: ["src/Util.luau"], verbose: [true] });

			expect(notes()).toHaveLength(1);
			expect(
				logService.entries.filter(({ kind }) => kind === "debug")
			).toEqual([]);
		});
	});

	describe("with --json", () => {
		const document = () =>
			(
				JSON.parse(printed().join("\n")) as {
					locations: Record<string, unknown>[];
				}
			).locations;

		beforeEach(async () => {
			await writeConfig("default.rogen.json", {
				globIgnorePaths: ["**/*.spec.luau"],
				routes: ROUTES,
			});
			await write(
				"src/Inventory/Server/Save.luau",
				"src/Net/Http.spec.luau"
			);
		});

		it("should print one JSON document with an entry per path", async () => {
			const result = await run({
				_: [
					"src/Inventory/Server/Save.luau",
					"src/Net/Http.spec.luau",
					"src/Nowhere.luau",
				],
				json: true,
			});

			expect(result.isOk()).toBe(true);
			expect(printed()).not.toEqual([]);
			expect(document()).toEqual([
				{
					config: "default.rogen.json",
					source: "/repo/src/Inventory/Server/Save.luau",
					status: "placed",
					exists: true,
					instancePath: ["ServerScriptService", "Inventory", "Save"],
					require:
						'game:GetService("ServerScriptService").Inventory.Save',
					route: "Server",
					routeMatch: "folder",
					diagnostics: [],
				},
				{
					config: "default.rogen.json",
					source: "/repo/src/Net/Http.spec.luau",
					status: "ignored",
					exists: true,
					pattern: "/repo/**/*.spec.luau",
					diagnostics: [],
				},
				{
					config: "default.rogen.json",
					source: "/repo/src/Nowhere.luau",
					status: "placed",
					exists: false,
					instancePath: ["ReplicatedStorage", "Shared", "Nowhere"],
					require:
						'game:GetService("ReplicatedStorage").Shared.Nowhere',
					route: "*",
					routeMatch: "fallback",
					diagnostics: [],
				},
			]);
		});

		it("should give the status of a file that is no instance", async () => {
			await write("src/Notes.md");

			await run({ _: ["src/Notes.md"], json: true });

			expect(document()).toMatchObject([
				{ source: "/repo/src/Notes.md", status: "notInstance" },
			]);
		});

		it("should print nothing but the document, however loud the log level", async () => {
			await run({ json: true, verbose: [true] });

			expect(
				logService.entries.filter(({ kind }) => kind !== "result")
			).toEqual([]);
		});

		it("should print the errors of a config that doesn't load", async () => {
			await writeConfig("default.rogen.json", {
				bogus: "base",
				routes: ROUTES,
			});

			const result = await run({
				_: ["src/Inventory/Server/Save.luau"],
				json: true,
			});

			expect(result.isErr()).toBe(true);
			const { locations, diagnostics } = JSON.parse(
				printed().join("\n")
			) as { locations: { config: string }[]; diagnostics: unknown[] };
			expect(locations).toEqual([]);
			expect(diagnostics).toMatchObject([
				{
					file: "/repo/default.rogen.json",
					code: "config.unknownField",
				},
			]);
		});
	});

	describe("an instance path with a line", () => {
		beforeEach(async () => {
			await writeConfig("default.rogen.json", { routes: ROUTES });
			await write("src/Inventory/Server/Save.luau");
		});

		it("should give the file with the line Studio named", async () => {
			await run({ _: ["ServerScriptService.Inventory.Save:12"] });

			expect(printed()).toEqual([
				`${toNative("src/Inventory/Server/Save.luau")}:12 -> ServerScriptService/Inventory/Save · route Server by folder`,
			]);
		});

		it("should give each line Studio named in one script, and the line over a plain answer about the file", async () => {
			await run({
				_: [
					"src/Inventory/Server/Save.luau",
					"ServerScriptService.Inventory.Save:12",
					"ServerScriptService.Inventory.Save:30",
				],
			});

			expect(printed()).toEqual([
				`${toNative("src/Inventory/Server/Save.luau")}:12 -> ServerScriptService/Inventory/Save · route Server by folder`,
				`${toNative("src/Inventory/Server/Save.luau")}:30 -> ServerScriptService/Inventory/Save · route Server by folder`,
			]);
		});

		it("should give no line for a data file, whose lines aren't those of the module Rojo makes", async () => {
			await write("src/Inventory/Server/Prices.json");

			await run({ _: ["ServerScriptService.Inventory.Prices:5"] });

			expect(printed()[0]).toMatch(
				new RegExp(
					`^${toNative("src/Inventory/Server/Prices.json").replace(/\\/g, "\\\\")} -> `
				)
			);
		});

		it("should answer a line on a folder as the folder does, and say a folder has no lines", async () => {
			await run({ _: ["ServerScriptService.Inventory:4"] });

			expect(printed()).toEqual([
				`${toNative("src/Inventory/Server/Save.luau")} -> ServerScriptService/Inventory/Save · route Server by folder`,
			]);
			expect(logService.texts("notice")).toEqual([
				"ServerScriptService.Inventory is not a script, so it has no line 4. Name a script inside it to place a line.",
			]);
		});

		it("should give the same answer and note for a line on a folder in the JSON document", async () => {
			await run({ _: ["ServerScriptService.Inventory:4"], json: true });

			expect(JSON.parse(printed().join("\n"))).toMatchObject({
				locations: [
					{
						instance: "ServerScriptService.Inventory",
						status: "placed",
					},
				],
				notes: [
					"ServerScriptService.Inventory is not a script, so it has no line 4. Name a script inside it to place a line.",
				],
			});
		});

		it("should answer a line on a mounted folder as the mount does, with no line in the JSON", async () => {
			await writeConfig("default.rogen.json", {
				routes: ROUTES,
				tree: {
					$className: "DataModel",
					ReplicatedStorage: { Packages: { $path: "Packages" } },
				},
			});
			await write("Packages/Net.luau");

			await run({ _: ["ReplicatedStorage.Packages:4"], json: true });

			const document = JSON.parse(printed().join("\n"));
			expect(document.locations[0]).not.toHaveProperty("line");
			expect(document.notes).toEqual([
				"ReplicatedStorage.Packages is not a script, so it has no line 4. Name a script inside it to place a line.",
			]);
		});

		it("should say a service has no lines either", async () => {
			await run({ _: ["ServerScriptService:4"] });

			expect(logService.texts("notice")).toEqual([
				"ServerScriptService is not a script, so it has no line 4. Name a script inside it to place a line.",
			]);
		});

		it("should still say no file places an instance with a line that nothing places", async () => {
			await run({ _: ["ServerScriptService.Shop:4"] });

			expect(printed()[0]).toContain("no file places it");
			expect(logService.texts("notice")).toEqual([]);
		});

		it("should give the instance and the line in the JSON document", async () => {
			await run({
				_: ["Script 'ServerScriptService.Inventory.Save', Line 7"],
				json: true,
			});

			expect(JSON.parse(printed().join("\n"))).toMatchObject({
				locations: [
					{
						instance: "ServerScriptService.Inventory.Save",
						line: 7,
					},
				],
			});
		});

		it("should name the compiled file the line is in for a script a config compiles", async () => {
			await writeConfig("default.rogen.json", {
				routes: ROUTES,
				compiledPath: "out",
				syncRules: [
					{ pattern: "*.lang", use: "moduleScript", suffix: ".lang" },
				],
			});
			await write("src/Inventory/Server/Cart.lang");

			await run({ _: ["ServerScriptService.Inventory.Cart:3"] });

			expect(printed()).toEqual([
				`${toNative("src/Inventory/Server/Cart.lang")} -> ServerScriptService/Inventory/Cart · route Server by folder · line 3 is in ${toNative("out/Inventory/Server/Cart.luau")}`,
			]);
		});
	});

	describe("a file that doesn't exist yet", () => {
		it("should say so for a compiled file in a listing of the compiled folder", async () => {
			await writeConfig("default.rogen.json", {
				routes: ROUTES,
				compiledPath: "dist",
			});
			await write("src/Shop/Server/Old.luau", "src/Shop/Server/New.luau");
			await write("dist/Shop/Server/Old.luau");

			await run({ _: ["dist/"], json: true });

			const { locations } = JSON.parse(printed().join("\n")) as {
				locations: { source: string; exists: boolean }[];
			};
			expect(
				locations.map(({ source, exists }) => [
					source.split(/[\\/]/).pop(),
					exists,
				])
			).toEqual([
				["New.luau", false],
				["Old.luau", true],
			]);
		});

		it("should say a plain project's tree doesn't mount a file, not that it is outside source paths, once", async () => {
			await writeConfig("default.project.json", {
				name: "Game",
				tree: {
					$className: "DataModel",
					ReplicatedStorage: { Shared: { $path: "src/shared" } },
				},
			});
			await write("src/other/Orphan.luau");

			await run({ _: ["src/other/Orphan.luau"] });

			expect(logService.texts("notice")).toEqual([]);
			expect(printed()[0]).toBe(
				`${toNative("src/other/Orphan.luau")} -> not mounted by the tree`
			);
		});

		it("should say so for a file in a folder the tree mounts", async () => {
			await writeConfig("default.project.json", {
				name: "Game",
				tree: {
					$className: "DataModel",
					ReplicatedStorage: { Shared: { $path: "src/shared" } },
				},
			});
			await fs.createDirectory("/repo/src/shared");

			await run({ _: ["src/shared/New.luau"] });

			expect(printed()).toEqual([
				`${toNative("src/shared/New.luau")} -> ReplicatedStorage/Shared/New · inside the mount at ReplicatedStorage/Shared, which Rojo reads · the file does not exist yet`,
			]);
		});
	});

	describe("reading text on stdin", () => {
		const pipe = async (text: string, ...more: string[]) => {
			const harness = commandHarness({
				fs,
				input: new MockInputService(text),
			});
			logService = harness.log;
			return harness.run("where", {
				positionals: ["-", ...more],
				options: {},
			});
		};

		const text = () => logService.texts("result").join("\n");

		const writeJson = (file: string, value: Record<string, unknown>) =>
			fs.writeFile(`/repo/${file}`, JSON.stringify(value));

		it("should refuse a folder beside it that holds no default config", async () => {
			await writeConfig("default.rogen.json", { routes: ROUTES });
			await fs.createDirectory("/repo/places/game");

			const result = await pipe("ServerScriptService.A:1", "places/game");

			const { error } = result as { error: Error };
			expect(error).toBeInstanceOf(UsageError);
			expect(error.message).toContain(
				"'-' takes only configs beside it; places/game is not a config."
			);
			expect(text()).toBe("");
		});

		it("should write a compiled script as the file Rojo reads, whose lines Studio counts, and name its source", async () => {
			await writeConfig("default.rogen.json", {
				routes: ROUTES,
				compiledPath: "out",
				syncRules: [
					{ pattern: "*.lang", use: "moduleScript", suffix: ".lang" },
				],
				tree: {
					$className: "DataModel",
					ReplicatedStorage: { Lib: { $path: "lib" } },
				},
			});
			await write("lib/Thing.luau");
			await write("src/Inventory/Server/Save.lang");
			await write("out/Inventory/Server/Save.luau");

			const result = await pipe(
				"ServerScriptService.Inventory.Save:12: x\nReplicatedStorage.Lib.Thing:3: y"
			);

			expect(result.isOk()).toBe(true);
			expect(text()).toBe(
				toNative(
					"out/Inventory/Server/Save.luau:12: x\nlib/Thing.luau:3: y"
				)
			);
			expect(logService.texts("notice")).toEqual([
				`note: ${toNative("out/Inventory/Server/Save.luau")} is compiled from ${toNative("src/Inventory/Server/Save.lang")}, which has the code to change.`,
			]);
		});

		it("should write a script several configs compile as the first one's file, never a compiled line on the source", async () => {
			for (const place of ["lobby", "match"]) {
				await writeConfig(`${place}.rogen.json`, {
					name: place,
					routes: ROUTES,
					compiledPath: `out/${place}`,
				});
				await write(`out/${place}/Inventory/Server/Save.luau`);
			}
			await write("src/Inventory/Server/Save.ts");

			const result = await pipe(
				"ServerScriptService.Inventory.Save:3: x"
			);

			expect(result.isOk()).toBe(true);
			expect(text()).toBe(
				toNative("out/lobby/Inventory/Server/Save.luau:3: x")
			);
			expect(logService.texts("notice")).toEqual([
				`note: ${toNative("out/lobby/Inventory/Server/Save.luau")} is compiled from ${toNative("src/Inventory/Server/Save.ts")}, which has the code to change.`,
			]);
		});

		it("should keep the source where a config reads it as it is", async () => {
			await writeConfig("game.rogen.json", {
				name: "game",
				routes: ROUTES,
			});
			await writeConfig("release.rogen.json", {
				name: "release",
				routes: ROUTES,
				compiledPath: "dist",
			});
			await write(
				"src/Inventory/Server/Save.luau",
				"dist/Inventory/Server/Save.luau"
			);

			await pipe("ServerScriptService.Inventory.Save:3: x");

			expect(text()).toBe(
				toNative("src/Inventory/Server/Save.luau:3: x")
			);
		});

		it("should give the compiled file of an instance a config compiles in the JSON document", async () => {
			await writeConfig("default.rogen.json", {
				routes: ROUTES,
				compiledPath: "out",
				syncRules: [
					{ pattern: "*.lang", use: "moduleScript", suffix: ".lang" },
				],
				tree: {
					$className: "DataModel",
					ReplicatedStorage: { Lib: { $path: "lib" } },
				},
			});
			await write("src/Inventory/Server/Save.lang");
			await write("lib/Thing.luau");

			await run({
				_: [
					"ServerScriptService.Inventory.Save",
					"ReplicatedStorage.Lib.Thing",
				],
				json: true,
			});

			const { locations } = JSON.parse(printed().join("\n")) as {
				locations: { status: string; synced?: string }[];
			};
			expect(
				locations.map(({ status, synced }) => [status, synced])
			).toEqual([
				["placed", "/repo/out/Inventory/Server/Save.luau"],
				["mounted", undefined],
			]);
		});

		it("should write both forms Studio prints as file:line and leave the other text as it is", async () => {
			await writeConfig("default.rogen.json", {
				routes: ROUTES,
			});
			await write("src/Inventory/Server/Save.luau");

			const result = await pipe(
				[
					"12:30:01 Output",
					"ServerScriptService.Inventory.Save:12: attempt to index nil",
					"Stack Begin",
					"Script 'ServerScriptService.Inventory.Save', Line 7 - function save",
					"Stack End",
					"",
				].join("\n")
			);

			expect(result.isOk()).toBe(true);
			expect(text()).toEqual(
				[
					"12:30:01 Output",
					"src/Inventory/Server/Save.luau:12: attempt to index nil",
					"Stack Begin",
					"src/Inventory/Server/Save.luau:7 - function save",
					"Stack End",
				].join("\n")
			);
			expect(logService.texts("warn")).toEqual([]);
		});

		describe("a script in a character", () => {
			beforeEach(() =>
				writeConfig("default.rogen.json", {
					routes: {
						...ROUTES,
						Character: "StarterPlayer/StarterCharacterScripts",
					},
				})
			);

			it("should write it as the StarterCharacterScripts file it is a copy of", async () => {
				await write("src/Hud/Character/Anim.client.luau");

				await pipe("Workspace.ldg.Hud.Anim:3: x");

				expect(text()).toEqual(
					"src/Hud/Character/Anim.client.luau:3: x"
				);
			});

			it("should leave it as it is when a file places it in Workspace", async () => {
				await writeConfig("default.rogen.json", {
					routes: {
						...ROUTES,
						Character: "StarterPlayer/StarterCharacterScripts",
						World: "Workspace/ldg",
					},
				});
				await write(
					"src/Hud/Character/Anim.client.luau",
					"src/Hud/World/Anim.luau"
				);

				await pipe("Workspace.ldg.Hud.Anim:3: x");

				expect(text()).toEqual("src/Hud/World/Anim.luau:3: x");
			});
		});

		it("should leave an instance no file places as it is", async () => {
			await writeConfig("default.rogen.json", {
				routes: ROUTES,
			});
			await write("src/Inventory/Server/Save.luau");

			await pipe("ServerScriptService.Other.Thing:3: boom");

			expect(text()).toBe("ServerScriptService.Other.Thing:3: boom");
		});

		it("should rewrite an instance to its own file, though a mount below it holds another", async () => {
			await writeConfig("default.rogen.json", {
				routes: ROUTES,
				tree: {
					$className: "DataModel",
					ReplicatedStorage: {
						Lib: { $path: "lib", Inner: { $path: "inner" } },
					},
				},
			});
			await write("lib/init.luau", "inner/init.luau");

			const result = await pipe("ReplicatedStorage.Lib:3: boom");

			expect(result.isOk()).toBe(true);
			expect(text().replaceAll("\\", "/")).toBe("lib/init.luau:3: boom");
			expect(logService.texts("warn")).toEqual([]);
		});

		it("should leave the path of a folder as it is, whatever files lie in it", async () => {
			await writeConfig("default.rogen.json", { routes: ROUTES });
			await write(
				"src/Inventory/Server/Save.luau",
				"src/Inventory/Server/Load.luau"
			);

			const result = await pipe(
				"ServerScriptService.Inventory:2: x\nServerScriptService.Inventory.Save:3: y"
			);

			expect(result.isOk()).toBe(true);
			expect(text().replaceAll("\\", "/")).toBe(
				"ServerScriptService.Inventory:2: x\nsrc/Inventory/Server/Save.luau:3: y"
			);
			expect(logService.texts("warn")).toEqual([]);
		});

		it("should pass text through when there is nothing to rewrite, even without a config", async () => {
			const result = await pipe("hello\nworld\n");

			expect(result.isOk()).toBe(true);
			expect(text()).toBe("hello\nworld");
		});

		describe("of a multi-place game", () => {
			beforeEach(async () => {
				for (const place of ["lobby", "arena"])
					await writeJson(`places/${place}/default.rogen.json`, {
						name: place,
						sourcePaths: ["../shared/src", "src"],
						routes: ROUTES,
					});
				await write(
					"places/shared/src/Common/Util.luau",
					"places/lobby/src/Server/Only.luau",
					"places/lobby/src/Server/Main.luau",
					"places/arena/src/Server/Main.luau"
				);
			});

			const pipeIn = (cwd: string, text: string) => {
				const harness = commandHarness({
					fs,
					cwd,
					input: new MockInputService(text),
				});
				logService = harness.log;
				return harness.run("where", {
					positionals: ["-"],
					options: {},
				});
			};

			it("should fail before it rewrites when a config named beside '-' can't be read", async () => {
				await writeJson("places/lobby/default.rogen.jsonc", {});

				const result = await pipe(
					"ServerScriptService.Only:5: b",
					"places/lobby"
				);

				expect(result.isErr()).toBe(true);
				expect(text()).toBe("ServerScriptService.Only:5: b");
			});

			it("should refuse a name that is no config and no file where no config is", async () => {
				const result = await run({ _: ["lobbby"] });

				expect((result as { error: Error }).error.message).toBe(
					'"lobbby" is not a config here, and no file or folder has that name. Name a config or a path.'
				);
			});

			it("should rewrite by the places below the root, and leave a line two places place apart", async () => {
				const result = await pipe(
					"ServerScriptService.Only:5: b\nServerScriptService.Main:2: c"
				);

				expect(result.isOk()).toBe(true);
				expect(text()).toBe(
					`${toNative("places/lobby/src/Server/Only.luau")}:5: b\nServerScriptService.Main:2: c`
				);
			});

			it("should warn which files place an instance that several files place", async () => {
				await pipe("ServerScriptService.Main:2: c");

				expect(logService.texts("warn")).toEqual([
					`ServerScriptService.Main is placed by more than one file, so it is left as it is: places/arena/default.rogen.json: ${toNative("places/arena/src/Server/Main.luau")}; places/lobby/default.rogen.json: ${toNative("places/lobby/src/Server/Main.luau")}.`,
				]);
			});

			it("should rewrite by the config named beside it, at the root", async () => {
				const result = await pipe(
					"ServerScriptService.Only:5: b",
					"places/lobby"
				);

				expect(result.isOk()).toBe(true);
				expect(text()).toEqual(
					"places/lobby/src/Server/Only.luau:5: b"
				);
			});

			it("should rewrite what the place's own file places and what it shares from the place's folder", async () => {
				const result = await pipeIn(
					"/repo/places/lobby",
					"ReplicatedStorage.Shared.Common.Util:2: a\nServerScriptService.Only:5: b"
				);

				expect(result.isOk()).toBe(true);
				expect(text()).toEqual(
					"../shared/src/Common/Util.luau:2: a\nsrc/Server/Only.luau:5: b"
				);
			});
		});

		it("should keep a Windows line ending and print nothing for empty input", async () => {
			await writeConfig("default.rogen.json", {
				routes: ROUTES,
			});
			await write("src/Inventory/Server/Save.luau");

			await pipe("a\r\nServerScriptService.Inventory.Save:1\r\n");
			expect(text()).toEqual("a\r\nsrc/Inventory/Server/Save.luau:1");

			logService.clear();
			await pipe("");
			expect(logService.texts("result")).toEqual([]);
		});

		it("should print the text as it is, then fail, when no config can answer", async () => {
			const result = await pipe(
				"ServerScriptService.Inventory.Save:12: x"
			);

			expect(result.isErr()).toBe(true);
			expect(text()).toBe("ServerScriptService.Inventory.Save:12: x");
		});

		it("should print the text as it is, then fail, when an error stops the write", async () => {
			await writeConfig("default.rogen.json", MOUNTS_SOURCE_PATH);
			await write("src/Inventory/Server/Save.luau");

			const result = await pipe("ServerScriptService.Inventory.Save:1");

			expect(text()).toBe("ServerScriptService.Inventory.Save:1");
			expect(result.isErr()).toBe(true);
		});

		it("should print the text as it is, then fail, when the config does not load", async () => {
			await fs.writeFile("/repo/default.rogen.json", "{ bad");

			const result = await pipe("ServerScriptService.Inventory.Save:1");

			expect(text()).toBe("ServerScriptService.Inventory.Save:1");
			expect((result as { error: Error }).error).toBeInstanceOf(
				DiagnosticsError
			);
		});

		it("should fail for - when stdin is a terminal", async () => {
			const harness = commandHarness({
				fs,
				input: new MockInputService("", true),
			});
			const result = await harness.run("where", {
				positionals: ["-"],
				options: {},
			});

			expect(result.isErr()).toBe(true);
			expect((result as { error: Error }).error).toBeInstanceOf(
				UsageError
			);
		});

		describe("when the line is wrong", () => {
			it("should fail for - beside a path that names no config", async () => {
				await write("src/Inventory/Server/Save.luau");

				const result = await pipe(
					"ServerScriptService.Inventory.Save:1",
					"src/Inventory/Server/Save.luau"
				);

				expect(result.isErr()).toBe(true);
				const { error } = result as { error: Error };
				expect(error).toBeInstanceOf(UsageError);
				expect(error.message).toContain(
					"'-' takes only configs beside it; src/Inventory/Server/Save.luau is not a config."
				);
			});

			it("should fail for - with --json", async () => {
				const harness = commandHarness({ fs });
				const result = await harness.run("where", {
					positionals: ["-"],
					options: { json: true },
				});

				expect(result.isErr()).toBe(true);
				expect((result as { error: Error }).error).toBeInstanceOf(
					UsageError
				);
			});
		});
	});
});
