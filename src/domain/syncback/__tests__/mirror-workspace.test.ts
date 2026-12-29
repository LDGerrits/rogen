import path from "path";
import { jest } from "@jest/globals";
import { err, ResultError } from "../../../base/result.js";
import { toPosix } from "../../../base/path.js";
import { errorDiagnostic } from "../../../platform/diagnostics/diagnostic.js";
import { DiagnosticsError } from "../../../platform/diagnostics/diagnostics-error.js";
import { MockEnvironmentService } from "../../../platform/environment/__tests__/mock-environment-service.js";
import { fileSystemError } from "../../../platform/file-system/file-system-service.js";
import { MemoryFileSystemService } from "../../../platform/file-system/memory-file-system-service.js";
import { MockLifecycleService } from "../../../platform/lifecycle/__tests__/mock-lifecycle-service.js";
import { MockProcessService } from "../../../platform/process/__tests__/mock-process-service.js";
import {
	MockConfigService,
	brokenEntry,
	mockEntry,
	selectionOf,
} from "../../config/__tests__/mock-config-service.js";
import { ResolvedConfig } from "../../config/resolved-config.js";
import {
	abs,
	configOf,
	writeFiles,
	writeServiceOf,
} from "../../write/__tests__/fixtures.js";
import { WriteService } from "../../write/write-service.js";
import { SyncbackOutcome } from "../syncback.js";
import { FakeRojo } from "./fake-rojo.js";
import { ROUTES } from "./layout-fixtures.js";
import { syncbackServiceOf, workspaceOpenerOf } from "./syncback-of.js";

describe("MirrorWorkspace", () => {
	let fs: MemoryFileSystemService;
	let configs: MockConfigService;
	let writeService: WriteService;
	let rojo: FakeRojo;

	const fakes = () => ({
		configService: configs,
		fileSystemService: fs,
		writeService,
		rojoService: rojo,
		environmentService: new MockEnvironmentService("/repo"),
		processService: new MockProcessService(),
		lifecycleService: new MockLifecycleService(),
	});

	const requestOf = (config: ResolvedConfig) => ({
		selection: selectionOf(config),
		project: config,
		input: "game.rbxl",
		cwd: "/repo",
	});

	const prepared = async (
		files: readonly string[],
		spec: Parameters<typeof configOf>[0] = {}
	): Promise<ResolvedConfig> => {
		await writeFiles(fs, ...files);
		const config = configOf({ routes: ROUTES, ...spec });
		await writeService.write(selectionOf(config));
		return config;
	};

	const syncback = async (config: ResolvedConfig): Promise<SyncbackOutcome> =>
		(
			await syncbackServiceOf(fakes()).run(selectionOf(config), {
				input: "game.rbxl",
				cwd: "/repo",
				mode: "dryRun",
			})
		).outcome;

	const failureOf = (outcome: SyncbackOutcome): Error => {
		if (outcome.kind !== "failed")
			throw new Error(`syncback ended ${outcome.kind}`);
		return outcome.error;
	};

	const mirror = (...instancePath: string[]) =>
		abs(".rogen-syncback/mirror", ...instancePath);

	beforeEach(() => {
		fs = new MemoryFileSystemService();
		configs = new MockConfigService([]);
		writeService = writeServiceOf(fs);
		rojo = new FakeRojo();
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	it("should say when the project does not build", async () => {
		const opened = await workspaceOpenerOf(fakes()).open(
			requestOf(configOf({ routes: ROUTES }))
		);

		expect((opened as ResultError<Error>).error.message).toBe(
			"repo does not build, so there is no project file to read; run 'rogen write' to see why."
		);
	});

	it("should pass on why the projects could not be located", async () => {
		const failure = new DiagnosticsError([
			errorDiagnostic("rojo.failed", { resource: "/repo" }, "no"),
		]);
		jest.spyOn(writeService, "locate").mockResolvedValue(err(failure));

		const opened = await workspaceOpenerOf(fakes()).open(
			requestOf(configOf({ routes: ROUTES }))
		);

		expect((opened as ResultError<Error>).error).toBe(failure);
	});

	it("should fail when the project Rojo is to run on is not among the configs", async () => {
		const config = await prepared([]);
		const other = configOf({
			routes: ROUTES,
			file: abs("other.rogen.json"),
		});

		const opened = await workspaceOpenerOf(fakes()).open({
			...requestOf(config),
			project: other,
		});

		expect((opened as ResultError<Error>).error.message).toBe(
			`${other.label} was not found among the projects.`
		);
	});

	it("should fail a syncback whose workspace can't open", async () => {
		const config = await prepared(["src/Combat/Server/Combat.luau"]);
		const failure = new DiagnosticsError([
			errorDiagnostic("rojo.failed", { resource: "/repo" }, "no"),
		]);
		jest.spyOn(writeService, "locate").mockResolvedValue(err(failure));

		expect(failureOf(await syncback(config))).toBe(failure);
	});

	it.each([
		[
			"src/Inventory/Bag@Server.luau",
			"src/Inventory/bag@Server.luau",
			"differ only in letter case",
		],
		[
			"src/Inventory/Mass@Server.luau",
			"src/Inventory/Maß@Server.luau",
			"macOS takes for one name",
		],
	])(
		"should refuse %s beside %s, whose instances %s",
		async (first, second) => {
			const config = await prepared([first, second]);

			const opened = await workspaceOpenerOf(fakes()).open(
				requestOf(config)
			);

			expect((opened as ResultError<Error>).error.message).toBe(
				`${abs(first)} and ${abs(second)} make instances whose names are the same on a system that ignores letter case, so syncback can't tell them apart there. Rename one of them, then run syncback again.`
			);
		}
	);

	it("should take its own source path as the one no other config of the folder reads, skipping a config that never loaded", async () => {
		const config = await prepared(
			["shared/Lib/Shared/A.luau", "game/Combat/Server/B.luau"],
			{ sourcePaths: [abs("shared"), abs("game")] }
		);
		configs.entries = [
			mockEntry({}, config.file),
			brokenEntry([], abs("broken.rogen.json")),
			mockEntry(
				{ sourcePaths: [abs("shared")] },
				abs("lobby.rogen.json")
			),
		];

		const opened = (
			await workspaceOpenerOf(fakes()).open(requestOf(config))
		).unwrap();

		expect(opened.layout.ownSourcePath).toBe(toPosix(abs("game")));
	});

	it("should copy a nested project the tree mounts, and one it names that is missing", async () => {
		await fs.writeFile(
			abs("vendor/kit.project.json"),
			JSON.stringify({
				tree: {
					Gone: { $path: "gone.project.json" },
					Lib: { $path: "lib" },
				},
			})
		);
		await writeFiles(fs, "vendor/lib/A.luau");
		const config = await prepared(["src/Combat/Server/Combat.luau"], {
			project: {
				tree: {
					$className: "DataModel",
					ReplicatedStorage: {
						Kit: { $path: "vendor/kit.project.json" },
					},
				},
			},
		});
		let copied: string[] = [];
		rojo.say = async () => {
			copied = (await fs.readDirectory(mirror("~kept", "0"))).map(
				([name]) => name
			);
			return [];
		};

		await syncback(config);

		expect(copied).toEqual(["kit.project.json", "lib"]);
	});

	it("should fail when it can't tell whether a file of the project changed while Rojo ran", async () => {
		const config = await prepared(["src/Combat/Server/Combat.luau"]);
		const refused = fileSystemError("EACCES", "permission denied");
		rojo.say = async () => {
			const lastModified = fs.lastModified.bind(fs);
			jest.spyOn(fs, "lastModified").mockImplementation(async (file) => {
				if (file === abs("src/Combat/Server/Combat.luau"))
					throw refused;
				return lastModified(file);
			});
			return [];
		};

		expect(failureOf(await syncback(config)).message).toBe(
			"Syncback could not finish: permission denied. Close whatever holds it, or fix its permissions, then run syncback again."
		);
	});

	it.each([
		[
			"EBUSY",
			"resource busy or locked",
			"Close whatever holds it, or fix its permissions, then run syncback again.",
		],
		[
			"ENOSPC",
			"no space left on device",
			"Free some space on the disk, then run syncback again.",
		],
		["EIO", "i/o error", "Run syncback again."],
	] as const)(
		"should name the file it can't copy, when it fails with %s",
		async (code, reason, hint) => {
			const config = await prepared(["src/Combat/Server/Combat.luau"]);
			const copyFile = fs.copyFile.bind(fs);
			jest.spyOn(fs, "copyFile").mockImplementation(async (from, to) => {
				if (from === abs("src/Combat/Server/Combat.luau"))
					throw Object.assign(
						new Error(`${code}: ${reason}, copyfile '${from}'`),
						{ code }
					);
				return copyFile(from, to);
			});

			expect(failureOf(await syncback(config)).message).toBe(
				`Syncback could not finish: ${abs("src/Combat/Server/Combat.luau")}: ${reason}. ${hint}`
			);
		}
	);

	describe("with a folder the tree mounts", () => {
		const mountingKit = async () => {
			await writeFiles(fs, "vendor/kit/A.luau");
			return prepared(["src/Combat/Server/Combat.luau"], {
				project: {
					tree: {
						$className: "DataModel",
						ReplicatedStorage: { Kit: { $path: "vendor/kit" } },
					},
				},
			});
		};

		const listingFails = (failure: Error) => {
			const readDirectory = fs.readDirectory.bind(fs);
			jest.spyOn(fs, "readDirectory").mockImplementation(
				async (folder) => {
					if (
						folder === abs("vendor/kit") &&
						(await fs.exists(mirror()))
					)
						throw failure;
					return readDirectory(folder);
				}
			);
		};

		it("should fail when the folder can't be listed for its copy", async () => {
			const config = await mountingKit();
			listingFails(fileSystemError("EACCES", "permission denied"));

			expect(failureOf(await syncback(config)).message).toBe(
				"Syncback could not finish: permission denied. Close whatever holds it, or fix its permissions, then run syncback again."
			);
		});

		it("should copy nothing of the folder when it is gone by the time it copies", async () => {
			const config = await mountingKit();
			listingFails(fileSystemError("ENOENT", "no such file"));
			let copied: string[] | undefined;
			rojo.say = async () => {
				copied = (
					await fs.readDirectory(mirror("ReplicatedStorage", "Kit"))
				).map(([name]) => name);
				return [];
			};

			expect((await syncback(config)).kind).toBe("planned");
			expect(copied).toEqual([]);
		});
	});

	describe("with a node of the config's tree that holds no file", () => {
		const treeOf = (node: object) =>
			prepared(["src/Combat/Server/Combat.luau"], {
				project: {
					tree: {
						$className: "DataModel",
						Workspace: { Map: node },
					},
				},
			});

		it("should refuse the node when Rojo removes its folder from the mirror", async () => {
			const config = await treeOf({ $className: "Folder" });
			rojo.say = async () => [
				`Removing ${".rogen-syncback/mirror/Workspace/Map"}`,
			];

			const outcome = await syncback(config);

			expect(failureOf(outcome)).toMatchObject({
				diagnostics: [
					{
						code: "syncback.removedFromProjectFile",
						message:
							"Workspace/Map is gone from the place, but the tree of the config defines it. Remove its node from the tree, then run syncback again.",
					},
				],
			});
		});

		it("should name the whole instance path of a nested node Rojo removes", async () => {
			const config = await treeOf({
				$className: "Folder",
				Zone: {
					$className: "Folder",
					Deep: { $className: "Folder" },
				},
			});
			rojo.say = async () => [
				`Removing ${".rogen-syncback/mirror/Workspace/Map/Zone/Deep"}`,
			];

			const outcome = await syncback(config);

			expect(failureOf(outcome)).toMatchObject({
				diagnostics: [
					{
						message: expect.stringMatching(
							/^Workspace\/Map\/Zone\/Deep is gone from the place/
						),
					},
				],
			});
		});

		it.each([
			["a folder of empty folders", "ReplicatedStorage/Shared/Shop"],
			["one inside it", "ReplicatedStorage/Shared/Shop/Models"],
		])(
			"should plan the run when Rojo removes %s, which no node of the tree makes",
			async (_, removed) => {
				const config = await prepared([
					"src/Combat/Server/Combat.luau",
				]);
				await fs.writeFile(
					abs("src/Shop/Shared/Models/Trees/.gitkeep"),
					""
				);
				rojo.say = async () => [
					`Removing .rogen-syncback/mirror/${removed}`,
				];

				expect((await syncback(config)).kind).toBe("planned");
			}
		);

		it("should plan the run when Rojo leaves the folder", async () => {
			const config = await treeOf({ $className: "Folder" });
			rojo.say = async () => [];

			expect((await syncback(config)).kind).toBe("planned");
		});
	});

	describe("with an instance whose name Rojo can't write as files", () => {
		const root = ".rogen-syncback/mirror/ServerScriptService/Inventory";

		it.each([
			[
				"..",
				[`${root}/../Escaped`, `${root}/../Escaped/Bag.luau`],
				"ServerScriptService/Inventory/../Escaped",
			],
			[
				".",
				[`${root}/./Bag.luau`],
				"ServerScriptService/Inventory/./Bag.luau",
			],
			[
				"a backslash",
				[`${root}/a\\b/Bag.luau`],
				"ServerScriptService/Inventory/a\\b/Bag.luau",
			],
			[
				"a slash",
				[`${root}/a/b`, `${root}/a/b/Bag.luau`],
				"ServerScriptService/Inventory/a/b",
			],
			[
				"no name, as a script",
				[`${root}/.luau`],
				"ServerScriptService/Inventory/.luau",
			],
			[
				"no name, as a script with a run context",
				[`${root}/.server.luau`],
				"ServerScriptService/Inventory/.server.luau",
			],
		])(
			"should write nothing for a name with %s",
			async (_, files, written) => {
				const config = await prepared([
					"src/Inventory/Bag@Server.luau",
				]);
				rojo.say = async () => files.map((file) => `Writing ${file}`);

				const outcome = await syncback(config);

				expect(failureOf(outcome).message).toBe(
					`${abs("default.rogen.json")} - error: an instance has a name no file can have, so Rojo would write ${written}. Rename it in Studio, then run syncback again. (syncback.unwritableName)`
				);
				expect(failureOf(outcome)).toMatchObject({
					kind: "project",
					diagnostics: [{ code: "syncback.unwritableName" }],
				});
				expect(await fs.exists(abs("src/Inventory"))).toBe(true);
			}
		);

		it("should write nothing for a name with no name, as a file of a sync rule", async () => {
			const config = await prepared(["src/Inventory/Bag@Server.luau"], {
				project: {
					syncRules: [
						{
							pattern: "*.lang",
							use: "moduleScript",
							suffix: ".lang",
						},
					],
					tree: { $className: "DataModel" },
				},
			});
			rojo.say = async () => [`Writing ${root}/.lang`];

			const outcome = await syncback(config);

			expect(failureOf(outcome)).toMatchObject({
				diagnostics: [{ code: "syncback.unwritableName" }],
			});
		});

		it.each([
			[
				"Instance has children with duplicate name (case may not exactly match):",
				["S, T.", "It will instead be synced back as a Rbxm."],
				"ServerScriptService/Inventory holds instances that share a name: S, T. Rename one",
			],
			[
				"Instance has children with duplicate name (case may not exactly match):",
				["S.", "It will instead be synced back as a Rbxm."],
				"ServerScriptService/Inventory holds two instances named S. Rename one",
			],
			[
				"name 'a:b' is not legal to write to the file system.",
				["It will instead be synced back as a Rbxm."],
				"ServerScriptService/Inventory holds an instance named a:b, a name no file can have. Rename it",
			],
		])(
			"should name the children Rojo can't write as files: %s",
			async (why, details, message) => {
				const config = await prepared([
					"src/Inventory/Bag@Server.luau",
				]);
				rojo.say = async () => [
					{
						severity: "warning",
						text: `Could not syncback ServerScriptService/Inventory as a Directory because: ${why}`,
						details,
					},
					`Writing ${root}.rbxm`,
				];

				const outcome = await syncback(config);

				expect(failureOf(outcome).message).toBe(
					`${abs("default.rogen.json")} - error: ${message} in Studio, then run syncback again. (syncback.unwritableName)`
				);
			}
		);

		it("should say it plainly when Rojo's warning doesn't name the children", async () => {
			const config = await prepared(["src/Inventory/Bag@Server.luau"]);
			rojo.say = async () => [
				{
					severity: "warning",
					text: "Could not syncback ServerScriptService/Inventory as a Directory because: Instance has children with duplicate name (case may not exactly match):",
				},
				`Writing ${root}.rbxm`,
			];

			const outcome = await syncback(config);

			expect(failureOf(outcome).message).toBe(
				`${abs("default.rogen.json")} - error: ServerScriptService/Inventory holds instances that share a name, or one with a name no file can have. Rename them in Studio, then run syncback again. (syncback.unwritableName)`
			);
		});

		it.each(["rbxm", "rbxmx"])(
			"should write nothing when Rojo would write a folder of the project as a .%s model",
			async (extension) => {
				const config = await prepared([
					"src/Inventory/Bag@Server.luau",
				]);
				const model = `${root}.${extension}`;
				rojo.say = async () => [`Writing ${model}`];

				const outcome = await syncback(config);

				expect(failureOf(outcome).message).toBe(
					`${abs("default.rogen.json")} - error: ServerScriptService/Inventory holds instances that share a name, or one with a name no file can have. Rename them in Studio, then run syncback again. (syncback.unwritableName)`
				);
			}
		);

		describe("that macOS takes for the name of another", () => {
			const reason =
				"macOS takes ServerScriptService/Inventory/Mass and ServerScriptService/Inventory/Maß for one name, so they can't both have a file. Rename one in Studio, then run syncback again.";

			it("should write nothing when the place holds both", async () => {
				const config = await prepared([
					"src/Inventory/Bag@Server.luau",
				]);
				rojo.say = async () => [
					`Writing ${root}/Maß/Bag.luau`,
					`Writing ${root}/Maß`,
					`Writing ${root}/Mass/Bag.luau`,
					`Writing ${root}/Mass`,
				];

				expect(failureOf(await syncback(config))).toMatchObject({
					diagnostics: [
						{ code: "syncback.unwritableName", message: reason },
					],
				});
			});

			it("should not speak of two instances when the other is gone from the place", async () => {
				const config = await prepared([
					"src/Inventory/Maß@Server.luau",
					"src/Inventory/Bag@Server.luau",
				]);
				const exists = fs.exists.bind(fs);
				jest.spyOn(fs, "exists").mockImplementation(
					async (file) => file.endsWith("Mass.luau") || exists(file)
				);
				rojo.say = async () => [
					`Writing ${root}/Mass.luau`,
					`Removing ${root}/Maß.luau`,
				];

				expect(failureOf(await syncback(config))).toMatchObject({
					diagnostics: [
						{
							code: "syncback.unwritableName",
							message:
								"macOS takes ServerScriptService/Inventory/Mass for ServerScriptService/Inventory/Maß, so syncback can't rename the file. Rename it by hand, or give it another name in Studio, then run syncback again.",
						},
					],
				});
			});

			it.each([
				["nothing where the disk does too", true, "failed"],
				["it where the disk doesn't", false, "planned"],
			])(
				"should write %s, when it replaces the other",
				async (_, isOnDisk, kind) => {
					const config = await prepared([
						"src/Inventory/Maß@Server.luau",
						"src/Inventory/Bag@Server.luau",
					]);
					const exists = fs.exists.bind(fs);
					jest.spyOn(fs, "exists").mockImplementation(
						async (file) =>
							(isOnDisk && file.endsWith("Mass.luau")) ||
							exists(file)
					);
					rojo.say = async () => [
						`Writing ${root}/Mass.luau`,
						`Removing ${root}/Maß.luau`,
					];

					expect((await syncback(config)).kind).toBe(kind);
				}
			);

			it("should write nothing when the project keeps the other, also where the disk tells them apart", async () => {
				const config = await prepared([
					"src/Inventory/Maß@Server.luau",
					"src/Inventory/Bag@Server.luau",
				]);
				rojo.say = async () => [`Writing ${root}/Mass.luau`];

				expect(failureOf(await syncback(config))).toMatchObject({
					diagnostics: [
						{ code: "syncback.unwritableName", message: reason },
					],
				});
			});
		});

		it("should write nothing when Rojo would write a service of a route as a model", async () => {
			const config = await prepared(["src/Inventory/Bag@Server.luau"], {
				routes: { Server: "ServerScriptService" },
			});
			rojo.say = async () => [
				"Writing .rogen-syncback/mirror/ServerScriptService.rbxm",
				"Removing .rogen-syncback/mirror/ServerScriptService",
			];

			expect(failureOf(await syncback(config))).toMatchObject({
				diagnostics: [{ code: "syncback.unwritableName" }],
			});
		});

		it("should let a model through that stands for the folder of a route", async () => {
			const config = await prepared([
				"src/Inventory/Bag@Server.luau",
				"src/Inventory/Types@Shared.luau",
			]);
			rojo.say = async () =>
				[".rogen-syncback/mirror/ReplicatedStorage/Shared.rbxm"].map(
					(file) => `Writing ${file}`
				);

			expect((await syncback(config)).kind).toBe("planned");
		});

		it("should let a model through that is not a folder of the project", async () => {
			const config = await prepared(["src/Inventory/Bag@Server.luau"]);
			rojo.say = async () => [`Writing ${root}/Gear.rbxm`];

			expect((await syncback(config)).kind).toBe("planned");
		});

		it("should let a path through that a project file's $path climbs out by", async () => {
			const config = await prepared(["src/Inventory/Bag@Server.luau"]);
			await writeFiles(fs, "vendor/Note.txt");
			rojo.say = async () => [
				`Writing ${root}/../../../../vendor/Note.txt`,
			];

			expect((await syncback(config)).kind).toBe("planned");
		});

		it("should run again for names whose folders Rojo writes too", async () => {
			const config = await prepared(["src/Inventory/Bag@Server.luau"]);
			rojo.say = async () => [
				`Writing ${root}/Pack`,
				`Writing ${root}/Pack/Bag.luau`,
			];

			expect((await syncback(config)).kind).toBe("planned");
		});
	});

	describe("with a YAML file Rojo stops on", () => {
		const refusing = (instance: string) =>
			new DiagnosticsError([
				{
					...errorDiagnostic(
						"rojo.commandFailed",
						{ resource: abs("rogen-syncback.project.json") },
						"Rojo couldn't sync back into this project:"
					),
					details: [
						`Failed to syncback ${instance} because cannot syncback Yaml middleware`,
					],
				},
			]);

		const mountingYaml = () =>
			prepared(["src/Combat/Server/Combat.luau"], {
				project: {
					tree: {
						$className: "DataModel",
						ReplicatedStorage: {
							Config: { $path: "vendor/Config.yaml" },
						},
					},
				},
			});

		beforeEach(async () => {
			await fs.writeFile(abs("vendor/Config.yaml"), "a: 1");
		});

		it.each([
			["the instance the tree mounts it at", "ReplicatedStorage/Config"],
			["only its name", "Workspace/Config"],
		])(
			"should leave out the file Rojo names by %s and run again",
			async (_, instance) => {
				const config = await mountingYaml();
				let runs = 0;
				rojo.say = async () => (runs++ === 0 ? refusing(instance) : []);

				const outcome = await syncback(config);

				expect(outcome).toMatchObject({
					kind: "planned",
					plan: {
						unplaced: [
							{
								instance,
								reason: "Rojo can't sync back a Yaml file, so its change stays in the place; copy it by hand",
							},
						],
					},
				});
				expect(runs).toBe(3);
			}
		);

		it("should fail with Rojo's error when no YAML file has the name Rojo gives", async () => {
			const config = await mountingYaml();
			const failure = refusing("Workspace/Other");
			rojo.say = async () => failure;

			expect(failureOf(await syncback(config)).message).toBe(
				`${abs("rogen-syncback.project.json")} - error: Rojo couldn't sync back into this project: (rojo.commandFailed)\n  Failed to syncback Workspace/Other because cannot syncback Yaml middleware`
			);
		});
	});

	describe("the layout of the place", () => {
		const everything = () => true;

		const opened = async (spec: Parameters<typeof configOf>[0] = {}) => {
			const config = await prepared(
				["src/Combat/Server/Combat.luau"],
				spec
			);
			return (
				await workspaceOpenerOf(fakes()).open(requestOf(config))
			).unwrap();
		};

		it("should list the files Rojo writes into a folder for each service, as instances", async () => {
			const workspace = await opened();
			const run = jest.spyOn(rojo, "runOn");
			rojo.say = async () => {
				const { tree } = JSON.parse(
					await fs.readFile(
						abs(".rogen-syncback/probe/probe.project.json")
					)
				);
				const mount = tree.ReplicatedStorage.Shared.$path;
				const probe = `.rogen-syncback/probe/${mount}/Holder`;
				await fs.writeFile(abs(`${probe}/init.luau`), "-- holder\n");
				await fs.writeFile(abs(`${probe}/Alpha.luau`), "-- alpha\n");
				await fs.writeFile(
					abs(`${probe}/Deep/Beta.server.luau`),
					"-- beta\n"
				);
				await fs.writeFile(
					abs(`${probe}/Deep/Buy.model.json`),
					'{"ClassName":"Sound"}'
				);
				await fs.writeFile(abs(`${probe}/Deep/Note.txt`), "note");
				await fs.writeFile(
					abs(`.rogen-syncback/probe/${mount}/Gun/init.meta.json`),
					'{"className":"Tool"}'
				);
				await fs.writeFile(
					abs(`.rogen-syncback/probe/${mount}/Words/init.csv`),
					"Key"
				);
				await fs.writeFile(
					abs(`.rogen-syncback/probe/${mount}/Part.rbxm`),
					"part"
				);
				return [
					`Writing ${mount}/Holder/init.luau`,
					`Writing ${mount}/Holder/Alpha.luau`,
					`Writing ${mount}/Holder/Deep`,
					`Writing ${mount}/Holder/Deep/Beta.server.luau`,
					`Writing ${mount}/Holder/init.meta.json`,
					`Writing ${mount}/Holder/Gone.luau`,
					`Writing ${mount}/Holder/Deep/Note.txt`,
					`Writing ${mount}/Holder/Deep/Buy.model.json`,
					`Writing ${mount}/Holder/Deep/Buy.meta.json`,
					`Writing ${mount}/Gun/init.meta.json`,
					`Writing ${mount}/Words/init.csv`,
					`Writing ${mount}/Part.rbxm`,
					"Writing elsewhere/Stray.luau",
					"Writing to the file system...",
				];
			};

			const layout = (
				await workspace.placeLayout(
					new AbortController().signal,
					everything
				)
			).unwrap();

			expect(layout?.scripts).toEqual(
				new Set(["ReplicatedStorage/Shared/Holder"])
			);
			expect(
				layout?.instances.map(({ names, bytes }) => [
					names.join("/"),
					Buffer.from(bytes).toString(),
				])
			).toEqual([
				["ReplicatedStorage/Shared/Holder", "-- holder\n"],
				["ReplicatedStorage/Shared/Holder/Alpha", "-- alpha\n"],
				["ReplicatedStorage/Shared/Holder/Deep/Beta", "-- beta\n"],
			]);
			expect(
				layout?.others.map(({ names, className }) => [
					names.join("/"),
					className,
				])
			).toEqual([
				["ReplicatedStorage/Shared/Holder", undefined],
				["ReplicatedStorage/Shared/Holder/Deep/Note", "StringValue"],
				["ReplicatedStorage/Shared/Holder/Deep/Buy", "Sound"],
				["ReplicatedStorage/Shared/Gun", "Tool"],
				["ReplicatedStorage/Shared/Words", "LocalizationTable"],
				["ReplicatedStorage/Shared/Part", undefined],
			]);
			expect(
				run.mock.calls.map(([, { projectFile, flags }]) => [
					path.basename(projectFile!),
					flags!.includes("--dry-run"),
				])
			).toEqual([
				["probe.project.json", true],
				["probe.project.json", false],
			]);
			expect(await fs.exists(abs(".rogen-syncback/probe"))).toBe(false);
		});

		it("should know nothing of a project that mounts a folder as its whole tree", async () => {
			await fs.writeFile(abs("vendor/A.luau"), "return 1");
			const workspace = await opened({
				project: { tree: { $path: "vendor" } },
			});

			expect(
				(
					await workspace.placeLayout(
						new AbortController().signal,
						everything
					)
				).unwrap()
			).toBeUndefined();
		});

		it("should give each mount of the tree the class it has, and leave out those whose class it can't tell", async () => {
			await writeFiles(
				fs,
				"Packages/Promise.luau",
				"vendor/Lib/init.luau",
				"vendor/Lib/Deep.luau",
				"vendor/Nested/default.project.json",
				"vendor/Run.client.luau",
				"vendor/Data.json",
				"vendor/Tool.rbxm"
			);
			await fs.writeFile(
				abs("vendor/Settings/init.meta.json"),
				'{"className":"Configuration"}'
			);
			const workspace = await opened({
				project: {
					emitLegacyScripts: false,
					tree: {
						$className: "DataModel",
						ReplicatedStorage: {
							Packages: { $path: "Packages" },
							Lib: { $path: "vendor/Lib" },
							Settings: { $path: "vendor/Settings" },
							Nested: { $path: "vendor/Nested" },
							Run: { $path: "vendor/Run.client.luau" },
							Data: { $path: "vendor/Data.json" },
							Tool: { $path: "vendor/Tool.rbxm" },
							Late: { $path: { optional: "vendor/Late.luau" } },
							Never: {
								$className: "Folder",
								$path: { optional: "vendor/Never" },
							},
							Given: { $className: "Tool", $path: "Packages" },
						},
					},
				},
			});
			const { signal } = new AbortController();
			(await workspace.syncback(signal)).unwrap();
			const probe = abs(".rogen-syncback/probe");
			const held = new Map<string, unknown>();
			let project: Record<string, unknown> = {};
			rojo.say = async () => {
				project = JSON.parse(
					await fs.readFile(`${probe}/probe.project.json`)
				);
				const { ReplicatedStorage } = project.tree as Record<
					string,
					Record<string, { $className?: string; $path: string }>
				>;
				for (const [name, node] of Object.entries(ReplicatedStorage)) {
					if (name.startsWith("$") || name === "Shared") continue;
					const files: Record<string, string> = {};
					const dir = `${probe}/${node.$path}`;
					for (const [file] of await fs.readDirectory(dir))
						files[file] = await fs.readFile(`${dir}/${file}`);
					held.set(name, [node.$className, files]);
				}
				return [];
			};

			const layout = (
				await workspace.placeLayout(signal, everything)
			).unwrap();

			expect(project.emitLegacyScripts).toBe(false);
			expect(Object.fromEntries(held)).toEqual({
				Packages: [undefined, {}],
				Lib: [undefined, { "init.luau": "" }],
				Settings: [
					undefined,
					{ "init.meta.json": '{"className":"Configuration"}' },
				],
				Run: [undefined, { "init.client.luau": "" }],
				Data: [undefined, { "init.luau": "" }],
				Given: ["Tool", {}],
			});
			expect(layout?.scripts).toEqual(
				new Set([
					"ReplicatedStorage/Lib",
					"ReplicatedStorage/Run",
					"ReplicatedStorage/Data",
				])
			);
		});

		it("should know nothing of a project whose only mount has a class it can't tell", async () => {
			await fs.writeFile(abs("vendor/Tool.rbxm"), "tool");
			const workspace = await opened({
				routes: {},
				sourcePaths: [],
				project: {
					tree: {
						$className: "DataModel",
						ReplicatedStorage: {
							Tool: { $path: "vendor/Tool.rbxm" },
						},
					},
				},
			});
			const { signal } = new AbortController();
			(await workspace.syncback(signal)).unwrap();

			expect(
				(await workspace.placeLayout(signal, everything)).unwrap()
			).toBeUndefined();
		});

		describe("of the services the project lacks", () => {
			type Tree = Record<string, Record<string, unknown>>;
			let trees: Tree[];

			const probed = async () => {
				const { tree } = JSON.parse(
					await fs.readFile(
						abs(".rogen-syncback/probe/probe.project.json")
					)
				);
				trees.push(tree);
				return tree;
			};
			const failing = (...details: string[]) =>
				new DiagnosticsError([
					{
						...errorDiagnostic(
							"rojo.commandFailed",
							{ resource: "/repo" },
							"no"
						),
						details,
					},
				]);
			const layoutOf = async () =>
				(
					await opened({ routes: { Server: "ServerScriptService" } })
				).placeLayout(new AbortController().signal, everything);

			beforeEach(() => {
				trees = [];
			});

			it("should list their scripts apart, without the models", async () => {
				rojo.say = async () => {
					const { ServerStorage, StarterPlayer } = await probed();
					const store = ServerStorage.$path;
					const player = StarterPlayer.StarterPlayerScripts.$path;
					const probe = ".rogen-syncback/probe";
					await fs.writeFile(
						abs(`${probe}/${store}/Old/init.luau`),
						"-- old\n"
					);
					await fs.writeFile(
						abs(`${probe}/${player}/Input.client.luau`),
						"-- input\n"
					);
					return [
						`Writing ${store}/Old/init.luau`,
						`Writing ${store}/Old/init.meta.json`,
						`Writing ${player}/Input.client.luau`,
					];
				};

				const layout = (await layoutOf()).unwrap();

				expect(
					layout?.outside.map(({ names, bytes }) => [
						names.join("/"),
						Buffer.from(bytes).toString(),
					])
				).toEqual([
					["ServerStorage/Old", "-- old\n"],
					["StarterPlayer/StarterPlayerScripts/Input", "-- input\n"],
				]);
				expect(layout?.instances).toEqual([]);
				expect(layout?.others).toEqual([]);
				expect(layout?.scripts).toEqual(new Set());
				expect(trees[0].Workspace).toBeUndefined();
			});

			it.each([
				[
					"the place lacks",
					failing(
						"The child 'StarterPack' of Instance 'Game' is present only in a project file,"
					),
				],
				[
					"whose children share a name",
					failing(
						"The child 'Crate' of 'StarterPack' is duplicated in the place file."
					),
				],
				[
					"with a module Rojo can't write",
					failing(
						"Failed to syncback StarterPack/Gear because name 'a:b' is not legal to write to the file system"
					),
				],
			])("should go on without one %s", async (_, failure) => {
				rojo.say = async () =>
					(await probed()).StarterPack ? failure : [];

				const layout = await layoutOf();

				expect(layout.isOk()).toBe(true);
				expect(trees).toHaveLength(2);
				expect(trees[1].StarterGui).toBeDefined();
			});

			it("should list every service that Rojo doesn't fail on", async () => {
				const failed = ["ServerStorage", "StarterGui", "StarterPack"];
				rojo.say = async () => {
					const tree = await probed();
					const service = failed.find((name) => tree[name]);
					return service
						? failing(
								`The child 'Crate' of '${service}' is duplicated in the place file.`
							)
						: [];
				};

				const layout = await layoutOf();

				expect(layout.isOk()).toBe(true);
				expect(Object.keys(trees[trees.length - 1]).sort()).toEqual([
					"$className",
					"ReplicatedFirst",
					"ReplicatedStorage",
					"ServerScriptService",
					"StarterPlayer",
				]);
			});

			it.each([
				["ServerStorage", 5],
				["StarterGui", 7],
				["StarterPack", 6],
			])(
				"should find %s when Rojo doesn't say that it fails there",
				async (service, runs) => {
					rojo.say = async () =>
						(await probed())[service]
							? failing(
									"Failed to syncback  because name 'Tree 1/2' is not legal to write to the file system"
								)
							: [];

					const layout = await layoutOf();

					expect(layout.isOk()).toBe(true);
					expect(trees).toHaveLength(runs);
					expect(Object.keys(trees[runs - 1])).toHaveLength(7);
				}
			);

			it("should list only the project's own when Rojo can list no service", async () => {
				rojo.say = async () =>
					Object.keys(await probed()).length > 2
						? failing("Odd")
						: [];

				expect((await layoutOf()).isOk()).toBe(true);
				expect(Object.keys(trees[trees.length - 1])).toEqual([
					"$className",
					"ServerScriptService",
				]);
			});

			it.each([
				["..", (at: string) => `${at}/../../../src/Combat/Stay.luau`],
				["/tmp/x", () => "/tmp/x/Stay.luau"],
				["one of another's", (at: string) => `${at}.rbxm`],
			])(
				"should never have Rojo write a service that holds a name such as %s",
				async (_, fileIn) => {
					const wrote: Tree[] = [];
					const runOn = rojo.runOn.bind(rojo);
					jest.spyOn(rojo, "runOn").mockImplementation(
						async (selection, request) => {
							const ran = await runOn(selection, request);
							if (!request.flags!.includes("--dry-run"))
								wrote.push(trees[trees.length - 1]);
							return ran;
						}
					);
					rojo.say = async () => {
						const { ServerStorage, StarterGui } = await probed();
						return [
							...(ServerStorage
								? [`Writing ${fileIn(ServerStorage.$path)}`]
								: []),
							`Writing ${StarterGui?.$path}/Menu.client.luau`,
						];
					};

					expect((await layoutOf()).isOk()).toBe(true);
					expect(wrote).toHaveLength(1);
					expect(wrote[0].ServerStorage).toBeUndefined();
					expect(wrote[0].StarterGui).toBeDefined();
				}
			);

			it("should fail when the project's own folder holds such a name", async () => {
				rojo.say = async () => {
					const { ServerScriptService } = await probed();
					return [
						`Writing ${ServerScriptService.$path}/Combat/Combat/../../../../x`,
					];
				};

				expect((await layoutOf()).isErr()).toBe(true);
				expect(trees).toHaveLength(2);
			});

			it("should stop at once when Rojo fails in the project's own folder", async () => {
				rojo.say = async () => {
					await probed();
					return failing(
						"Failed to syncback ServerScriptService/Combat/Combat because Instance has children with duplicate name (case may not exactly match):"
					);
				};

				expect((await layoutOf()).isErr()).toBe(true);
				expect(trees).toHaveLength(2);
			});

			it("should only list the place when it holds nothing that is wanted", async () => {
				const run = jest.spyOn(rojo, "runOn");
				rojo.say = async () => {
					const { ServerScriptService } = await probed();
					return [
						`Writing ${ServerScriptService.$path}/Combat/Combat.luau`,
						`Writing ${ServerScriptService.$path}/Combat/Hit/init.luau`,
						`Writing ${ServerScriptService.$path}/Combat/Hit/Note.txt`,
					];
				};
				const workspace = await opened({
					routes: { Server: "ServerScriptService" },
				});
				const asked: string[] = [];

				const layout = (
					await workspace.placeLayout(
						new AbortController().signal,
						(names, scripts) => {
							asked.push(names.join("/"));
							expect([...scripts]).toEqual([
								"ServerScriptService/Combat/Hit",
							]);
							return false;
						}
					)
				).unwrap();

				expect(asked).toEqual([
					"ServerScriptService/Combat/Combat",
					"ServerScriptService/Combat/Hit",
					"ServerScriptService/Combat/Hit/Note",
				]);
				expect(layout?.instances).toEqual([]);
				expect(run.mock.calls.map(([, { flags }]) => flags)).toEqual([
					expect.arrayContaining(["--dry-run"]),
				]);
			});

			it("should list a service the project reaches only in part, beside what the project has there", async () => {
				await writeFiles(fs, "vendor/Tool.rbxm");
				const workspace = await opened({
					routes: {
						Server: "ServerScriptService",
						Client: "StarterPlayer/StarterPlayerScripts",
						Shared: "ReplicatedStorage/Shared",
					},
					project: {
						tree: {
							$className: "DataModel",
							ServerStorage: {
								$properties: { Archivable: true },
								Gear: { $path: "vendor/Tool.rbxm" },
							},
						},
					},
				});
				rojo.say = async () => {
					const { ServerStorage, StarterPlayer } = await probed();
					const files = [
						`${ServerStorage.$path}/Hit.luau`,
						`${ServerStorage.$path}/Gear/Hit.luau`,
						`${StarterPlayer.StarterCharacterScripts.$path}/Cam.client.luau`,
					];
					for (const file of files)
						await fs.writeFile(
							abs(".rogen-syncback/probe", file),
							"return 1\n"
						);
					return files.map((file) => `Writing ${file}`);
				};

				const layout = (
					await workspace.placeLayout(
						new AbortController().signal,
						everything
					)
				).unwrap();

				expect(
					layout?.outside.map(({ names }) => names.join("/"))
				).toEqual([
					"ServerStorage/Hit",
					"StarterPlayer/StarterCharacterScripts/Cam",
				]);
				expect(trees[0].ReplicatedStorage).toMatchObject({
					$path: expect.any(String),
					Shared: { $path: expect.any(String) },
				});
			});

			it("should list none for a project that isn't a game", async () => {
				await fs.writeFile(abs("lib/A.luau"), "return 1");
				rojo.say = async () => {
					await probed();
					return [];
				};
				const workspace = await opened({
					routes: {},
					sourcePaths: [],
					project: {
						tree: { $className: "Folder", Lib: { $path: "lib" } },
					},
				});

				await workspace.placeLayout(
					new AbortController().signal,
					everything
				);

				expect(Object.keys(trees[0])).toEqual(["$className", "Lib"]);
			});
		});

		it("should say so when Rojo can't list the place", async () => {
			const workspace = await opened();
			rojo.say = async () =>
				new DiagnosticsError([
					errorDiagnostic("rojo.failed", { resource: "/repo" }, "no"),
				]);

			const layout = await workspace.placeLayout(
				new AbortController().signal,
				everything
			);

			expect(layout.isErr()).toBe(true);
		});
	});
});
