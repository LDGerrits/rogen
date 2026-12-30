import { jest } from "@jest/globals";
import path from "path";
import { DeferredPromise } from "../../../base/async.js";
import { DisposableStore } from "../../../base/disposable.js";
import { toPosix } from "../../../base/path.js";
import { MockEnvironmentService } from "../../../platform/environment/__tests__/mock-environment-service.js";
import { CoreIndexService } from "../../../platform/file-system/core-index-service.js";
import {
	FileChange,
	FileChangeType,
} from "../../../platform/file-system/file-changes.js";
import { FileType } from "../../../platform/file-system/file-system-service.js";
import { MemoryFileSystemService } from "../../../platform/file-system/memory-file-system-service.js";
import { NullLogService } from "../../../platform/log/null-log-service.js";
import { MemoryWatcher } from "../../../platform/watcher/memory-watcher.js";
import { ReloadableSelection, validFile } from "../../config/config-service.js";
import { CoreConfigService } from "../../config/core-config-service.js";
import { WriteSet, OutputFile } from "../../write/write.js";
import { WatchUpdate } from "../watch-service.js";
import { CoreWatchSession } from "../core-watch-session.js";
import { CoreWriteService } from "../../write/core-write-service.js";
import { writeServiceOf } from "../../write/__tests__/fixtures.js";
import { configServiceOf } from "../../config/__tests__/config-of.js";

const isDefaultStaging = (file: string): boolean =>
	new OutputFile(
		path.resolve("/repo/default.project.json")
	).stagingPattern.test(toPosix(file));

describe("CoreWatchSession", () => {
	let fs: MemoryFileSystemService;
	let watcher: MemoryWatcher;
	let configService: CoreConfigService;
	let selection: ReloadableSelection;
	let store: DisposableStore;
	type Extra = Record<string, unknown>;
	let updates: WatchUpdate[];
	let errors: Error[];

	const settle = async () => {
		await jest.advanceTimersByTimeAsync(250);
		for (let i = 0; i < 10; i++) await jest.advanceTimersByTimeAsync(0);
	};

	const writeConfig = (file: string, body: Extra) =>
		fs.writeFile(file, JSON.stringify(config(body)));

	const write = (file: string, body: Record<string, unknown> | string) =>
		fs.writeFile(
			file,
			typeof body === "string" ? body : JSON.stringify(body)
		);

	const config = (fields: Extra = {}) => ({
		sourcePaths: ["src"],
		routes: { "*": "ReplicatedStorage" },
		...fields,
	});

	const sharing = (fields: Extra = {}) =>
		config({ sourcePaths: ["../src"], ...fields });

	const placed = async (name: string): Promise<string[]> => {
		const project = JSON.parse(
			await fs.readFile(
				name === "default"
					? "/repo/default.project.json"
					: `/repo/${name}/default.project.json`
			)
		);
		return Object.keys(project.tree.ReplicatedStorage ?? {}).filter(
			(key) => !key.startsWith("$")
		);
	};

	const changeUpdates = () =>
		updates.filter(({ cause }) => cause.kind === "change");

	const create = async (
		names: string[] = ["."],
		indexService = new CoreIndexService(fs)
	) => {
		selection = (await configService.select(names)).unwrap();
		const session = store.add(
			new CoreWatchSession(
				selection,
				WriteSet.partition(selection).set,
				watcher,
				indexService,
				writeServiceOf(fs, indexService)
			)
		);
		store.add(session.onDidUpdate((update) => updates.push(update)));
		store.add(session.onDidError((error) => errors.push(error)));
		return session;
	};

	const start = async (names: string[] = ["."]) => {
		const session = await create(names);
		await session.start();
		await settle();
		return session;
	};

	beforeEach(async () => {
		jest.useFakeTimers();
		fs = new MemoryFileSystemService();
		await fs.createDirectory("/repo/src");
		watcher = new MemoryWatcher(fs, new NullLogService());
		configService = configServiceOf(
			fs,
			new MockEnvironmentService("/repo")
		);
		store = new DisposableStore();
		updates = [];
		errors = [];
		await writeConfig("/repo/default.rogen.json", {});
	});

	afterEach(async () => {
		jest.restoreAllMocks();
		await watcher.stop();
		store[Symbol.dispose]();
		jest.runOnlyPendingTimers();
		jest.useRealTimers();
	});

	it("should write every config once it starts, as one initial update", async () => {
		await fs.writeFile("/repo/src/A.luau", "");

		await start();

		expect(updates).toHaveLength(1);
		expect(updates[0].cause).toEqual({ kind: "initial" });
		expect(updates[0].reports).toMatchObject([
			{
				outcome: {
					kind: "wrote",
					config: { file: "/repo/default.rogen.json" },
				},
			},
		]);
		expect(updates[0].reports[0].outcome).toMatchObject({
			summary: { roots: [{ files: 1 }] },
		});
		expect(await fs.exists("/repo/default.project.json")).toBe(true);
	});

	describe("hasPathMatching", () => {
		it("should match a listed file or folder under the base, and nothing that is gone", async () => {
			await fs.writeFile("/repo/src/Shop/Util.luau", "");
			const session = await start();

			expect(session.hasPathMatching("/repo", "src/Shop/Util.luau")).toBe(
				true
			);
			expect(session.hasPathMatching("/repo", "src/Shop")).toBe(true);
			expect(session.hasPathMatching("/repo", "src/Shop/**")).toBe(true);
			expect(
				session.hasPathMatching("/repo", "!src/Shop/Util.luau")
			).toBe(true);
			expect(
				session.hasPathMatching("/repo", "src/Shop/Helpers.luau")
			).toBe(false);
			expect(session.hasPathMatching("/repo/src/Shop", "src/Shop")).toBe(
				false
			);
		});
	});

	it("should refuse to start twice, which would report every update twice", async () => {
		const session = await start();

		await expect(session.start()).rejects.toThrow("A watch starts once.");
	});

	it("should rewrite every config from what is on disk when refreshed, before the watcher reports the change", async () => {
		await fs.writeFile("/repo/src/Shop/A.luau", "");
		await fs.writeFile("/repo/src/B.luau", "");
		const session = await start();

		await fs.delete("/repo/src/Shop", true);
		await session.refresh();

		expect(await placed("default")).toEqual(["B"]);
		expect(updates).toHaveLength(2);
	});

	it("should not keep a file a refresh listed when its create and delete are still buffered", async () => {
		const session = await start();
		const output = async () =>
			await fs.readFile("/repo/default.project.json");

		await fs.writeFile("/repo/src/Util.txt", "");
		await session.refresh();
		await fs.rename("/repo/src/Util.txt", "/repo/src/Util.luau");
		await settle();

		expect(await output()).toContain("Util.luau");
		expect(await output()).not.toContain("Util.txt");
	});

	it("should not keep a file a refresh listed when the changes arrive while it lists", async () => {
		const indexService = new CoreIndexService(fs);
		const list = indexService.list.bind(indexService);
		const session = await create(["."], indexService);
		await session.start();
		await settle();
		jest.spyOn(indexService, "list").mockImplementationOnce(
			async (roots) => {
				await fs.writeFile("/repo/src/Util.txt", "");
				const listed = await list(roots);
				await fs.rename("/repo/src/Util.txt", "/repo/src/Util.luau");
				return listed;
			}
		);

		await session.refresh();
		await settle();

		const output = await fs.readFile("/repo/default.project.json");
		expect(output).toContain("Util.luau");
		expect(output).not.toContain("Util.txt");
	});

	it("should report the rewrite of a refresh as a round of its own", async () => {
		await fs.writeFile("/repo/src/Shop/A.luau", "");
		const session = await start();

		await fs.delete("/repo/src/Shop", true);
		await session.refresh();

		expect(updates[1].cause).toEqual({ kind: "refresh" });
		expect(updates[1].reports.map(({ outcome }) => outcome.kind)).toEqual([
			"wrote",
		]);
	});

	it("should count the files of a change and not the folders", async () => {
		await start();

		await fs.writeFile("/repo/src/New/Deeper/A.luau", "");
		await settle();

		expect(updates[1].cause).toMatchObject({
			kind: "change",
			sourceFiles: 1,
			folders: 2,
		});
	});

	it("should count the folders of a change that holds no file", async () => {
		await start();

		await fs.createDirectory("/repo/src/Empty");
		await settle();

		expect(updates[1].cause).toMatchObject({
			kind: "change",
			sourceFiles: 0,
			folders: 1,
		});
	});

	it("should rewrite only the configs whose source paths hold a change", async () => {
		await fs.createDirectory("/repo/lobby/src");
		await writeConfig("/repo/lobby/default.rogen.json", {});
		await start([".", "lobby"]);

		await fs.writeFile("/repo/lobby/src/B.luau", "");
		await settle();

		expect(updates).toHaveLength(2);
		expect(updates[1].cause).toEqual({
			kind: "change",
			sourceFiles: 1,
			folders: 0,
			configFiles: [],
			reloaded: false,
		});
		expect(updates[1].changes.map(({ path }) => path)).toEqual([
			"/repo/lobby/src/B.luau",
		]);
		expect(
			updates[1].reports.map(({ outcome }) => outcome.config.file)
		).toEqual(["/repo/lobby/default.rogen.json"]);
	});

	describe("a place that shares source", () => {
		const projectFiles = (update: WatchUpdate) =>
			update.reports
				.map(({ outcome }) => outcome.config.projectFile)
				.sort();

		beforeEach(async () => {
			await fs.createDirectory("/repo/places/shared/src");
			await fs.createDirectory("/repo/places/lobby/src");
			await fs.createDirectory("/repo/places/arena/src");
			for (const place of ["lobby", "arena"])
				await write(`/repo/places/${place}/default.rogen.json`, {
					name: place,
					sourcePaths: ["../shared/src", "src"],
					routes: { "*": "ReplicatedStorage" },
				});
		});

		it("should write the place it names once it starts, and no other", async () => {
			await start(["places/lobby"]);

			expect(updates).toHaveLength(1);
			expect(projectFiles(updates[0])).toEqual([
				"/repo/places/lobby/default.project.json",
			]);
		});

		it("should rewrite it for a change to the shared source", async () => {
			await start(["places/lobby"]);

			await fs.writeFile("/repo/places/shared/src/B.luau", "");
			await settle();

			expect(projectFiles(updates[1])).toEqual([
				"/repo/places/lobby/default.project.json",
			]);
		});

		it("should not rewrite it for a change to the source of another place", async () => {
			await start(["places/lobby"]);

			await fs.writeFile("/repo/places/arena/src/B.luau", "");
			await settle();

			expect(updates).toHaveLength(1);
		});

		it("should rewrite it when its default.rogen.json changes", async () => {
			await start(["places/lobby"]);

			await write("/repo/places/lobby/default.rogen.json", {
				name: "Lobby",
				sourcePaths: ["../shared/src", "src"],
				routes: { "*": "ReplicatedStorage" },
			});
			await settle();

			expect(updates[1].cause).toMatchObject({ reloaded: true });
			expect(
				JSON.parse(
					await fs.readFile("/repo/places/lobby/default.project.json")
				)
			).toMatchObject({ name: "Lobby" });
		});
	});

	describe("when a config does not load as it starts", () => {
		beforeEach(async () => {
			await write("/repo/dist.rogen.json", "{ broken");
		});

		it("should write the configs that load and report the one that does not", async () => {
			await start([".", "dist"]);

			expect(updates).toHaveLength(1);
			expect(updates[0].reports).toMatchObject([
				{ outcome: { config: { file: "/repo/default.rogen.json" } } },
			]);
			expect(updates[0].notices).toMatchObject([
				{
					kind: "broken",
					file: "/repo/dist.rogen.json",
					keptLastValid: false,
				},
			]);
		});

		it("should write it once it is fixed", async () => {
			await start([".", "dist"]);

			await writeConfig("/repo/dist.rogen.json", { name: "dist" });
			await settle();

			expect(updates.at(-1)?.notices).toEqual([
				{ kind: "recovered", file: "/repo/dist.rogen.json" },
			]);
			expect(
				updates
					.at(-1)
					?.reports.map(({ outcome }) => outcome.config.file)
			).toContain(path.resolve("/repo/dist.rogen.json"));
		});
	});

	it("should report a broken config and keep the last valid one, with nothing to rewrite", async () => {
		await start();

		await fs.writeFile("/repo/default.rogen.json", "{ broken");
		await settle();

		expect(updates[1].cause).toMatchObject({
			kind: "change",
			configFiles: ["/repo/default.rogen.json"],
		});
		const [notice] = updates[1].notices;
		expect(notice).toMatchObject({
			kind: "broken",
			file: "/repo/default.rogen.json",
		});
		expect(
			notice.kind === "broken" &&
				new Set(notice.errors.map(({ code }) => code))
		).toEqual(new Set(["config.invalidSyntax"]));
		expect(updates[1].reports).toEqual([]);
		expect(validFile(selection.entries[0])?.config).toBeDefined();
	});

	it("should report every diagnostic of a rewrite, new or not", async () => {
		await fs.writeFile("/repo/src/Hud.meta.json", "{}");
		await start();

		await fs.writeFile("/repo/src/A.luau", "");
		await settle();

		for (const update of updates.slice(0, 2)) {
			expect(update.reports[0].outcome.warnings).toMatchObject([
				{ code: "meta.unclaimed" },
			]);
		}
	});

	it("should warn about a link to its own parent added while watching, as a fresh write does", async () => {
		await fs.writeFile("/repo/src/A.luau", "");
		await start();

		await fs.createSymbolicLink("/repo/src", "/repo/src/Loop");
		await settle();

		expect(updates.at(-1)?.reports[0].outcome.warnings).toMatchObject([
			{ code: "scan.unresolvedLink" },
		]);
		expect(updates.at(-1)?.reports[0].outcome).toMatchObject({
			summary: { roots: [{ files: 1 }] },
		});
	});

	it("should report a diagnostic once while it persists, and again after it went away", async () => {
		await fs.writeFile("/repo/src/Hud.meta.json", "{}");
		await start();
		const unreported = () =>
			updates.at(-1)?.reports[0].unreported.map(({ code }) => code);

		await fs.writeFile("/repo/src/A.luau", "");
		await settle();
		expect(unreported()).toEqual([]);

		await fs.delete("/repo/src/Hud.meta.json");
		await settle();
		await fs.writeFile("/repo/src/Hud.meta.json", "{}");
		await settle();
		expect(unreported()).toEqual(["meta.unclaimed"]);
	});

	it("should hand over the diagnostics it leaves out as repeated, so the count agrees with what was printed", async () => {
		await fs.writeFile("/repo/src/Hud.meta.json", "{}");
		await start();
		const codes = (list: readonly { code: string }[] | undefined) =>
			list?.map(({ code }) => code);

		expect(codes(updates[0].reports[0].repeated)).toEqual([]);
		expect(codes(updates[0].reports[0].unreported)).toEqual([
			"meta.unclaimed",
		]);

		await fs.writeFile("/repo/src/A.luau", "");
		await settle();

		const report = updates.at(-1)?.reports[0];
		expect(codes(report?.unreported)).toEqual([]);
		expect(codes(report?.repeated)).toEqual(["meta.unclaimed"]);
	});

	it("should hand over a diagnostic that went away as fixed, once", async () => {
		await fs.writeFile("/repo/src/Hud.meta.json", "{}");
		await start();
		const codes = (list: readonly { code: string }[] | undefined) =>
			list?.map(({ code }) => code);
		expect(codes(updates[0].reports[0].fixed)).toEqual([]);

		await fs.delete("/repo/src/Hud.meta.json");
		await settle();
		expect(codes(updates.at(-1)?.reports[0].fixed)).toEqual([
			"meta.unclaimed",
		]);

		await fs.writeFile("/repo/src/A.luau", "");
		await settle();
		expect(codes(updates.at(-1)?.reports[0].fixed)).toEqual([]);
	});

	describe("watching the config of the folder", () => {
		it("should keep the config it watches when a copy with the other extension appears", async () => {
			await fs.delete("/repo/default.rogen.json");
			await writeConfig("/repo/default.rogen.jsonc", {});
			await start([]);

			await writeConfig("/repo/default.rogen.json", {});
			await settle();

			const notices = changeUpdates().flatMap((update) => update.notices);
			expect(notices).toMatchObject([
				{
					kind: "broken",
					file: "/repo/default.rogen.jsonc",
					keptLastValid: true,
				},
			]);
		});

		it("should write a config that takes the place of the deleted one, and say so", async () => {
			await fs.writeFile("/repo/src/A.luau", "");
			await start([]);

			await fs.delete("/repo/default.rogen.json");
			await writeConfig("/repo/default.rogen.jsonc", {});
			await settle();

			const notices = changeUpdates().flatMap((update) => update.notices);
			expect(notices).toEqual([
				{ kind: "removed", file: "/repo/default.rogen.json" },
				{ kind: "added", file: "/repo/default.rogen.jsonc" },
			]);
			expect(
				changeUpdates()
					.flatMap(({ reports }) => reports)
					.map(({ outcome }) => outcome.config.file)
			).toContainEqual("/repo/default.rogen.jsonc");
			expect(await placed("default")).toEqual(["A"]);
		});

		it("should rewrite a config that took the place of another when its sources change", async () => {
			await start([]);
			await fs.delete("/repo/default.rogen.json");
			await writeConfig("/repo/default.rogen.jsonc", {
				sourcePaths: ["more"],
			});
			await fs.createDirectory("/repo/more");
			await settle();

			await fs.writeFile("/repo/more/B.luau", "");
			await settle();

			expect(await placed("default")).toEqual(["B"]);
		});

		it("should stop writing a config deleted while watching, and say so", async () => {
			await start([]);

			await fs.delete("/repo/default.rogen.json");
			await settle();
			const before = updates.length;
			await fs.writeFile("/repo/src/A.luau", "");
			await settle();

			expect(changeUpdates()[0].notices).toEqual([
				{ kind: "removed", file: "/repo/default.rogen.json" },
			]);
			expect(
				updates.slice(before).flatMap(({ reports }) => reports)
			).toEqual([]);
		});

		it("should report a config that took the place of another broken without writing it", async () => {
			await start([]);

			await fs.delete("/repo/default.rogen.json");
			await write("/repo/default.rogen.jsonc", "{ broken");
			await settle();

			const update = changeUpdates().at(-1);
			expect(update?.notices).toMatchObject([
				{ kind: "removed" },
				{ kind: "broken", keptLastValid: false },
			]);
			expect(
				update?.reports.map(({ outcome }) => outcome.config.file)
			).not.toContainEqual("/repo/default.rogen.jsonc");
		});

		it("should not look for configs when the run named them", async () => {
			await start(["."]);

			await fs.delete("/repo/default.rogen.json");
			await writeConfig("/repo/default.rogen.jsonc", {});
			await settle();

			const notices = changeUpdates().flatMap(({ notices }) => notices);
			expect(notices).toMatchObject([
				{ kind: "broken", file: "/repo/default.rogen.json" },
			]);
			expect(
				changeUpdates()
					.flatMap(({ reports }) => reports)
					.map(({ outcome }) => outcome.config.file)
			).not.toContainEqual("/repo/default.rogen.jsonc");
		});

		it("should ignore other files added to the folder", async () => {
			await start([]);

			await fs.writeFile("/repo/README.md", "");
			await settle();

			expect(changeUpdates()).toEqual([]);
		});
	});

	it("should check the compiled path again after an edit that only changes the config's text", async () => {
		await writeConfig("/repo/default.rogen.json", {
			compiledPath: "dist",
		});
		await fs.writeFile("/repo/src/A.luau", "");
		await start();
		await write(
			"/repo/default.rogen.json",
			`// comment\n${JSON.stringify(config({ compiledPath: "dist" }))}`
		);
		await settle();

		await fs.writeFile("/repo/dist/A.luau", "return 1");
		await settle();

		expect(updates.at(-1)?.cause).toEqual({ kind: "compiled", files: 1 });
		expect(updates.at(-1)?.reports).toMatchObject([
			{ fixed: [{ code: "output.nothingEmitted" }] },
		]);
	});

	it("should not call a warning fixed because the write that followed it failed", async () => {
		await fs.writeFile("/repo/src/Hud.meta.json", "{}");
		await start();

		await fs.writeFile("/repo/src/init.luau", "");
		await settle();

		expect(updates.at(-1)?.reports[0].outcome.kind).toBe("failed");
		expect(updates.at(-1)?.reports[0].fixed).toEqual([]);
	});

	it("should check the compiled path when the config loads, and not again until it changes", async () => {
		await writeConfig("/repo/default.rogen.json", {
			compiledPath: "dist",
		});
		await fs.writeFile("/repo/src/A.luau", "");
		await start();

		await fs.writeFile("/repo/src/B.luau", "");
		await settle();

		expect(updates[0].reports[0].unreported).toMatchObject([
			{ code: "output.nothingEmitted" },
		]);
		expect(updates[1].reports[0].unreported).toEqual([]);
	});

	it("should check the compiled path again when it changes, without writing the project file", async () => {
		await writeConfig("/repo/default.rogen.json", {
			compiledPath: "dist",
		});
		await fs.writeFile("/repo/src/A.luau", "");
		await start();
		await fs.writeFile("/repo/default.project.json", "{}");

		await fs.writeFile("/repo/dist/A.luau", "return 1");
		await settle();

		expect(updates).toHaveLength(2);
		expect(updates[1].cause).toEqual({ kind: "compiled", files: 1 });
		expect(updates[1].reports).toMatchObject([
			{
				outcome: { kind: "unchanged", syncWarnings: [] },
				fixed: [{ code: "output.nothingEmitted" }],
			},
		]);
		expect(await fs.readFile("/repo/default.project.json")).toBe("{}");
	});

	it("should not check the compiled path again for the placeholders a rewrite makes there", async () => {
		await writeConfig("/repo/default.rogen.json", {
			compiledPath: "dist",
		});
		await fs.writeFile("/repo/src/A.luau", "");
		await fs.writeFile("/repo/dist/A.luau", "return 1");
		await start();

		await fs.writeFile("/repo/src/Pets/init.meta.json", "{}");
		await fs.writeFile("/repo/src/Pets/init.luau", "");
		await fs.writeFile("/repo/src/B.luau", "");
		await settle();
		await settle();

		expect(await fs.isDirectory("/repo/dist/Pets")).toBe(true);
		expect(await fs.isFile("/repo/dist/B.luau")).toBe(true);
		expect(updates.map(({ cause }) => cause.kind)).toEqual([
			"initial",
			"change",
		]);
	});

	it("should check the compiled path once, and not rewrite, for more compiled files than a burst", async () => {
		await writeConfig("/repo/default.rogen.json", {
			compiledPath: "dist",
		});
		await fs.writeFile("/repo/src/A.luau", "");
		await start();
		await fs.writeFile("/repo/default.project.json", "{}");

		await fs.writeFile("/repo/dist/A.luau", "return 1");
		for (let i = 1; i < 250; i++)
			await fs.writeFile(`/repo/dist/M${i}.luau`, "return 1");
		await settle();

		expect(updates.map(({ cause }) => cause)).toEqual([
			{ kind: "initial" },
			{ kind: "compiled", files: 250 },
		]);
		expect(await fs.readFile("/repo/default.project.json")).toBe("{}");
	});

	it("should check a compiled path inside another config's source path again, without rewriting either", async () => {
		await writeConfig("/repo/default.rogen.json", {
			sourcePaths: ["lib"],
			compiledPath: "src/out",
		});
		await fs.writeFile("/repo/lib/A.luau", "");
		await fs.createDirectory("/repo/arena");
		await writeConfig("/repo/arena/default.rogen.json", {
			sourcePaths: ["../src"],
		});
		await start([".", "arena"]);

		await fs.writeFile("/repo/src/out/A.luau", "return 1");
		await settle();

		expect(updates.at(-1)?.cause).toEqual({ kind: "compiled", files: 1 });
		expect(updates.at(-1)?.reports).toMatchObject([
			{
				outcome: { config: { file: "/repo/default.rogen.json" } },
				fixed: [{ code: "output.nothingEmitted" }],
			},
		]);
		expect(changeUpdates()).toEqual([]);
	});

	describe("a mounted path that vanishes and comes back", () => {
		const kinds = () =>
			updates
				.slice(1)
				.flatMap(({ cause, reports }) =>
					reports.map(
						({ outcome }) => `${cause.kind} ${outcome.kind}`
					)
				);
		const waitLong = () => jest.advanceTimersByTimeAsync(3000);
		const rewrites = () => {
			const written: string[] = [];
			const projectFile = toPosix(
				path.resolve("/repo/default.project.json")
			);
			store.add(
				fs.onDidMutateFile(({ path: file }) => {
					if (file === projectFile) written.push(file);
				})
			);
			return written;
		};

		describe("in a source path", () => {
			beforeEach(async () => {
				await fs.writeFile("/repo/src/Shop/Buy.luau", "");
				await fs.writeFile("/repo/src/Shop/Sell.luau", "");
			});

			it("should be written again though the project file stays the same", async () => {
				await start();

				await fs.delete("/repo/src/Shop", true);
				await fs.writeFile("/repo/src/Shop/Buy.luau", "");
				await fs.writeFile("/repo/src/Shop/Sell.luau", "");
				await settle();
				await settle();

				expect(kinds()).toEqual(["change wrote"]);
			});

			it("should be written again when more changes than a burst bring it back", async () => {
				await start();

				await fs.delete("/repo/src/Shop", true);
				for (let i = 0; i < 300; i++)
					await fs.writeFile(`/repo/src/Shop/M${i}.luau`, "");
				await settle();
				await settle();

				expect(kinds()).toEqual(["burst wrote", "burst unchanged"]);
			});

			it("should not be written again for files that come and go inside it", async () => {
				await start();

				await fs.delete("/repo/src/Shop/Buy.luau");
				await settle();
				await fs.writeFile("/repo/src/Shop/Buy.luau", "");
				await fs.writeFile("/repo/src/Shop/New.luau", "");
				await settle();

				expect(kinds()).toEqual([
					"change unchanged",
					"change unchanged",
				]);
			});

			it("should be written once when the project file dropped it in between", async () => {
				await start();
				const written = rewrites();

				await fs.delete("/repo/src/Shop", true);
				await settle();
				await fs.writeFile("/repo/src/Shop/Buy.luau", "");
				await settle();
				await fs.writeFile("/repo/src/Shop/Sell.luau", "");
				await settle();

				expect(kinds()).toEqual([
					"change wrote",
					"change wrote",
					"change unchanged",
				]);
				expect(written).toHaveLength(2);
			});
		});

		describe("in the compiled path", () => {
			beforeEach(async () => {
				await writeConfig("/repo/default.rogen.json", {
					compiledPath: "dist",
				});
				for (const root of ["src", "dist"])
					for (const file of ["Shop/Buy", "Shop/Sell", "Pets/Cat"])
						await fs.writeFile(`/repo/${root}/${file}.luau`, "");
			});

			it("should be written again once it is back, and not before", async () => {
				await start();
				const written = rewrites();

				await fs.delete("/repo/dist", true);
				await settle();
				expect(written).toEqual([]);
				expect(await fs.exists("/repo/dist")).toBe(false);

				for (const file of ["Shop/Buy", "Shop/Sell", "Pets/Cat"])
					await fs.writeFile(`/repo/dist/${file}.luau`, "");
				await settle();
				await settle();

				expect(written).toHaveLength(1);
				expect(kinds()).toEqual([
					"compiled unchanged",
					"compiled wrote",
				]);
				expect(updates.at(-1)?.reports[0].fixed).toMatchObject([
					{ code: "output.nothingEmitted" },
				]);
			});

			it("should be written again for each part that comes back, with no placeholder a compiler could trip over", async () => {
				await start();
				const written = rewrites();

				await fs.delete("/repo/dist", true);
				await fs.writeFile("/repo/dist/Shop/Buy.luau", "");
				await settle();
				await settle();
				expect(written).toHaveLength(1);
				expect(await fs.exists("/repo/dist/Pets")).toBe(false);

				await fs.writeFile("/repo/dist/Shop/Sell.luau", "");
				await settle();
				expect(written).toHaveLength(1);

				await fs.writeFile("/repo/dist/Pets/Cat.luau", "");
				await settle();
				expect(written).toHaveLength(2);
			});

			it("should be written again when a source change puts a placeholder there", async () => {
				await start();
				const written = rewrites();

				await fs.delete("/repo/dist", true);
				await fs.writeFile("/repo/src/Shop/New.luau", "");
				await settle();
				await settle();
				expect(await fs.isDirectory("/repo/dist/Shop")).toBe(true);
				await fs.writeFile("/repo/dist/Shop/New.luau", "");
				await settle();

				expect(written).toHaveLength(1);
			});

			it("should not be written again when the compiler writes over its files", async () => {
				await start();
				const written = rewrites();

				for (const file of ["Shop/Buy", "Shop/Sell", "Pets/Cat"])
					await fs.writeFile(`/repo/dist/${file}.luau`, "return 1");
				await fs.writeFile("/repo/dist/Shop/New.luau", "return 1");
				await settle();

				expect(written).toEqual([]);
			});

			it("should wait for a config that cannot be written", async () => {
				await start();
				await fs.writeFile("/repo/src/init.luau", "");
				await fs.writeFile("/repo/src/Hud.meta.json", "{}");
				await settle();
				expect(kinds()).toEqual(["change failed"]);

				await fs.delete("/repo/dist", true);
				await fs.writeFile("/repo/dist/Shop/Buy.luau", "");
				await settle();
				await waitLong();

				expect(kinds()).toEqual(["change failed"]);
			});
		});

		describe("outside the source paths", () => {
			const tree = (Packages: unknown) => ({
				$className: "DataModel",
				ReplicatedStorage: { Packages: { $path: Packages } },
			});

			beforeEach(async () => {
				await writeConfig("/repo/default.rogen.json", {
					tree: tree("Packages"),
				});
				await fs.writeFile("/repo/src/Shop/Buy.luau", "");
				await fs.writeFile("/repo/Packages/Promise.luau", "");
			});

			it("should be written again once it is back, and not before", async () => {
				await start();
				const written = rewrites();

				await fs.delete("/repo/Packages", true);
				await waitLong();
				expect(written).toEqual([]);
				expect(await fs.exists("/repo/Packages")).toBe(false);

				await fs.writeFile("/repo/Packages/Promise.luau", "");
				await waitLong();

				expect(written).toHaveLength(1);
				expect(kinds()).toEqual(["change wrote"]);
				expect(updates.at(-1)).toMatchObject({
					cause: { sourceFiles: 0, folders: 1 },
					changes: [
						{
							type: FileChangeType.ADDED,
							path: toPosix(path.resolve("/repo/Packages")),
						},
					],
				});
			});

			it("should be written again when another folder takes its place at once", async () => {
				await start();

				await fs.delete("/repo/Packages", true);
				await fs.writeFile("/repo/Packages/Promise.luau", "");
				await waitLong();

				expect(kinds()).toEqual(["change wrote"]);
			});

			it("should be written again by a source change that comes first, and then no more", async () => {
				await start();
				const written = rewrites();

				await fs.delete("/repo/Packages", true);
				await fs.writeFile("/repo/Packages/Promise.luau", "");
				await fs.writeFile("/repo/src/Shop/Sell.luau", "");
				await settle();
				expect(written).toHaveLength(1);
				await waitLong();

				expect(written).toHaveLength(1);
			});

			it("should not be written again for files that come and go inside it", async () => {
				await start();

				await fs.delete("/repo/Packages/Promise.luau");
				await waitLong();
				await fs.writeFile("/repo/Packages/Promise.luau", "");
				await fs.writeFile("/repo/Packages/Signal.luau", "");
				await waitLong();

				expect(kinds()).toEqual([]);
			});

			it("should be written once for mounts that come back one after the other, or while sources still change", async () => {
				const vendored = Array.from({ length: 6 }, (_, i) => `V${i}`);
				await writeConfig("/repo/default.rogen.json", {
					tree: {
						$className: "DataModel",
						Workspace: Object.fromEntries(
							vendored.map((name) => [
								name,
								{ $path: `vendor/${name}` },
							])
						),
					},
				});
				for (const name of vendored)
					await fs.writeFile(`/repo/vendor/${name}/A.luau`, "");
				await start();
				const written = rewrites();

				await fs.delete("/repo/vendor", true);
				for (const name of vendored) {
					await fs.writeFile(`/repo/vendor/${name}/A.luau`, "");
					await jest.advanceTimersByTimeAsync(450);
				}
				for (let i = 0; i < 10; i++) {
					await fs.writeFile("/repo/src/Shop/Buy.luau", `${i}`);
					await jest.advanceTimersByTimeAsync(450);
				}
				expect(written).toEqual([]);
				await waitLong();

				expect(written).toHaveLength(1);
				expect(updates.at(-1)?.cause).toMatchObject({ folders: 6 });
			});

			it("should be written again when it is a file that was gone, not one that was replaced", async () => {
				await writeConfig("/repo/default.rogen.json", {
					tree: tree("vendor/Thing.luau"),
				});
				await fs.writeFile("/repo/vendor/Thing.luau", "");
				await start();

				await fs.delete("/repo/vendor/Thing.luau");
				await fs.writeFile("/repo/vendor/Thing.luau", "return 1");
				await waitLong();
				expect(kinds()).toEqual([]);

				await fs.delete("/repo/vendor/Thing.luau");
				await waitLong();
				await fs.writeFile("/repo/vendor/Thing.luau", "return 1");
				await waitLong();

				expect(kinds()).toEqual(["change wrote"]);
				expect(updates.at(-1)?.cause).toMatchObject({
					sourceFiles: 1,
					folders: 0,
				});
			});

			it("should be written again when an optional one appears", async () => {
				await writeConfig("/repo/default.rogen.json", {
					tree: tree({ optional: "Vendor" }),
				});
				await start();

				await fs.writeFile("/repo/Vendor/A.luau", "");
				await waitLong();

				expect(kinds()).toEqual(["change wrote"]);
			});

			it("should be written again with no placeholder a compiler could trip over", async () => {
				await writeConfig("/repo/default.rogen.json", {
					compiledPath: "dist",
					tree: tree("Packages"),
				});
				await fs.writeFile("/repo/dist/Shop/Buy.luau", "");
				await start();

				await fs.delete("/repo/dist", true);
				await fs.delete("/repo/Packages", true);
				await fs.writeFile("/repo/Packages/Promise.luau", "");
				await waitLong();

				expect(kinds()).toContain("change wrote");
				expect(await fs.exists("/repo/dist")).toBe(false);
			});

			it("should be written again for each project file that mounts it", async () => {
				await writeConfig("/repo/lobby/default.rogen.json", {
					sourcePaths: ["../src"],
					tree: tree("../Packages"),
				});
				await start([".", "lobby"]);

				await fs.delete("/repo/Packages", true);
				await fs.writeFile("/repo/Packages/Promise.luau", "");
				await waitLong();

				expect(kinds()).toEqual(["change wrote", "change wrote"]);
				expect(updates.at(-1)?.cause).toMatchObject({ folders: 1 });
			});

			it("should leave a project file written by hand alone", async () => {
				await fs.delete("/repo/default.rogen.json");
				await write("/repo/default.project.json", {
					name: "Game",
					tree: tree("Packages"),
				});
				await start();
				const written = rewrites();

				await fs.delete("/repo/Packages", true);
				await fs.writeFile("/repo/Packages/Promise.luau", "");
				await waitLong();

				expect(kinds()).toEqual([]);
				expect(written).toEqual([]);
			});

			it("should not try again and again when the write fails", async () => {
				const rewrite = jest.spyOn(
					CoreWriteService.prototype,
					"rewrite"
				);
				await start();
				rewrite.mockClear();
				rewrite.mockRejectedValue(new Error("boom"));

				await fs.delete("/repo/Packages", true);
				await fs.writeFile("/repo/Packages/Promise.luau", "");
				await waitLong();

				expect(rewrite).toHaveBeenCalledTimes(1);
				expect(errors).toMatchObject([{ message: "boom" }]);
			});

			it("should look at no mount and leave no timer once it stops", async () => {
				const session = await start();
				const identityOf = jest.spyOn(watcher, "identityOf");
				await waitLong();
				expect(identityOf).toHaveBeenCalled();

				await session.stop();
				identityOf.mockClear();
				await waitLong();

				expect(identityOf).not.toHaveBeenCalled();
				expect(jest.getTimerCount()).toBe(0);
			});
		});

		describe("unseen by the watcher", () => {
			// chokidar can report the files of a folder that another replaced
			// as changed, and nothing about the folder.
			const reportFilesAsChanged = () => {
				const reporting = watcher as unknown as {
					fireChange(change: FileChange): void;
				};
				const report = reporting.fireChange.bind(watcher);
				jest.spyOn(reporting, "fireChange").mockImplementation(
					(change) => {
						if (
							change.type !== FileChangeType.DELETED &&
							change.fileType === FileType.File
						)
							report({ ...change, type: FileChangeType.UPDATED });
					}
				);
				return report;
			};
			const replaceShop = async (root: string) => {
				await fs.delete(`${root}/Shop`, true);
				for (const file of ["Buy", "Sell"])
					await fs.writeFile(`${root}/Shop/${file}.luau`, "return 1");
			};

			beforeEach(async () => {
				for (const root of ["src", "dist"])
					for (const file of ["Shop/Buy", "Shop/Sell", "Lone"])
						await fs.writeFile(`/repo/${root}/${file}.luau`, "");
			});

			it.each([
				["a source path", {}, "/repo/src"],
				["the compiled path", { compiledPath: "dist" }, "/repo/dist"],
			])(
				"should be written again, once, in %s",
				async (_name, fields, root) => {
					await writeConfig("/repo/default.rogen.json", fields);
					await start();
					const written = rewrites();
					reportFilesAsChanged();

					await replaceShop(root);
					await waitLong();

					expect(written).toHaveLength(1);
				}
			);

			it("should be written again once when the watcher reports the folder late", async () => {
				await start();
				const written = rewrites();
				const report = reportFilesAsChanged();

				await replaceShop("/repo/src");
				await jest.advanceTimersByTimeAsync(1000);
				for (const type of [
					FileChangeType.DELETED,
					FileChangeType.ADDED,
				])
					report({
						type,
						path: toPosix(path.resolve("/repo/src/Shop")),
						fileType: FileType.Directory,
					});
				await waitLong();

				expect(written).toHaveLength(1);
			});

			it("should not be written again for a file that a save replaced", async () => {
				await start();
				const written = rewrites();
				reportFilesAsChanged();

				for (let i = 0; i < 5; i++) {
					await fs.writeFile("/repo/src/Shop/Buy.luau", `${i}`);
					await fs.delete("/repo/src/Lone.luau");
					await jest.advanceTimersByTimeAsync(500);
					await fs.writeFile("/repo/src/Lone.luau", `return ${i}`);
					await jest.advanceTimersByTimeAsync(500);
				}
				await waitLong();

				expect(written).toEqual([]);
			});

			it("should not be looked at while nothing happens", async () => {
				await start();
				await waitLong();
				const identityOf = jest.spyOn(watcher, "identityOf");

				await waitLong();

				expect(identityOf).not.toHaveBeenCalled();
			});

			it("should be written again when it is a link whose target was deleted and made again", async () => {
				await fs.writeFile("/shared/Util.luau", "");
				await fs.createSymbolicLink("/shared", "/repo/src/Shared");
				await start();
				const written = rewrites();
				reportFilesAsChanged();

				await fs.writeFile("/shared/New.luau", "");
				await fs.delete("/shared", true);
				await waitLong();
				await fs.writeFile("/shared/Util.luau", "");
				await waitLong();

				expect(written).toHaveLength(1);
			});
		});
	});

	it("should say nothing when the compiled path changes and its warnings stay the same", async () => {
		await writeConfig("/repo/default.rogen.json", {
			compiledPath: "dist",
		});
		await fs.writeFile("/repo/src/A.luau", "");
		await fs.writeFile("/repo/dist/A.luau", "return 1");
		await start();

		await fs.writeFile("/repo/dist/A.luau", "return 2");
		await settle();

		expect(updates).toHaveLength(1);
	});

	it("should not rewrite for an update to a meta file the write never read", async () => {
		await fs.writeFile("/repo/src/Part.model.json", "{}");
		await fs.writeFile("/repo/src/Part.meta.json", "{}");
		await start();

		await fs.writeFile(
			"/repo/src/Part.meta.json",
			'{"attributes":{"a":1}}'
		);
		await settle();

		expect(updates).toHaveLength(1);
	});

	it.each([".meta.json", ".meta.jsonc"])(
		"should rewrite the project file when a %s file is added, which Rojo does not watch beside a file it mounts",
		async (suffix) => {
			await fs.writeFile("/repo/src/A.luau", "");
			await start();

			await fs.writeFile(`/repo/src/A${suffix}`, "{}");
			await settle();

			expect(updates).toHaveLength(2);
			expect(updates[1].reports[0].outcome.kind).toBe("wrote");
		}
	);

	it.each([".meta.json", ".meta.jsonc"])(
		"should rewrite the project file when a %s file is removed",
		async (suffix) => {
			await fs.writeFile("/repo/src/A.luau", "");
			await fs.writeFile(`/repo/src/A${suffix}`, "{}");
			await start();

			await fs.delete(`/repo/src/A${suffix}`);
			await settle();

			expect(updates).toHaveLength(2);
			expect(updates[1].reports[0].outcome.kind).toBe("wrote");
		}
	);

	it("should leave an unchanged project file alone when a source file is added", async () => {
		await fs.createDirectory("/repo/src/Combat");
		await fs.writeFile("/repo/src/Combat/Hit.luau", "");
		await start();

		await fs.writeFile("/repo/src/Combat/Miss.luau", "");
		await settle();

		expect(updates).toHaveLength(2);
		expect(updates[1].reports[0].outcome.kind).toBe("unchanged");
	});

	it("should not rewrite for an update to a source file, only for a new one", async () => {
		await fs.writeFile("/repo/src/A.luau", "");
		await start();

		await fs.writeFile("/repo/src/A.luau", "return 1");
		await settle();
		expect(updates).toHaveLength(1);

		await fs.writeFile("/repo/src/B.luau", "");
		await settle();
		expect(updates).toHaveLength(2);
	});

	it("should rewrite for an update to a folder's init.meta.json, which the write reads", async () => {
		await fs.createDirectory("/repo/src/Combat");
		await fs.writeFile("/repo/src/Combat/Hit.luau", "");
		await fs.writeFile("/repo/src/Combat/init.meta.json", "{}");
		await start();

		await fs.writeFile(
			"/repo/src/Combat/init.meta.json",
			'{"className":"Actor"}'
		);
		await settle();

		expect(updates).toHaveLength(2);
	});

	describe("a tsconfig the write reads", () => {
		const listed = async () =>
			Object.keys(
				JSON.parse(await fs.readFile("/repo/default.project.json")).tree
					.ReplicatedStorage
			);

		beforeEach(async () => {
			await write(
				"/repo/default.rogen.json",
				config({ compiledPath: "out", sourcePaths: ["src", "lib"] })
			);
			await fs.createDirectory("/repo/lib");
			await fs.writeFile("/repo/src/a.ts", "");
			await fs.writeFile("/repo/src/a.spec.ts", "");
			await write("/repo/tsconfig.json", {
				compilerOptions: { rootDir: ".", outDir: "out" },
				exclude: ["src/**/*.spec.ts"],
			});
		});

		it("should rewrite when it changes, though it lies outside the source paths", async () => {
			await start();
			expect(await listed()).not.toContain("a.spec");

			await write("/repo/tsconfig.json", {
				compilerOptions: { rootDir: ".", outDir: "out" },
			});
			await settle();

			expect(await listed()).toContain("a.spec");
		});

		it("should rewrite when it is deleted", async () => {
			await start();

			await fs.delete("/repo/tsconfig.json");
			await settle();

			expect(await listed()).toContain("a.spec");
		});
	});

	it("should rewrite for the fix to a folder meta that made the write fail", async () => {
		await fs.createDirectory("/repo/src/Combat");
		await fs.writeFile("/repo/src/Combat/Hit.luau", "");
		await fs.writeFile("/repo/src/Combat/init.meta.json", "{ broken");
		await start();
		expect(updates[0].reports[0].outcome.kind).toBe("failed");

		await fs.writeFile("/repo/src/Combat/init.meta.json", "{}");
		await settle();

		expect(updates).toHaveLength(2);
		expect(updates[1].reports[0].outcome.kind).toBe("wrote");
	});

	it("should report a config's errors again once it breaks again after a fix", async () => {
		await start();
		await fs.writeFile("/repo/default.rogen.json", "{ broken");
		await settle();
		await writeConfig("/repo/default.rogen.json", {});
		await settle();
		await fs.writeFile("/repo/default.rogen.json", "{ broken");
		await settle();

		const notices = updates.flatMap((update) => update.notices);
		expect(notices.map(({ kind }) => kind)).toEqual([
			"broken",
			"recovered",
			"broken",
		]);
		expect(notices[2]).toEqual(notices[0]);
	});

	it("should say a broken config loads again when the fix restores what was last written", async () => {
		await start();
		await fs.writeFile("/repo/default.rogen.json", "{ broken");
		await settle();

		await writeConfig("/repo/default.rogen.json", {});
		await settle();

		expect(updates.at(-1)?.notices).toEqual([
			{ kind: "recovered", file: "/repo/default.rogen.json" },
		]);
	});

	it("should not report a config's errors again while it stays broken the same way", async () => {
		await start();
		await fs.writeFile("/repo/default.rogen.json", "{ broken");
		await settle();
		await fs.writeFile("/repo/default.rogen.json", "{ broken");
		await settle();

		expect(updates.flatMap((update) => update.notices)).toHaveLength(1);
	});

	it("should run nothing new once it stops, and stop the watcher", async () => {
		const session = await start();
		const stop = jest.spyOn(watcher, "stop");

		await session.stop();
		await fs.writeFile("/repo/src/A.luau", "");
		await settle();

		expect(stop).toHaveBeenCalledTimes(1);
		expect(updates).toHaveLength(1);
		expect(errors).toEqual([]);
	});
	describe("watching", () => {
		const rootsOf = (paths: readonly string[]) =>
			paths.filter((watched) => !/\.rogen\.jsonc?$/.test(watched));

		it("should watch two configs that share a root through one watcher call and one directory", async () => {
			await write("/repo/source/default.rogen.json", sharing());
			const watch = jest.spyOn(watcher, "watch");

			await start([".", "source"]);

			expect(watch).toHaveBeenCalledTimes(1);
			const [paths] = watch.mock.calls[0];
			expect(rootsOf(paths)).toEqual(["/repo/src"]);
		});

		it("should answer with the failure when the watcher can't start", async () => {
			jest.spyOn(watcher, "watch").mockRejectedValue(new Error("boom"));
			selection = (await configService.select(["."])).unwrap();
			const indexService = new CoreIndexService(fs);
			const session = store.add(
				new CoreWatchSession(
					selection,
					WriteSet.of(selection).unwrap(),
					watcher,
					indexService,
					writeServiceOf(fs, indexService)
				)
			);

			const started = await session.start();

			expect(started.isErr() && started.error.message).toBe("boom");
		});

		it("should drop a root that lies inside another", async () => {
			await write(
				"/repo/lobby/default.rogen.json",
				config({ sourcePaths: ["../src/shared"] })
			);
			const watch = jest.spyOn(watcher, "watch");

			await start([".", "lobby"]);

			const [paths] = watch.mock.calls[0];
			expect(rootsOf(paths)).toEqual(["/repo/src"]);
		});

		it("should not watch the parent that two roots share", async () => {
			await write(
				"/repo/default.rogen.json",
				config({ sourcePaths: ["places/a", "places/b"] })
			);
			const watch = jest.spyOn(watcher, "watch");

			await start();

			const [paths] = watch.mock.calls[0];
			expect(rootsOf(paths)).toEqual([
				"/repo/places/a",
				"/repo/places/b",
			]);
		});

		it("should tell the watcher to skip each output file, and to watch the compiled path", async () => {
			await write(
				"/repo/default.rogen.json",
				config({ compiledPath: "out" })
			);
			const watch = jest.spyOn(watcher, "watch");

			await start();

			const [paths, options] = watch.mock.calls[0];
			expect(paths).toContainEqual("/repo/out");
			expect(options?.ignored).toEqual(
				expect.arrayContaining([
					"/repo/default.project.json",
					new OutputFile(path.resolve("/repo/default.project.json"))
						.stagingPattern,
				])
			);
			expect(options?.ignored).not.toContainEqual("/repo/out");
		});

		it("should tell the watcher that the write reports a folder it can't read in the source paths, but not in the compiled path", async () => {
			await write(
				"/repo/default.rogen.json",
				config({ compiledPath: "out" })
			);
			const watch = jest.spyOn(watcher, "watch");

			await start();

			const [, options] = watch.mock.calls[0];
			expect(options?.reportsUnreadable).toEqual(["/repo/src"]);
		});

		it("should emit one batch for one change to a root shared by two configs", async () => {
			await write("/repo/source/default.rogen.json", sharing());
			await start([".", "source"]);

			await fs.writeFile("/repo/src/A.luau", "");
			await settle();

			expect(changeUpdates()).toHaveLength(1);
		});

		it("should not rewrite off its own write to a watched root", async () => {
			await write(
				"/repo/src/default.rogen.json",
				config({ sourcePaths: ["."] })
			);
			await start(["src"]);

			await fs.writeFile("/repo/src/A.luau", "");
			await settle();

			expect(changeUpdates()).toHaveLength(1);
			expect(changeUpdates()[0].changes.map((c) => c.path)).toEqual([
				"/repo/src/A.luau",
			]);
		});
	});

	describe("source changes", () => {
		it("should add a new source file to the project file", async () => {
			await start();

			await fs.writeFile("/repo/src/A.luau", "");
			await settle();

			expect(await placed("default")).toEqual(["A"]);
		});

		it("should drop the removal of a source file from the project file", async () => {
			await fs.writeFile("/repo/src/A.luau", "");
			await start();

			await fs.delete("/repo/src/A.luau");
			await settle();

			expect(await placed("default")).toEqual([]);
		});

		it("should watch the src folder of a config without routes, and warn about the files nothing mounts", async () => {
			await write("/repo/default.rogen.json", {});
			await start();
			expect(updates[0].reports[0].outcome.warnings).toEqual([]);

			await fs.writeFile("/repo/src/A.luau", "");
			await settle();

			expect(updates.at(-1)?.reports[0].outcome.warnings).toMatchObject([
				{ code: "scan.unmountedSource", resource: "/repo/src" },
			]);
		});

		it("should not queue an update to a source file", async () => {
			await fs.writeFile("/repo/src/A.luau", "");
			await start();

			await fs.writeFile("/repo/src/A.luau", "-- edited");
			await settle();

			expect(changeUpdates()).toEqual([]);
		});

		it("should rewrite when a folder's meta changes, and keep the last output while it is invalid", async () => {
			await write(
				"/repo/default.rogen.json",
				config({ routes: { server: "ServerScriptService" } })
			);
			await fs.writeFile("/repo/src/Combat/server/Hit.luau", "");
			await write("/repo/src/Combat/init.meta.json", {
				className: "Actor",
			});
			const combatClass = async () =>
				JSON.parse(await fs.readFile("/repo/default.project.json")).tree
					.ServerScriptService.Combat.$className;
			await start();
			expect(await combatClass()).toBe("Actor");

			await write("/repo/src/Combat/init.meta.json", {
				className: "Configuration",
			});
			await settle();
			expect(await combatClass()).toBe("Configuration");

			await write("/repo/src/Combat/init.meta.json", "{ broken");
			await settle();
			expect(await combatClass()).toBe("Configuration");
			expect(updates.at(-1)?.reports[0].outcome.kind).toBe("failed");
		});

		it("should reach every config that claims the path, each once", async () => {
			await write("/repo/source/default.rogen.json", sharing());
			await start([".", "source"]);
			const rename = jest.spyOn(fs, "rename");

			await fs.writeFile("/repo/src/A.luau", "");
			await settle();

			expect(await placed("default")).toEqual(["A"]);
			expect(await placed("source")).toEqual(["A"]);
			expect(rename.mock.calls.map(([, to]) => to).sort()).toEqual([
				"/repo/default.project.json",
				"/repo/source/default.project.json",
			]);
		});

		it("should reach only the configs whose roots contain the path", async () => {
			await fs.createDirectory("/repo/lobby/src");
			await write("/repo/lobby/default.rogen.json", config());
			await start([".", "lobby"]);
			const rename = jest.spyOn(fs, "rename");

			await fs.writeFile("/repo/lobby/src/B.luau", "");
			await settle();

			expect(rename.mock.calls.map(([, to]) => to)).toEqual([
				"/repo/lobby/default.project.json",
			]);
		});

		it("should write the project file again, though its bytes match, for the first write after one that did not happen", async () => {
			await fs.createDirectory("/repo/src/Combat");
			await fs.writeFile("/repo/src/Combat/init.meta.json", "{}");
			await fs.writeFile("/repo/src/Combat/Hit.luau", "");
			await start();
			await fs.writeFile("/repo/src/Combat/init.meta.json", "{ broken");
			await settle();
			expect(updates.at(-1)?.reports[0].outcome.kind).toBe("failed");
			const rename = jest.spyOn(fs, "rename");

			await fs.writeFile("/repo/src/Combat/init.meta.json", "{}");
			await settle();
			expect(updates.at(-1)?.reports[0].outcome.kind).toBe("wrote");
			expect(rename).toHaveBeenCalledTimes(1);
		});

		it("should not rewrite a project file whose bytes would not change", async () => {
			await start();
			const rename = jest.spyOn(fs, "rename");
			const readFile = jest.spyOn(fs, "readFile");

			await write(
				"/repo/default.rogen.json",
				config({
					routes: {
						"*": "ReplicatedStorage",
						server: "ServerScriptService",
					},
				})
			);
			await settle();

			expect(readFile).toHaveBeenCalledWith("/repo/default.project.json");
			expect(rename).not.toHaveBeenCalled();
		});

		it("should rewrite one config while another is still writing", async () => {
			await write("/repo/source/default.rogen.json", sharing());
			await start([".", "source"]);
			const gate = new DeferredPromise<void>();
			const writeFile = fs.writeFile.bind(fs);
			jest.spyOn(fs, "writeFile").mockImplementation(
				async (file, content) => {
					if (isDefaultStaging(file)) await gate.p;
					return writeFile(file, content);
				}
			);

			await fs.writeFile("/repo/src/A.luau", "");
			await settle();

			expect(await placed("source")).toEqual(["A"]);
			expect(await placed("default")).toEqual([]);

			gate.complete();
			await settle();

			expect(await placed("default")).toEqual(["A"]);
		});

		it("should not overlap two rewrites of one config", async () => {
			await start();
			const gate = new DeferredPromise<void>();
			const writeFile = fs.writeFile.bind(fs);
			const staged = jest.fn();
			jest.spyOn(fs, "writeFile").mockImplementation(
				async (file, content) => {
					if (isDefaultStaging(file)) {
						staged();
						await gate.p;
					}
					return writeFile(file, content);
				}
			);

			await fs.writeFile("/repo/src/A.luau", "");
			await settle();
			await fs.writeFile("/repo/src/B.luau", "");
			await settle();

			expect(staged).toHaveBeenCalledTimes(1);

			gate.complete();
			await settle();

			expect(staged).toHaveBeenCalledTimes(2);
			expect(await placed("default")).toEqual(["A", "B"]);
		});
	});

	describe("starting", () => {
		const gatedIndex = () => {
			const indexService = new CoreIndexService(fs);
			const listGate = new DeferredPromise<void>();
			const updateGate = new DeferredPromise<void>();
			const list = indexService.list.bind(indexService);
			const update = indexService.update.bind(indexService);
			const listing = jest.fn();
			jest.spyOn(indexService, "list").mockImplementationOnce(
				async (roots) => {
					listing();
					await listGate.p;
					return list(roots);
				}
			);
			jest.spyOn(indexService, "update").mockImplementationOnce(
				async (previous, changes) => {
					await updateGate.p;
					return update(previous, changes);
				}
			);
			return { indexService, listGate, updateGate, listing };
		};

		const startListing = async (gated: ReturnType<typeof gatedIndex>) => {
			await fs.writeFile("/repo/src/A.luau", "");
			await fs.writeFile("/repo/src/B.luau", "");
			const session = await create(["."], gated.indexService);
			const started = session.start();
			while (gated.listing.mock.calls.length === 0)
				await jest.advanceTimersByTimeAsync(0);
			await fs.writeFile("/repo/src/C.luau", "");
			await settle();
			return { started };
		};

		it("should announce the initial round before a change saved while listing, and write the whole tree", async () => {
			const gated = gatedIndex();
			const { started } = await startListing(gated);

			gated.listGate.complete();
			gated.updateGate.complete();
			expect((await started).isOk()).toBe(true);
			await settle();

			expect(updates.map(({ cause }) => cause.kind)).toEqual([
				"initial",
				"change",
			]);
			expect(await placed("default")).toEqual(["A", "B", "C"]);
		});

		it("should keep the full listing when a change saved while listing ends after it", async () => {
			const gated = gatedIndex();
			const { started } = await startListing(gated);

			gated.listGate.complete();
			await settle();
			gated.updateGate.complete();
			await started;
			await settle();

			expect(await placed("default")).toEqual(["A", "B", "C"]);
			expect(errors).toEqual([]);
		});

		it("should rewrite for an update saved while listing to a file the write reads", async () => {
			await fs.createDirectory("/repo/src/Combat");
			await fs.writeFile("/repo/src/Combat/Hit.luau", "");
			await fs.writeFile("/repo/src/Combat/init.meta.json", "{}");
			const gated = gatedIndex();
			const session = await create(["."], gated.indexService);
			const started = session.start();
			while (gated.listing.mock.calls.length === 0)
				await jest.advanceTimersByTimeAsync(0);
			await fs.writeFile(
				"/repo/src/Combat/init.meta.json",
				'{"className":"Actor"}'
			);
			await settle();

			gated.listGate.complete();
			gated.updateGate.complete();
			await started;
			await settle();

			expect(updates.map(({ cause }) => cause.kind)).toEqual([
				"initial",
				"change",
			]);
		});

		it("should write nothing when it stops while listing", async () => {
			await fs.writeFile("/repo/src/A.luau", "");
			const gated = gatedIndex();
			const session = await create(["."], gated.indexService);
			const started = session.start();
			while (gated.listing.mock.calls.length === 0)
				await jest.advanceTimersByTimeAsync(0);

			const stopped = session.stop();
			gated.listGate.complete();
			await started;
			await stopped;
			await fs.writeFile("/repo/src/B.luau", "");
			await settle();

			expect(updates).toEqual([]);
			expect(await fs.exists("/repo/default.project.json")).toBe(false);
		});
	});

	describe("linked directories", () => {
		const projectFile = () => fs.readFile("/repo/default.project.json");

		it("should add a linked directory to the project file", async () => {
			await fs.writeFile("/shared/Util.luau", "");
			await start();

			await fs.createSymbolicLink("/shared", "/repo/src/Shared");
			await settle();

			expect(await placed("default")).toEqual(["Shared"]);
		});

		it("should drop a removed link from the project file", async () => {
			await fs.writeFile("/shared/Util.luau", "");
			await fs.createSymbolicLink("/shared", "/repo/src/Shared");
			await start();
			expect(await placed("default")).toEqual(["Shared"]);

			await fs.delete("/repo/src/Shared", true);
			await settle();

			expect(await placed("default")).toEqual([]);
			expect(await fs.exists("/shared/Util.luau")).toBe(true);
		});

		it("should rewrite when a file is added inside a target outside every source path", async () => {
			await write(
				"/repo/default.rogen.json",
				config({
					routes: {
						server: "ServerScriptService",
						"*": "ReplicatedStorage",
					},
				})
			);
			await fs.writeFile("/shared/Util.luau", "");
			await fs.createSymbolicLink("/shared", "/repo/src/Shared");
			await start();
			expect(await projectFile()).not.toContain("ServerScriptService");

			await fs.writeFile("/shared/Save.server.luau", "");
			await settle();

			expect(await projectFile()).toContain("ServerScriptService");
		});

		it("should rewrite when a file is removed inside a target outside every source path", async () => {
			await write(
				"/repo/default.rogen.json",
				config({
					routes: {
						server: "ServerScriptService",
						"*": "ReplicatedStorage",
					},
				})
			);
			await fs.writeFile("/shared/Save.server.luau", "");
			await fs.createSymbolicLink("/shared", "/repo/src/Shared");
			await start();
			expect(await projectFile()).toContain("ServerScriptService");

			await fs.delete("/shared/Save.server.luau");
			await settle();

			expect(await projectFile()).not.toContain("ServerScriptService");
		});
	});

	describe("hot reload", () => {
		it("should reload when a config changes", async () => {
			await start();
			const reload = jest.spyOn(selection, "reload");

			await write(
				"/repo/default.rogen.json",
				config({ globIgnorePaths: ["nothing/**"] })
			);
			await settle();

			expect(reload).toHaveBeenCalledWith(["/repo/default.rogen.json"]);
		});

		it("should not reload when an unrelated config changes", async () => {
			await write("/repo/other/default.rogen.json", config());
			await start();
			const reload = jest.spyOn(selection, "reload");

			await write(
				"/repo/other/default.rogen.json",
				config({ globIgnorePaths: ["x"] })
			);
			await settle();

			expect(reload).not.toHaveBeenCalled();
		});

		it("should watch again when a reload adds a root", async () => {
			await fs.createDirectory("/repo/lib");
			await start();
			const watch = jest.spyOn(watcher, "watch");

			await write(
				"/repo/default.rogen.json",
				config({ sourcePaths: ["lib"] })
			);
			await settle();
			await fs.writeFile("/repo/lib/L.luau", "");
			await settle();

			expect(watch).toHaveBeenCalledTimes(1);
			expect(await placed("default")).toEqual(["L"]);
		});

		it("should pick up a config edited while the watcher restarted", async () => {
			await fs.createDirectory("/repo/lib");
			await fs.createDirectory("/repo/lib2");
			await fs.writeFile("/repo/lib2/L2.luau", "");
			await start();
			const watch = watcher.watch.bind(watcher);
			jest.spyOn(watcher, "watch").mockImplementationOnce(
				async (requests, options) => {
					await write(
						"/repo/default.rogen.json",
						config({ sourcePaths: ["lib2"] })
					);
					return watch(requests, options);
				}
			);

			await write(
				"/repo/default.rogen.json",
				config({ sourcePaths: ["lib"] })
			);
			await settle();

			expect(await placed("default")).toEqual(["L2"]);
		});

		it("should keep writing from the last valid config when one goes invalid", async () => {
			await write("/repo/prod/default.rogen.json", sharing());
			await start([".", "prod"]);

			await write("/repo/prod/default.rogen.json", "{ broken");
			await settle();
			await fs.writeFile("/repo/src/A.luau", "");
			await settle();

			expect(await placed("default")).toEqual(["A"]);
			expect(await placed("prod")).toEqual(["A"]);
		});

		it("should write from a config again once it is valid", async () => {
			await start();
			await write("/repo/default.rogen.json", "{ broken");
			await settle();

			await write(
				"/repo/default.rogen.json",
				config({ sourcePaths: ["lib"] })
			);
			await fs.createDirectory("/repo/lib");
			await fs.writeFile("/repo/lib/L.luau", "");
			await settle();

			expect(await placed("default")).toEqual(["L"]);
		});
	});

	describe("bursts", () => {
		const manyFiles = async (folder: string, count: number) => {
			for (let i = 0; i < count; i++)
				await fs.writeFile(`/repo/${folder}/M${i}.luau`, "");
		};

		it("should list the source paths again after more changes than a burst, and write every file", async () => {
			await start();
			const list = jest.spyOn(CoreIndexService.prototype, "list");

			await manyFiles("src", 201);
			await settle();

			expect(updates.map(({ cause }) => cause)).toEqual([
				{ kind: "initial" },
				{ kind: "burst", dropped: 201, threshold: 200, ended: false },
			]);
			expect(list).toHaveBeenCalled();
			expect(await placed("default")).toHaveLength(201);
		});

		it("should watch again, not list on top, when a config changed within a burst moves its source path", async () => {
			await fs.createDirectory("/repo/lib");
			await fs.writeFile("/repo/lib/L.luau", "");
			await start();
			const watch = jest.spyOn(watcher, "watch");
			const list = jest.spyOn(CoreIndexService.prototype, "list");

			await write(
				"/repo/default.rogen.json",
				config({ sourcePaths: ["lib"] })
			);
			await manyFiles("src", 200);
			await settle();

			expect(watch).toHaveBeenCalledTimes(1);
			expect(list).toHaveBeenCalledTimes(1);
			expect(await placed("default")).toEqual(["L"]);
		});
	});

	it("should not write a config removed while a change to it waited for an earlier write", async () => {
		await start([]);
		const gate = new DeferredPromise<void>();
		const writeFile = fs.writeFile.bind(fs);
		const staged = jest.fn();
		jest.spyOn(fs, "writeFile").mockImplementation(
			async (file, content) => {
				if (isDefaultStaging(file)) {
					staged();
					await gate.p;
				}
				return writeFile(file, content);
			}
		);

		await fs.writeFile("/repo/src/A.luau", "");
		await settle();
		await fs.writeFile("/repo/src/B.luau", "");
		await settle();
		await fs.delete("/repo/default.rogen.json");
		await settle();
		gate.complete();
		await settle();

		expect(staged).toHaveBeenCalledTimes(1);
		expect(await placed("default")).toEqual(["A"]);
		expect(errors).toEqual([]);
	});

	it("should not check the compiled path of a config whose first write threw", async () => {
		await writeConfig("/repo/default.rogen.json", {
			compiledPath: "dist",
		});
		jest.spyOn(CoreWriteService.prototype, "rewrite").mockRejectedValueOnce(
			new Error("disk on fire")
		);
		const recheck = jest.spyOn(CoreWriteService.prototype, "recheck");
		await start();

		await fs.writeFile("/repo/dist/A.luau", "return 1");
		await settle();

		expect(errors.map(({ message }) => message)).toEqual(["disk on fire"]);
		expect(recheck).not.toHaveBeenCalled();
		expect(updates).toEqual([]);
	});
});
