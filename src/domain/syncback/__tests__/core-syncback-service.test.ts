import { jest } from "@jest/globals";
import path from "path";
import { Result, ResultError, ok } from "../../../base/result.js";
import { errorDiagnostic } from "../../../platform/diagnostics/diagnostic.js";
import { DiagnosticsError } from "../../../platform/diagnostics/diagnostics-error.js";
import { MemoryFileSystemService } from "../../../platform/file-system/memory-file-system-service.js";
import { MockEnvironmentService } from "../../../platform/environment/__tests__/mock-environment-service.js";
import { MockProcessService } from "../../../platform/process/__tests__/mock-process-service.js";
import { MockLifecycleService } from "../../../platform/lifecycle/__tests__/mock-lifecycle-service.js";
import {
	abs,
	writeServiceOf,
	configOf,
	writeFiles,
} from "../../write/__tests__/fixtures.js";
import {
	MockConfigSelection,
	MockConfigService,
	mockEntry,
	selectionOf,
} from "../../config/__tests__/mock-config-service.js";
import { ResolvedConfig } from "../../config/resolved-config.js";
import {
	RojoCommandRequest,
	RojoCommandRun,
	RojoCommandService,
} from "../../runner/rojo-command-service.js";
import { ServerMessage } from "../../runner/rojo-server.js";
import { CoreSyncbackService } from "../core-syncback-service.js";
import { ConfigEdits } from "../config-edits.js";
import { DraftRouting } from "../draft-routing.js";
import {
	SyncbackMode,
	SyncbackOutcome,
	SyncbackPlan,
	SyncbackRequest,
	SyncbackResult,
} from "../syncback.js";
import { ROUTES } from "./layout-fixtures.js";
import { syncbackServiceOf } from "./syncback-of.js";

class FakeRojo implements RojoCommandService {
	declare readonly _serviceBrand: undefined;
	readonly requests: RojoCommandRequest[] = [];
	readonly projectTexts: string[] = [];
	say: (request: RojoCommandRequest) => Promise<string[] | Error> =
		async () => [];

	constructor(private readonly fs: MemoryFileSystemService) {}

	run(): never {
		throw new Error("not used");
	}

	projects(): never {
		throw new Error("not used");
	}

	runBare(): never {
		throw new Error("not used");
	}

	watch(): never {
		throw new Error("not used");
	}

	async runOn(
		_selection: unknown,
		request: RojoCommandRequest
	): Promise<Result<RojoCommandRun, Error>> {
		this.requests.push(request);
		if (request.projectFile)
			this.projectTexts.push(await this.fs.readFile(request.projectFile));
		const said = await this.say(request);
		const project = request.project as ResolvedConfig;
		if (said instanceof Error)
			return ok({
				project,
				messages: [],
				failure: said as DiagnosticsError,
			});
		return ok({
			project,
			messages: said.map((text): ServerMessage => ({
				severity: "unrecognised",
				text,
			})),
		});
	}
}

describe("CoreSyncbackService", () => {
	let fs: MemoryFileSystemService;
	let configs: MockConfigService;
	let rojo: FakeRojo;
	let processes: MockProcessService;
	let lifecycle: MockLifecycleService;
	let service: CoreSyncbackService;
	let config: ResolvedConfig;
	let request: SyncbackRequest;

	const prepare = async (
		files: readonly string[],
		spec: Parameters<typeof configOf>[0] = {}
	) => {
		await writeFiles(fs, ...files);
		config = configOf({ routes: ROUTES, ...spec });
		const selection = selectionOf(config);
		await writeServiceOf(fs).write(selection);
		request = {
			selection,
			project: config,
			input: "game.rbxl",
			cwd: "/repo",
		};
	};

	const syncback = async (mode: SyncbackMode = "dryRun") =>
		(
			await service.run(request.selection, {
				input: request.input,
				cwd: request.cwd,
				mode,
			})
		).outcome;

	const planOf = (outcome: SyncbackOutcome): SyncbackResult => {
		if (outcome.kind === "failed") throw outcome.error;
		if (outcome.kind === "notRun") throw new Error("syncback did not run");
		return { ...outcome.plan, warnings: outcome.warnings };
	};

	const planned = async (mode?: SyncbackMode) => planOf(await syncback(mode));

	const errorOf = (outcome: SyncbackOutcome): Error => {
		if (outcome.kind !== "failed")
			throw new Error(`syncback ended ${outcome.kind}`);
		return outcome.error;
	};

	const mirror = (...instancePath: string[]) =>
		abs(".rogen-syncback/mirror", ...instancePath);

	const mountedTwice = async () => {
		await writeFiles(fs, "Packages/Lib.luau");
		await prepare(["src/Combat/Server/Combat.luau"], {
			project: {
				tree: {
					$className: "DataModel",
					ReplicatedStorage: { Packages: { $path: "Packages" } },
					ServerStorage: { Packages: { $path: "Packages" } },
				},
			},
		});
	};

	beforeEach(() => {
		fs = new MemoryFileSystemService();
		rojo = new FakeRojo(fs);
		configs = new MockConfigService([]);
		processes = new MockProcessService();
		lifecycle = new MockLifecycleService();
		service = syncbackServiceOf({
			configService: configs,
			fileSystemService: fs,
			writeService: writeServiceOf(fs),
			rojoService: rojo,
			environmentService: new MockEnvironmentService("/repo"),
			processService: processes,
			lifecycleService: lifecycle,
		});
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	describe("prepare", () => {
		it("should take one project and the input", async () => {
			await fs.writeFile(abs("game.rbxl"), "place");

			const prepared = await service.prepare([], "game.rbxl", "/repo");

			expect(prepared.unwrap().input).toBe("game.rbxl");
		});

		it("should say the input file does not exist, as an error of the file and not the project", async () => {
			const prepared = await service.prepare([], "nope.rbxl", "/repo");

			const error = (prepared as ResultError<Error>).error;
			expect(error).toMatchObject({ kind: "io" });
			expect(error.message).toBe(
				"The input file nope.rbxl does not exist. Save the place from Studio, and pass its path as --input."
			);
		});

		it("should refuse a folder as the input", async () => {
			await fs.createDirectory(abs("game.rbxl"));

			const prepared = await service.prepare([], "game.rbxl", "/repo");

			const error = (prepared as ResultError<Error>).error;
			expect(error).toMatchObject({ kind: "io" });
			expect(error.message).toBe(
				"The input game.rbxl is not a file. Pass the place or model file saved from Studio as --input."
			);
		});

		it("should refuse a file that is not a place or model", async () => {
			await fs.writeFile(abs("game.txt"), "place");

			const prepared = await service.prepare([], "game.txt", "/repo");

			const error = (prepared as ResultError<Error>).error;
			expect(error).toMatchObject({ kind: "io" });
			expect(error.message).toBe(
				"The input file game.txt is not a place or model file. Pass a .rbxl, .rbxlx, .rbxm or .rbxmx file saved from Studio; Rojo reads the extension in lower case."
			);
		});

		it("should refuse an upper-case extension, which Rojo does not read", async () => {
			await fs.writeFile(abs("GAME.RBXL"), "place");

			const prepared = await service.prepare([], "GAME.RBXL", "/repo");

			expect(prepared.isErr() && prepared.error.message).toBe(
				"The input file GAME.RBXL is not a place or model file. Pass a .rbxl, .rbxlx, .rbxm or .rbxmx file saved from Studio; Rojo reads the extension in lower case."
			);
		});

		it("should refuse a second project", async () => {
			const prepared = await service.prepare(
				["a", "b"],
				"game.rbxl",
				"/repo"
			);

			expect(prepared.isErr() && prepared.error.message).toBe(
				"syncback takes one [PROJECT], and 'b' is a second. Usage: rogen syncback [OPTIONS] [PROJECT]"
			);
		});

		it("should say to pass a place file as --input when it is given as the project", async () => {
			const prepared = await service.prepare(
				["game.rbxl"],
				undefined,
				"/repo"
			);

			expect(prepared.isErr() && prepared.error).toMatchObject({
				hint: "'game.rbxl' is a place or model file, not a project: pass it as --input game.rbxl.",
			});
		});
	});

	it("should run Rojo's syncback once, on a project file that mounts a mirror of the files by instance", async () => {
		await prepare(["src/Inventory/Bag@Server.luau"]);
		let copied: string | undefined;
		rojo.say = async () => {
			copied = await fs.readFile(
				mirror("ServerScriptService", "Inventory", "Bag.luau")
			);
			return [];
		};

		await syncback();

		expect(rojo.requests).toHaveLength(2);
		expect(rojo.requests.map(({ flags }) => flags)).toEqual([
			[
				"--input",
				"game.rbxl",
				"--non-interactive",
				"--dry-run",
				"--list",
			],
			["--input", "game.rbxl", "--non-interactive", "--list"],
		]);
		expect(rojo.requests[0]).toMatchObject({
			command: "syncback",
			projectFile: abs("rogen-syncback.project.json"),
			since: "7.7.0",
		});
		expect(JSON.parse(rojo.projectTexts[0]).tree).toMatchObject({
			ServerScriptService: {
				$path: ".rogen-syncback/mirror/ServerScriptService",
			},
		});
		expect(copied).toBe("");
	});

	it("should name the project file Rojo runs on after the folder when the config names none, as Rojo names a default one", async () => {
		await prepare(["src/Inventory/Bag@Server.luau"]);

		await syncback();

		expect(JSON.parse(rojo.projectTexts[0]).name).toBe("repo");
	});

	it("should keep the name the config gives the project", async () => {
		await prepare(["src/Inventory/Bag@Server.luau"], {
			name: "Inventory",
			project: { name: "Inventory", tree: { $className: "DataModel" } },
		});

		await syncback();

		expect(JSON.parse(rojo.projectTexts[0]).name).toBe("Inventory");
	});

	it("should leave no file of its own behind, after a plan or a run", async () => {
		await prepare(["src/Combat/Server/Combat.luau"]);

		await syncback();
		await syncback("apply");

		expect(await fs.exists(abs("rogen-syncback.project.json"))).toBe(false);
		expect(await fs.exists(abs(".rogen-syncback"))).toBe(false);
	});

	it("should fail, and plan no removal, when the mirror can't be read after Rojo ran", async () => {
		await prepare(["src/Combat/Server/Combat.luau"]);
		rojo.say = async () => {
			fs.refuseListing(abs(".rogen-syncback/mirror"), "EPERM");
			return [];
		};

		const outcome = await syncback();

		expect(outcome.kind).toBe("failed");
		expect(errorOf(outcome).message).toBe(
			`${abs(".rogen-syncback/mirror")}, where Rojo wrote the place's changes, could not be read: operation not permitted. Run syncback again.`
		);
		expect(await fs.exists(abs(".rogen-syncback"))).toBe(false);
	});

	it("should fail, and plan no removal, when a folder in the mirror can't be read", async () => {
		await prepare(["src/Combat/Server/Combat.luau"]);
		rojo.say = async () => {
			fs.refuseListing(mirror("ServerScriptService", "Combat"), "EPERM");
			return [];
		};

		const outcome = await syncback();

		expect(outcome.kind).toBe("failed");
		expect(errorOf(outcome).message).toBe(
			`${abs(".rogen-syncback/mirror")}, where Rojo wrote the place's changes, could not be read: operation not permitted. Run syncback again.`
		);
		expect(await fs.exists(abs("src/Combat/Server/Combat.luau"))).toBe(
			true
		);
	});

	it("should fail, and plan no removal, when the mirror is gone after Rojo ran", async () => {
		await prepare(["src/Combat/Server/Combat.luau"]);
		rojo.say = async () => {
			await fs.delete(abs(".rogen-syncback/mirror"), true);
			return [];
		};

		const outcome = await syncback();

		expect(outcome.kind).toBe("failed");
	});

	it("should plan nothing for a project that mounts no folder", async () => {
		await prepare([], {
			sourcePaths: [],
			routes: {},
			project: {
				name: "Value",
				tree: { $className: "BinaryStringValue" },
			},
		});

		const outcome = await syncback();

		expect(planOf(outcome).changes).toEqual([]);
	});

	it("should remove a file a model's root folder holds, when the place no longer has it", async () => {
		await prepare(["src/A.luau", "src/B.luau"], {
			sourcePaths: [],
			routes: {},
			project: { name: "Lib", tree: { $path: "src" } },
		});
		rojo.say = async () => {
			await fs.delete(mirror("~kept", "0", "A.luau"));
			return [];
		};

		const plan = await planned("apply");

		expect(plan.changes).toEqual([
			{ kind: "remove", file: abs("src/A.luau") },
		]);
	});

	it.each(["init", "init.server"])(
		"should write an edit Rojo staged as %s.luau into the %s.lua that was read",
		async (stem) => {
			await prepare([`src/Shop/Server/Boot/${stem}.lua`]);
			await fs.writeFile(abs(`src/Shop/Server/Boot/${stem}.lua`), "old");
			rojo.say = async () => {
				await fs.writeFile(
					mirror(
						"ServerScriptService",
						"Shop",
						"Boot",
						`${stem}.luau`
					),
					"new"
				);
				return [];
			};

			const plan = await planned("apply");

			expect(plan.unplaced).toEqual([]);
			expect(plan.changes).toEqual([
				{
					kind: "write",
					file: abs(`src/Shop/Server/Boot/${stem}.lua`),
				},
			]);
			expect(
				await fs.readFile(abs(`src/Shop/Server/Boot/${stem}.lua`))
			).toBe("new");
			expect(
				await fs.exists(abs(`src/Shop/Server/Boot/${stem}.luau`))
			).toBe(false);
		}
	);

	it("should keep both files when the folder already holds an init.luau beside its init.lua", async () => {
		await prepare([
			"src/Shop/Server/Boot/init.lua",
			"src/Shop/Server/Boot/init.luau",
		]);

		const plan = await planned("apply");

		expect(plan.changes).toEqual([]);
		expect(await fs.exists(abs("src/Shop/Server/Boot/init.lua"))).toBe(
			true
		);
		expect(await fs.exists(abs("src/Shop/Server/Boot/init.luau"))).toBe(
			true
		);
	});

	describe("a folder left holding a file Rojo doesn't sync", () => {
		const SERVER = { Server: "ServerScriptService" };
		const WHOLE = ["src/Shop/Server/Cart.luau"];

		it.each([
			["a * route", ROUTES],
			["a pattern route", { ...SERVER, "**/*Service": "ServerStorage" }],
			["only routes that name a folder", SERVER],
		])("should name it with %s", async (_name, routes) => {
			await prepare(WHOLE, { routes });
			await fs.writeFile(abs("src/Shop/README.md"), "notes");
			rojo.say = async () => {
				await fs.delete(mirror("ServerScriptService", "Shop"), true);
				return [];
			};

			const plan = await planned("apply");

			expect(plan.leftBehind.map(({ folder }) => folder)).toEqual([
				abs("src/Shop"),
			]);
		});
	});

	it("should read the config again before it writes the project file, since syncback may have edited it", async () => {
		await prepare(["src/A.luau"]);
		const reload = jest.spyOn(request.selection, "reload");

		await syncback("apply");

		expect(reload).toHaveBeenCalledWith([config.file]);
	});

	it("should fail, and stop Rojo, when the run is asked to shut down while Rojo runs", async () => {
		await prepare(["src/Combat/Server/Combat.luau"]);
		rojo.say = async () => {
			lifecycle.shutdown("SIGINT");
			return [];
		};

		const outcome = await syncback();

		expect(outcome.kind).toBe("failed");
		expect(rojo.requests[0].signal?.aborted).toBe(true);
		expect(await fs.exists(abs(".rogen-syncback"))).toBe(false);
	});

	it("should stop planning at the next step when the run is asked to shut down after it checked where files land", async () => {
		await prepare(["src/Shop/Prices.luau"]);
		rojo.say = async () => {
			await fs.writeFile(
				mirror("ReplicatedStorage", "Shared", "Shop", "Cart.luau"),
				"return nil"
			);
			return [];
		};
		const misses = DraftRouting.prototype.misses;
		jest.spyOn(DraftRouting.prototype, "misses").mockImplementation(
			async function (this: DraftRouting, ...args) {
				const found = await misses.apply(this, args);
				lifecycle.shutdown("SIGINT");
				return found;
			}
		);
		const editTree = jest.spyOn(ConfigEdits.prototype, "editTree");

		const outcome = await syncback("apply");

		expect(errorOf(outcome)).toMatchObject({ kind: "cancelled" });
		expect(editTree).not.toHaveBeenCalled();
		expect(await fs.exists(abs("src/Shop/Cart.luau"))).toBe(false);
	});

	it("should write nothing when a run that writes is asked to shut down while Rojo runs", async () => {
		await prepare(["src/Combat/Server/Combat.luau"]);
		rojo.say = async () => {
			await fs.delete(mirror("ServerScriptService", "Combat"), true);
			lifecycle.shutdown("SIGINT");
			return ["Removing ServerScriptService/Combat"];
		};

		const outcome = await syncback("apply");

		expect(outcome.kind).toBe("failed");
		expect(await fs.exists(abs("src/Combat/Server/Combat.luau"))).toBe(
			true
		);
		expect(await fs.exists(abs("rogen-syncback.project.json"))).toBe(false);
		expect(await fs.exists(abs(".rogen-syncback"))).toBe(false);
	});

	it("should report what it wrote when a run is asked to shut down while it writes", async () => {
		await prepare([]);
		await fs.writeFile(abs("src/Inventory/Bag@Server.luau"), "return 1");
		await prepare([]);
		rojo.say = async () => {
			await fs.writeFile(
				mirror("ServerScriptService", "Inventory", "Bag.luau"),
				"return 2"
			);
			return [];
		};
		const writeBytes = fs.writeFileBytes.bind(fs);
		jest.spyOn(fs, "writeFileBytes").mockImplementation(
			async (file, bytes) => {
				lifecycle.shutdown("SIGINT");
				return writeBytes(file, bytes);
			}
		);

		const result = await planned("apply");

		expect(result.changes).toEqual([
			{ kind: "write", file: abs("src/Inventory/Bag@Server.luau") },
		]);
		expect(await fs.readFile(abs("src/Inventory/Bag@Server.luau"))).toBe(
			"return 2"
		);
		expect(await fs.exists(abs(".rogen-syncback"))).toBe(false);
	});

	it("should keep its lock until it finished writing when a run is asked to shut down while it writes", async () => {
		await prepare([]);
		await fs.writeFile(abs("src/Inventory/Bag@Server.luau"), "return 1");
		await prepare([]);
		rojo.say = async () => {
			await fs.writeFile(
				mirror("ServerScriptService", "Inventory", "Bag.luau"),
				"return 2"
			);
			return [];
		};
		const locked: boolean[] = [];
		const writeBytes = fs.writeFileBytes.bind(fs);
		jest.spyOn(fs, "writeFileBytes").mockImplementation(
			async (file, bytes) => {
				lifecycle.shutdown("SIGINT");
				for (let i = 0; i < 20; i++)
					await new Promise((resolve) => setImmediate(resolve));
				locked.push(await fs.exists(abs(".rogen-syncback/lock")));
				return writeBytes(file, bytes);
			}
		);

		const outcome = await syncback("apply");

		expect(outcome.kind).toBe("written");
		expect(locked).toEqual([true]);
		expect(await fs.exists(abs(".rogen-syncback"))).toBe(false);
	});

	it("should fail, naming the file, when a file can't be written", async () => {
		await prepare(["src/Inventory/Bag@Server.luau"]);
		rojo.say = async () => {
			await fs.writeFile(
				mirror("ServerScriptService", "Inventory", "Bag.luau"),
				"return 2"
			);
			return [];
		};
		jest.spyOn(fs, "writeFileBytes").mockRejectedValue(
			new Error("EBUSY: resource busy or locked")
		);

		const outcome = await syncback("apply");

		expect(errorOf(outcome).message).toBe(
			`Syncback could not change ${abs("src/Inventory/Bag@Server.luau")}: resource busy or locked. Nothing was changed. Close whatever holds it, or fix its permissions, then run syncback again.`
		);
	});

	it("should keep its work folder, and say what is left, when a failed run can't be undone", async () => {
		await prepare([
			"src/Inventory/Bag@Server.luau",
			"src/Inventory/Pouch@Server.luau",
		]);
		rojo.say = async () => {
			for (const name of ["Bag", "Pouch"])
				await fs.writeFile(
					mirror("ServerScriptService", "Inventory", `${name}.luau`),
					"return 2"
				);
			return [];
		};
		const writeBytes = fs.writeFileBytes.bind(fs);
		let writes = 0;
		jest.spyOn(fs, "writeFileBytes").mockImplementation(
			async (file, bytes) => {
				if (writes++ > 0) throw new Error("EBUSY: locked");
				return writeBytes(file, bytes);
			}
		);

		const outcome = await syncback("apply");

		expect(errorOf(outcome).message).toBe(
			`Syncback stopped (${abs("src/Inventory/Pouch@Server.luau")}: locked) and could not undo all of it, so the source tree is not as it was: ${abs("src/Inventory/Bag@Server.luau")} could not be set back to its earlier content. Put these right by hand, then run syncback again.`
		);
		expect(await fs.exists(abs(".rogen-syncback"))).toBe(true);
		expect(await fs.exists(abs(".rogen-syncback/lock"))).toBe(false);
	});

	it("should write nothing when a run is asked to shut down after Rojo ran and before it writes", async () => {
		await prepare(["src/Combat/Server/Combat.luau"]);
		rojo.say = async () => {
			await fs.delete(mirror("ServerScriptService", "Combat"), true);
			return ["Removing ServerScriptService/Combat"];
		};

		const outcome = await syncback({
			confirm: async () => {
				lifecycle.shutdown("SIGINT");
				return true;
			},
		});

		expect(outcome.kind).toBe("failed");
		expect(errorOf(outcome).message).toBe(
			"Syncback stopped before it finished, so nothing was written."
		);
		expect(await fs.exists(abs("src/Combat/Server/Combat.luau"))).toBe(
			true
		);
		expect(await fs.exists(abs(".rogen-syncback"))).toBe(false);
	});

	it("should write nothing when a run is asked to shut down while it checks that the plan is still current", async () => {
		await prepare(["src/Combat/Server/Combat.luau"]);
		rojo.say = async () => {
			await fs.delete(mirror("ServerScriptService", "Combat"), true);
			return ["Removing ServerScriptService/Combat"];
		};

		const outcome = await syncback({
			confirm: async () => {
				const isFile = fs.isFile.bind(fs);
				jest.spyOn(fs, "isFile").mockImplementation(async (file) => {
					lifecycle.shutdown("SIGINT");
					return isFile(file);
				});
				return true;
			},
		});

		expect(errorOf(outcome).message).toBe(
			"Syncback stopped before it finished, so nothing was written."
		);
		expect(await fs.exists(abs("src/Combat/Server/Combat.luau"))).toBe(
			true
		);
	});

	it("should fail when a run is asked to shut down while it plans", async () => {
		await prepare(["src/Combat/Server/Combat.luau"]);
		let ran = false;
		rojo.say = async () => {
			ran = true;
			return [];
		};
		const readDirectory = fs.readDirectory.bind(fs);
		jest.spyOn(fs, "readDirectory").mockImplementation(async (dir) => {
			if (ran) lifecycle.shutdown("SIGINT");
			return readDirectory(dir);
		});

		const outcome = await syncback("apply");

		expect(errorOf(outcome).message).toBe(
			"Syncback stopped before it finished, so nothing was written."
		);
		expect(await fs.exists(abs(".rogen-syncback"))).toBe(false);
	});

	it("should write an edit into the source file, with the line endings it had", async () => {
		await prepare([]);
		await fs.writeFile(
			abs("src/Inventory/Bag@Server.luau"),
			"return 1\r\n"
		);
		await prepare([]);
		rojo.say = async () => {
			await fs.writeFile(
				mirror("ServerScriptService", "Inventory", "Bag.luau"),
				"return 2\n"
			);
			return [];
		};

		const result = await planned("apply");

		expect(result.changes).toEqual([
			{ kind: "write", file: abs("src/Inventory/Bag@Server.luau") },
		]);
		expect(await fs.readFile(abs("src/Inventory/Bag@Server.luau"))).toBe(
			"return 2\r\n"
		);
	});

	it("should write a text file's edit as Rojo wrote it, whatever line endings the file had", async () => {
		await prepare([]);
		await fs.writeFile(abs("src/Inventory/Note@Server.txt"), "one\r\n");
		await prepare([]);
		rojo.say = async () => {
			await fs.writeFile(
				mirror("ServerScriptService", "Inventory", "Note.txt"),
				"one\ntwo\n"
			);
			return [];
		};

		await planned("apply");

		expect(await fs.readFile(abs("src/Inventory/Note@Server.txt"))).toBe(
			"one\ntwo\n"
		);
	});

	it("should list what Rojo listed, in its order and as the project's paths, and leave out what the plan does not touch", async () => {
		await prepare([
			"src/Inventory/Bag@Server.luau",
			"src/Combat/Hit@Server.luau",
		]);
		rojo.say = async () => {
			await fs.writeFile(
				mirror("ServerScriptService", "Inventory", "Bag.luau"),
				"return 1"
			);
			await fs.writeFile(
				mirror("ServerScriptService", "Combat", "Hit.luau"),
				"return 2"
			);
			return [
				"Writing .rogen-syncback/mirror/ServerScriptService/Inventory/Bag.luau",
				"Writing .rogen-syncback/mirror/ServerScriptService/Untouched.luau",
				"Writing .rogen-syncback/mirror/ServerScriptService/Combat/Hit.luau",
			];
		};

		const plan = await planned();

		expect(plan.listed).toEqual([
			{ kind: "write", file: abs("src/Inventory/Bag@Server.luau") },
			{ kind: "write", file: abs("src/Combat/Hit@Server.luau") },
		]);
	});

	it("should list a new instance at the file routing puts it in, where Rojo listed it", async () => {
		await prepare(["src/Inventory/Bag@Server.luau"]);
		rojo.say = async () => {
			await fs.writeFile(
				mirror("ServerScriptService", "Inventory", "Added.luau"),
				"return 3"
			);
			return [
				"Writing .rogen-syncback/mirror/ServerScriptService/Inventory/Added.luau",
			];
		};

		const plan = await planned();

		expect(plan.listed).toEqual(plan.changes);
		expect(plan.listed).toHaveLength(1);
		expect(plan.listed[0].file).toContain("Added");
	});

	it("should keep one change and list the other when two mounts of a file were edited differently", async () => {
		await mountedTwice();
		rojo.say = async () => {
			await fs.writeFile(
				mirror("ReplicatedStorage", "Packages", "Lib.luau"),
				"return 1"
			);
			await fs.writeFile(
				mirror("ServerStorage", "Packages", "Lib.luau"),
				"return 2"
			);
			return [];
		};

		const plan = await planned();

		expect(plan.changes).toEqual([
			{ kind: "write", file: abs("Packages/Lib.luau") },
		]);
		expect(plan.unplaced).toMatchObject([
			{
				instance: "ServerStorage/Packages/Lib",
				reason: `its file ${abs("Packages/Lib.luau")} is also ReplicatedStorage/Packages/Lib, which was edited differently, and that change was kept`,
			},
		]);
		await syncback("apply");
		expect(await fs.readFile(abs("Packages/Lib.luau"))).toBe("return 1");
	});

	it("should keep a file when one mount of it was removed and another left alone, and list the removal", async () => {
		await mountedTwice();
		rojo.say = async () => {
			await fs.delete(mirror("ServerStorage", "Packages", "Lib.luau"));
			return [];
		};

		const plan = await planned();

		expect(plan.changes).toEqual([]);
		expect(plan.unplaced).toMatchObject([
			{
				instance: "ServerStorage/Packages/Lib",
				reason: `its file ${abs("Packages/Lib.luau")} is also ReplicatedStorage/Packages/Lib, which is still there, so the file was kept`,
			},
		]);
	});

	it.each(["dryRun", "apply"] as const)(
		"should say in a %s that an earlier run kept the files it removed, and leave them",
		async (mode) => {
			await prepare(["src/Combat/Server/Combat.luau"]);
			const kept = abs(".rogen-syncback/removed-9-1");
			await fs.writeFile(`${kept}/src/Gone.luau`, "kept");

			const result = await planned(mode);

			expect(result.warnings).toEqual([
				expect.objectContaining({
					code: "syncback.workFolder",
					resource: kept,
				}),
			]);
			expect(await fs.readFile(`${kept}/src/Gone.luau`)).toBe("kept");
		}
	);

	it("should not list an init script's folder as removed while files of it routed elsewhere stay", async () => {
		await prepare([
			"src/Net/init.luau",
			"src/Net/Types.luau",
			"src/Net/Server/Remote.luau",
		]);
		rojo.say = async () => {
			await fs.delete(mirror("ReplicatedStorage", "Shared", "Net"), true);
			return [];
		};

		const plan = await planned();

		expect(plan.changes).toEqual([
			{ kind: "remove", file: abs("src/Net/Types.luau") },
			{ kind: "remove", file: abs("src/Net/init.luau") },
		]);
	});

	it("should not list a folder as removed when another mount of it is still there", async () => {
		await writeFiles(fs, "Packages/Lib.luau");
		await prepare(["src/Combat/Server/Combat.luau"], {
			project: {
				tree: {
					$className: "DataModel",
					ReplicatedStorage: { Packages: { $path: "Packages" } },
					ServerStorage: { Packages: { $path: "Packages" } },
				},
			},
		});
		rojo.say = async () => {
			await fs.delete(mirror("ServerStorage", "Packages"), true);
			return [];
		};

		const plan = await planned();

		expect(plan.changes).toEqual([]);
	});

	it("should skip a file that went away between listing its folder and copying it", async () => {
		await writeFiles(fs, "Packages/Lib.luau", "Packages/Gone.luau");
		await prepare(["src/Combat/Server/Combat.luau"], {
			project: {
				tree: {
					$className: "DataModel",
					ReplicatedStorage: { Packages: { $path: "Packages" } },
				},
			},
		});
		const copy = fs.copyFile.bind(fs);
		fs.copyFile = async (from, to) => {
			if (from === abs("Packages/Gone.luau")) await fs.delete(from);
			return copy(from, to);
		};

		await expect(planned()).resolves.toMatchObject({ changes: [] });
	});

	it("should write nothing when a file is saved while Rojo runs", async () => {
		await prepare(["src/Inventory/Bag@Server.luau"]);
		const file = abs("src/Inventory/Bag@Server.luau");
		rojo.say = async () => {
			await fs.writeFile(file, "saved");
			return [];
		};

		const error = errorOf(await syncback("apply"));

		expect(error.message).toBe(
			`${abs("src/Inventory/Bag@Server.luau")} changed while syncback ran, so nothing was written. Run syncback again.`
		);
		expect(await fs.readFile(file)).toBe("saved");
	});

	it("should stop with an error when a file can't be copied", async () => {
		await prepare(["src/Inventory/Bag@Server.luau"]);
		fs.copyFile = async () => {
			throw new Error("denied");
		};

		const error = errorOf(await syncback());

		expect(error.message).toBe(
			`Syncback could not finish: ${abs("src/Inventory/Bag@Server.luau")}: denied. Run syncback again.`
		);
		expect(rojo.requests).toHaveLength(0);
	});

	it("should say it stopped when a shutdown makes a copy fail", async () => {
		await prepare(["src/Inventory/Bag@Server.luau"]);
		fs.copyFile = async () => {
			lifecycle.shutdown("SIGINT");
			throw new Error("gone");
		};

		const error = errorOf(await syncback());

		expect(error.message).toBe(
			"Syncback stopped before it finished, so nothing was written."
		);
	});

	it("should stop with an error when a folder can't be read for the copy", async () => {
		await writeFiles(fs, "Packages/Lib.luau");
		await prepare(["src/Combat/Server/Combat.luau"], {
			project: {
				tree: {
					$className: "DataModel",
					ReplicatedStorage: { Packages: { $path: "Packages" } },
				},
			},
		});
		const read = fs.readDirectory.bind(fs);
		fs.readDirectory = async (dir) => {
			if (dir === abs("Packages") && (await fs.exists(mirror())))
				throw new Error("locked");
			return read(dir);
		};

		const error = errorOf(await syncback());

		expect(error.message).toBe(
			"Syncback could not finish: locked. Run syncback again."
		);
		expect(rojo.requests).toHaveLength(0);
	});

	it("should write a file once when its mounts were edited the same way", async () => {
		await mountedTwice();
		rojo.say = async () => {
			for (const service of ["ReplicatedStorage", "ServerStorage"])
				await fs.writeFile(
					mirror(service, "Packages", "Lib.luau"),
					"return 1"
				);
			return [];
		};

		const plan = await planned();

		expect(plan.changes).toEqual([
			{ kind: "write", file: abs("Packages/Lib.luau") },
		]);
		expect(plan.unplaced).toEqual([]);
	});

	it("should remove a file once when all its mounts were deleted", async () => {
		await mountedTwice();
		rojo.say = async () => {
			for (const service of ["ReplicatedStorage", "ServerStorage"])
				await fs.delete(mirror(service, "Packages", "Lib.luau"));
			return [];
		};

		const plan = await planned();

		expect(plan.changes).toEqual([
			{ kind: "remove", file: abs("Packages/Lib.luau") },
		]);
		expect(plan.unplaced).toEqual([]);
	});

	it("should keep a file that one mount edited and another deleted", async () => {
		await mountedTwice();
		rojo.say = async () => {
			await fs.delete(
				mirror("ReplicatedStorage", "Packages", "Lib.luau")
			);
			await fs.writeFile(
				mirror("ServerStorage", "Packages", "Lib.luau"),
				"return 2"
			);
			return [];
		};

		const plan = await planned();

		expect(plan.changes).toEqual([
			{ kind: "write", file: abs("Packages/Lib.luau") },
		]);
		expect(plan.unplaced).toMatchObject([
			{
				instance: "ReplicatedStorage/Packages/Lib",
				reason: `its file ${abs("Packages/Lib.luau")} is also ServerStorage/Packages/Lib, which was edited, so the file was kept`,
			},
		]);
		await syncback("apply");
		expect(await fs.readFile(abs("Packages/Lib.luau"))).toBe("return 2");
	});

	it("should delete the files of an instance the place no longer holds, in any layout", async () => {
		await fs.writeFile(abs("src/Inventory/Bag@Server.meta.json"), "{}");
		await prepare([
			"src/Inventory/Bag@Server.luau",
			"src/Inventory/Save@Server.luau",
		]);
		rojo.say = async () => {
			await fs.delete(
				mirror("ServerScriptService", "Inventory", "Bag.luau")
			);
			await fs.delete(
				mirror("ServerScriptService", "Inventory", "Bag.meta.json")
			);
			return [];
		};

		const result = await planned("apply");

		expect(result.changes).toEqual([
			{ kind: "remove", file: abs("src/Inventory/Bag@Server.luau") },
			{ kind: "remove", file: abs("src/Inventory/Bag@Server.meta.json") },
		]);
		expect(await fs.exists(abs("src/Inventory/Bag@Server.luau"))).toBe(
			false
		);
		expect(await fs.exists(abs("src/Inventory/Save@Server.luau"))).toBe(
			true
		);
	});

	it("should write a meta file Rojo adds beside the source file, under its name", async () => {
		await prepare(["src/Inventory/Bag@Server.luau"]);
		rojo.say = async () => {
			await fs.writeFile(
				mirror("ServerScriptService", "Inventory", "Bag.meta.json"),
				"{}"
			);
			return [];
		};

		const plan = await planned();

		expect(plan.changes).toEqual([
			{ kind: "write", file: abs("src/Inventory/Bag@Server.meta.json") },
		]);
	});

	it("should place a new instance beside its siblings, in their style", async () => {
		await prepare([
			"src/Inventory/Bag@Server.luau",
			"src/Inventory/Save@Server.luau",
		]);
		rojo.say = async () => {
			await fs.writeFile(
				mirror("ServerScriptService", "Inventory", "Mail.luau"),
				"return 1"
			);
			return [];
		};

		const plan = await planned();

		expect(plan.changes).toEqual([
			{ kind: "write", file: abs("src/Inventory/Mail@Server.luau") },
		]);
	});

	it("should place a new instance beside its siblings in a folder the mirror keeps apart", async () => {
		await prepare([
			"src/Inventory/Bag@Server.luau",
			"src/Inventory/Rates.model@Server.json",
			"src/Shop/Cart@Server.luau",
		]);
		rojo.say = async () => {
			const tree = JSON.parse(rojo.projectTexts[0]).tree;
			const folder = tree.ServerScriptService.Inventory.$path as string;
			expect(folder).toContain("~kept");
			await fs.writeFile(abs(folder, "Mail.luau"), "return 1");
			return [];
		};

		const plan = await planned();

		expect(plan.unplaced).toEqual([]);
		expect(plan.changes).toEqual([
			{ kind: "write", file: abs("src/Inventory/Mail@Server.luau") },
		]);
	});

	it("should say why an instance has no place, and not write it", async () => {
		await prepare(
			["src/Inventory/Server/Bag.luau", "lib/Inventory/Server/Cart.luau"],
			{ sourcePaths: [abs("src"), abs("lib")] }
		);
		rojo.say = async () => {
			await fs.writeFile(
				mirror("ServerScriptService", "Inventory", "Mail.luau"),
				"return 1"
			);
			return [];
		};

		const plan = await planned();

		expect(plan.changes).toEqual([]);
		expect(plan.unplaced).toMatchObject([
			{
				instance: "ServerScriptService/Inventory/Mail",
				reason: `files beside it are in more than one place, as many in each: ${abs("lib/Inventory/Server")}, ${abs("src/Inventory/Server")}`,
			},
		]);
	});

	it("should write a new folder where routing puts it, and check it lands there", async () => {
		await prepare(["src/Combat/Server/Combat.luau"]);
		rojo.say = async () => {
			await fs.writeFile(
				mirror("ServerScriptService", "Quest", "Main.luau"),
				"return 1"
			);
			return [];
		};

		const result = await planned("apply");

		expect(await fs.readFile(abs("src/Quest/Server/Main.luau"))).toBe(
			"return 1"
		);
		expect(result.changes).toEqual([
			{ kind: "write", file: abs("src/Quest/Server/Main.luau") },
		]);
		expect(result.warnings).toEqual([]);
	});

	it("should write a new feature into the one source path no other config beside it lists", async () => {
		await prepare(["shared/Combat/Server/Combat.luau"], {
			file: abs("game.rogen.json"),
			sourcePaths: [abs("shared"), abs("place")],
		});
		configs.entries = [
			mockEntry({}, abs("game.rogen.json")),
			mockEntry(
				{ sourcePaths: [abs("shared"), abs("lobby")] },
				abs("lobby.rogen.json")
			),
		];
		rojo.say = async () => {
			await fs.writeFile(
				mirror("ServerScriptService", "Quest", "Main.luau"),
				"return 1"
			);
			return [];
		};

		const result = await planned("apply");

		expect(await fs.readFile(abs("place/Quest/Server/Main.luau"))).toBe(
			"return 1"
		);
		expect(result.warnings).toEqual([]);
	});

	it("should not overwrite a file that is already where a new instance would go", async () => {
		await prepare(["src/Combat/Server/Combat.luau"]);
		rojo.say = async () => {
			await fs.writeFile(
				mirror("ServerScriptService", "Quest", "Main.luau"),
				"return 1"
			);
			await fs.writeFile(abs("src/Quest/Server/Main.luau"), "kept");
			return [];
		};

		const plan = await planned();

		expect(plan.changes).toEqual([]);
		expect(plan.unplaced).toMatchObject([
			{ reason: `${abs("src/Quest/Server/Main.luau")} is already there` },
		]);
	});

	it("should place an empty folder the place added", async () => {
		await prepare([
			"src/Inventory/Bag@Server.luau",
			"src/Inventory/Save@Server.luau",
		]);
		rojo.say = async () => {
			await fs.createDirectory(
				mirror("ServerScriptService", "Inventory", "Empty")
			);
			return [];
		};

		await syncback("apply");

		expect(await fs.isDirectory(abs("src/Inventory/Empty@Server"))).toBe(
			true
		);
	});

	it("should change nothing for a folder the project keeps empty that the place still holds empty", async () => {
		await prepare([
			"src/Inventory/Server/.gitkeep",
			"src/Inventory/Shared/Types.luau",
		]);

		const plan = await planned();

		expect(plan.changes).toEqual([]);
		expect(plan.unplaced).toEqual([]);
	});

	it("should remove a route folder it emptied when the place no longer holds its instance", async () => {
		await prepare([
			"src/Inventory/Server/Bag.luau",
			"src/Inventory/Save@Server.luau",
			"src/Inventory/Shared/Types.luau",
		]);
		rojo.say = async () => {
			await fs.delete(mirror("ServerScriptService", "Inventory"), true);
			await writeFiles(
				fs,
				".rogen-syncback/mirror/ServerScriptService/Bags/Bag.luau",
				".rogen-syncback/mirror/ServerScriptService/Bags/Save.luau"
			);
			return [];
		};

		await syncback("apply");

		expect(await fs.exists(abs("src/Inventory/Server"))).toBe(false);
		expect(await fs.exists(abs("src/Inventory/Shared/Types.luau"))).toBe(
			true
		);
	});

	it("should remove the folders above a route folder it emptied up to the source path, and list them as one removal", async () => {
		await prepare([
			"src/Combat/Server/Hit.luau",
			"src/Combat/Server/Damage/Calc.luau",
			"src/Inventory/Shared/Types.luau",
		]);
		rojo.say = async () => {
			await fs.delete(mirror("ServerScriptService", "Combat"), true);
			return [
				`Removing ${path.join(".rogen-syncback", "mirror", "ServerScriptService", "Combat")}`,
			];
		};

		const done = await planned("apply");

		expect(done.changes).toEqual([
			{ kind: "remove", file: abs("src/Combat") },
		]);
		expect(done.listed).toEqual(done.changes);
		expect(await fs.exists(abs("src/Combat"))).toBe(false);
		expect(await fs.isDirectory(abs("src"))).toBe(true);
	});

	it("should keep an empty folder it did not remove in a folder it emptied", async () => {
		await prepare([
			"src/Inventory/Server/Bag.luau",
			"src/Inventory/Save@Server.luau",
		]);
		await fs.createDirectory(abs("src/Inventory/Notes"));
		rojo.say = async () => {
			await fs.delete(mirror("ServerScriptService", "Inventory"), true);
			return [];
		};

		await syncback("apply");

		expect(await fs.exists(abs("src/Inventory/Server"))).toBe(false);
		expect(await fs.isDirectory(abs("src/Inventory/Notes"))).toBe(true);
	});

	it("should keep a route folder it emptied when the place still holds its instance", async () => {
		await prepare([
			"src/Inventory/Server/Bag.luau",
			"src/Inventory/Save@Server.luau",
		]);
		rojo.say = async () => {
			await fs.delete(
				mirror("ServerScriptService", "Inventory", "Bag.luau")
			);
			return [];
		};

		await syncback("apply");

		expect(await fs.isDirectory(abs("src/Inventory/Server"))).toBe(true);
		expect(await fs.exists(abs("src/Inventory/Save@Server.luau"))).toBe(
			true
		);
	});

	it("should mirror a folder the tree mounts too, so a plan writes nothing outside the mirror", async () => {
		await writeFiles(fs, "Packages/Lib.luau");
		await prepare(["src/Combat/Server/Combat.luau"], {
			project: {
				tree: {
					$className: "DataModel",
					ReplicatedStorage: { Packages: { $path: "Packages" } },
				},
			},
		});
		rojo.say = async () => {
			await fs.writeFile(
				mirror("ReplicatedStorage", "Packages", "Lib.luau"),
				"return 2"
			);
			return [];
		};

		const plan = await planned();

		expect(JSON.parse(rojo.projectTexts[0]).tree.ReplicatedStorage).toEqual(
			{
				Packages: {
					$path: ".rogen-syncback/mirror/ReplicatedStorage/Packages",
				},
				Shared: {
					$className: "Folder",
					$path: ".rogen-syncback/mirror/~kept/0",
				},
			}
		);
		expect(plan.changes).toEqual([
			{ kind: "write", file: abs("Packages/Lib.luau") },
		]);
		expect(await fs.readFile(abs("Packages/Lib.luau"))).toBe("");
	});

	describe("where routing puts what it writes", () => {
		const PATTERNS = {
			...ROUTES,
			"*Controller.*": "StarterPlayer/StarterPlayerScripts",
			"*Service.*": "ServerScriptService",
		};
		const CLIENT = ["StarterPlayer", "StarterPlayerScripts"];

		const added = (...files: string[][]) => {
			rojo.say = async () => {
				for (const file of files)
					await fs.writeFile(mirror(...file), "return nil");
				return [];
			};
		};

		const written = async () =>
			(await planned()).changes.map(({ file }) => file).sort();

		it("should write a new instance plain beside files a pattern placed, when its name routes it back there", async () => {
			await prepare(["src/Shop/ShopController.luau"], {
				routes: PATTERNS,
			});
			added([...CLIENT, "Shop", "CartController.luau"]);

			expect(await written()).toEqual([
				abs("src/Shop/CartController.luau"),
			]);
		});

		it("should name the route into a new instance whose plain name a pattern or * would send elsewhere", async () => {
			await prepare(
				["src/Shop/ShopController.luau", "src/Shop/Prices.luau"],
				{ routes: PATTERNS }
			);
			added(
				[...CLIENT, "Shop", "Cart.luau"],
				["ReplicatedStorage", "Shared", "Shop", "PriceService.luau"]
			);

			expect(await written()).toEqual([
				abs("src/Shop/Cart@Client.luau"),
				abs("src/Shop/PriceService@Shared.luau"),
			]);
		});

		it("should leave out what a pattern would take away when no route key names where it is", async () => {
			await prepare(["src/Shop/ShopController.luau"], {
				routes: {
					Server: "ServerScriptService",
					"*Controller.*": "StarterPlayer/StarterPlayerScripts",
					"*": "ReplicatedStorage/Shared",
				},
			});
			added([...CLIENT, "Shop", "Cart.luau"]);

			const plan = await planned();

			expect(plan.changes).toEqual([]);
			expect(plan.unplaced).toMatchObject([
				{
					instance: "StarterPlayer/StarterPlayerScripts/Shop/Cart",
					reason: `routing would read ${abs("src/Shop/Cart.luau")} as ReplicatedStorage/Shared/Shop/Cart; rename it in Studio`,
				},
			]);
		});

		it("should name the route into a new folder when a file in it, or its init script, would follow a pattern elsewhere", async () => {
			await prepare(
				["src/Shop/Prices.luau", "src/Shop/ShopController.luau"],
				{ routes: PATTERNS }
			);
			added(
				["ReplicatedStorage", "Shared", "Shop", "Hud", "init.luau"],
				[
					"ReplicatedStorage",
					"Shared",
					"Shop",
					"Hud",
					"HudController.luau",
				],
				[...CLIENT, "Shop", "CartController", "init.luau"],
				[...CLIENT, "Shop", "CartController", "Items.luau"]
			);

			expect(await written()).toEqual([
				abs("src/Shop/CartController@Client/Items.luau"),
				abs("src/Shop/CartController@Client/init.luau"),
				abs("src/Shop/Hud@Shared/HudController.luau"),
				abs("src/Shop/Hud@Shared/init.luau"),
			]);
		});

		it("should name the route into a new folder that holds only a meta file, which a pattern's files beside it would send elsewhere", async () => {
			await prepare(
				["src/Shop/Prices.luau", "src/Shop/ShopController.luau"],
				{ routes: PATTERNS }
			);
			rojo.say = async () => {
				await fs.writeFile(
					mirror(...CLIENT, "Shop", "Settings", "init.meta.json"),
					'{"className":"Configuration"}'
				);
				return [];
			};

			const plan = await planned();

			expect(plan.unplaced).toEqual([]);
			expect(plan.changes.map(({ file }) => file)).toEqual([
				abs("src/Shop/Settings@Client/init.meta.json"),
			]);
		});

		it("should write a new child of a folder script plainly beside it, as no pattern takes the script from its folder", async () => {
			await prepare(["src/Input/InputController/init.luau"], {
				routes: PATTERNS,
			});
			added([
				"ReplicatedStorage",
				"Shared",
				"Input",
				"InputController",
				"Keys.luau",
			]);

			expect(await written()).toEqual([
				abs("src/Input/InputController/Keys.luau"),
			]);
		});

		it.each([
			["Foo@Server", ["Foo@Server.luau"]],
			["^Odd", ["^Odd.luau"]],
			["(Group)", ["(Group)", "In.luau"]],
			["Server", ["Server", "In.luau"]],
		])(
			"should leave out %s beside files suffixes route, as routing would read the name as a route",
			async (name, file) => {
				await prepare(["src/Inventory/Bag@Server.luau"]);
				added(["ServerScriptService", "Inventory", ...file]);

				const plan = await planned();

				expect(plan.changes).toEqual([]);
				expect(plan.unplaced).toMatchObject([
					{ instance: `ServerScriptService/Inventory/${name}` },
				]);
			}
		);

		it("should leave out a name routing reads as a route where Rojo wrote it in place", async () => {
			await prepare(["src/Inventory/Server/Bag.luau"]);
			added(["ServerScriptService", "Inventory", "Save@Client.luau"]);

			const plan = await planned();

			expect(plan.changes).toEqual([]);
			expect(plan.unplaced).toMatchObject([
				{ instance: "ServerScriptService/Inventory/Save@Client" },
			]);
		});

		it("should take an @ that names no route key", async () => {
			await prepare(["src/Shop/ShopService@Server.luau"]);
			added(["ServerScriptService", "Shop", "Bar@Zed.luau"]);

			const plan = await planned();
			expect(plan.unplaced).toEqual([]);
			expect(plan.changes.map(({ file }) => file)).toEqual([
				abs("src/Shop/Bar@Zed@Server.luau"),
			]);
		});

		it("should take a folder named after a route key inside a routing folder, which it outranks", async () => {
			await prepare(["src/Inventory/Server/Bag.luau"]);
			added(["ServerScriptService", "Inventory", "Client", "In.luau"]);

			expect(await written()).toEqual([
				abs("src/Inventory/Server/Client/In.luau"),
			]);
		});
	});

	describe("with a node that has no $path", () => {
		const tree = {
			$className: "DataModel",
			ReplicatedStorage: {
				Remotes: {
					$className: "Folder",
					Hit: { $className: "RemoteEvent" },
				},
			},
		};

		beforeEach(async () => {
			await prepare(["src/Combat/Server/Combat.luau"], {
				project: { tree },
			});
			await fs.writeFile(
				abs("default.rogen.json"),
				JSON.stringify({ tree }, undefined, "\t")
			);
		});

		const writeIntoNode = async (
			node: readonly string[],
			file: string,
			text: string
		) => {
			let found = JSON.parse(rojo.projectTexts[0]).tree;
			for (const name of node) found = found[name];
			await fs.writeFile(path.join(abs(found.$path), file), text);
		};

		it("should add an instance Rojo wrote there to that node in the config's tree", async () => {
			rojo.say = async () => {
				await writeIntoNode(
					["ReplicatedStorage", "Remotes"],
					"Buy.model.json",
					JSON.stringify({ className: "RemoteEvent" })
				);
				return [];
			};

			const done = await planned("apply");

			expect(done.changes).toEqual([
				{ kind: "write", file: abs("default.rogen.json") },
			]);
			expect(done.unplaced).toEqual([]);
			expect(
				JSON.parse(await fs.readFile(abs("default.rogen.json"))).tree
			).toEqual({
				...tree,
				ReplicatedStorage: {
					Remotes: {
						...tree.ReplicatedStorage.Remotes,
						Buy: { $className: "RemoteEvent" },
					},
				},
			});
		});

		it("should still add an instance Rojo wrote there when the project file Rojo rewrote can't be read", async () => {
			rojo.say = async () => {
				await writeIntoNode(
					["ReplicatedStorage", "Remotes"],
					"Buy.model.json",
					JSON.stringify({ className: "RemoteEvent" })
				);
				await fs.writeFile(abs("rogen-syncback.project.json"), "{");
				return [];
			};

			const done = await planned("apply");

			expect(done.unplaced).toEqual([
				{
					instance: config.projectName,
					reason: "the project file Rojo rewrote could not be read, so its tree changes are not written",
				},
			]);
			expect(
				JSON.parse(await fs.readFile(abs("default.rogen.json"))).tree
					.ReplicatedStorage.Remotes.Buy
			).toEqual({ $className: "RemoteEvent" });
		});

		it("should list what it would write into the tree when the config can't be read", async () => {
			rojo.say = async () => {
				await writeIntoNode(
					["ReplicatedStorage", "Remotes"],
					"Buy.model.json",
					JSON.stringify({ className: "RemoteEvent" })
				);
				const project = JSON.parse(rojo.projectTexts[0]);
				project.tree.$attributes = { Mode: "test" };
				await fs.writeFile(
					abs("rogen-syncback.project.json"),
					JSON.stringify(project)
				);
				await fs.delete(abs("default.rogen.json"));
				return [];
			};

			const plan = await planned();

			expect(plan.changes).toEqual([]);
			expect(plan.unplaced).toEqual([
				{
					instance: config.projectName,
					reason: `${config.file} could not be read`,
				},
				{
					instance: "ReplicatedStorage/Remotes/Buy",
					reason: `${config.file} could not be read`,
				},
			]);
		});

		it("should say that a node Rojo added with a $path under a node of the tree has no place", async () => {
			rojo.say = async () => {
				const project = JSON.parse(rojo.projectTexts[0]);
				project.tree.ReplicatedStorage.Remotes.Kit = { $path: "kit" };
				await fs.writeFile(
					abs("rogen-syncback.project.json"),
					JSON.stringify(project)
				);
				return [];
			};

			const plan = await planned();

			expect(plan.unplaced).toMatchObject([
				{ instance: "ReplicatedStorage/Remotes/Kit" },
			]);
		});

		it("should say how to keep an instance there that the tree can't describe, and write nothing for it", async () => {
			rojo.say = async () => {
				await writeIntoNode(
					["ReplicatedStorage", "Remotes"],
					"Run.server.luau",
					"print(1)"
				);
				return [];
			};

			const plan = await planned();

			expect(plan.changes).toEqual([]);
			expect(plan.unplaced).toEqual([
				{
					instance: "ReplicatedStorage/Remotes/Run",
					reason: `Rojo writes it as Run.server.luau, but its parent ReplicatedStorage/Remotes is a tree node with no $path; give it a $path, or create the file by hand`,
				},
			]);
		});
	});

	describe("with a compiledPath", () => {
		const compiled = async () => {
			await writeFiles(
				fs,
				"Packages/Lib.luau",
				"dist/Combat/Server/Combat.luau",
				"dist/Combat/Server/Hit.luau"
			);
			await prepare(
				["src/Combat/Server/Combat.luau", "src/Combat/Server/Hit.luau"],
				{
					compiledPath: abs("dist"),
					project: {
						tree: {
							$className: "DataModel",
							ReplicatedStorage: {
								Packages: { $path: "Packages" },
							},
						},
					},
				}
			);
		};

		it("should name the meta of a custom-language file the tree mounts as Rojo reads it", async () => {
			await prepare(
				["src/Combat/Server/Combat.luau", "Vendor/Boot.server.lang"],
				{
					compiledPath: abs("dist"),
					project: {
						syncRules: [
							{
								pattern: "*.lang",
								use: "moduleScript",
								suffix: ".lang",
							},
						],
						tree: {
							$className: "DataModel",
							ServerStorage: {
								Boot: { $path: "Vendor/Boot.server.lang" },
							},
						},
					},
				}
			);
			rojo.say = async () => {
				await fs.writeFile(
					mirror("~kept", "0", "Boot.server.meta.json"),
					"{}"
				);
				return [];
			};

			const plan = await planned();

			expect(plan.changes).toEqual([
				{ kind: "write", file: abs("Vendor/Boot.server.meta.json") },
			]);
		});

		it("should list as removed the module a project file defines when Studio removes it, and run Rojo again without its node", async () => {
			await writeFiles(
				fs,
				"dist/Inventory/init@Server.luau",
				"dist/Inventory/Bag@Server.luau"
			);
			await prepare(
				[
					"src/Inventory/init@Server.luau",
					"src/Inventory/Bag@Server.luau",
				],
				{ compiledPath: abs("dist") }
			);
			rojo.say = async () =>
				rojo.requests.length === 1
					? new DiagnosticsError([
							{
								...errorDiagnostic(
									"rojo.commandFailed",
									{
										resource: abs(
											"rogen-syncback.project.json"
										),
									},
									"Rojo couldn't sync back into this project:"
								),
								details: [
									"Failed to syncback because The child 'Inventory' of Instance 'ServerScriptService' is present only in a project file, and not the provided file.",
								],
							},
						])
					: [];

			const plan = await planned();

			const tree = (at: number) =>
				JSON.parse(rojo.projectTexts[at]).tree.ServerScriptService;
			expect(tree(0).Inventory).toBeDefined();
			expect(tree(1).Inventory).toBeUndefined();
			expect(plan.changes).toEqual([]);
			expect(plan.compiled).toEqual([
				{ instance: "ServerScriptService/Inventory", kind: "removed" },
			]);
		});

		it("should plan on when a tool rewrites compiled code while Rojo runs", async () => {
			await compiled();
			rojo.say = async () => {
				await fs.writeFile(abs("dist/Combat/Server/Hit.luau"), "built");
				await fs.writeFile(
					mirror("ReplicatedStorage", "Packages", "Lib.luau"),
					"return 2"
				);
				return [];
			};

			const plan = await planned();

			expect(plan.changes).toEqual([
				{ kind: "write", file: abs("Packages/Lib.luau") },
			]);
		});

		it("should plan on when a tool deletes compiled code while Rojo runs", async () => {
			await compiled();
			rojo.say = async () => {
				await fs.delete(abs("dist/Combat/Server/Hit.luau"));
				return [];
			};

			await expect(planned()).resolves.toMatchObject({ changes: [] });
		});

		it("should write an edit to a folder the tree mounts", async () => {
			await compiled();
			rojo.say = async () => {
				await fs.writeFile(
					mirror("ReplicatedStorage", "Packages", "Lib.luau"),
					"return 2"
				);
				return [];
			};

			const result = await planned("apply");

			expect(result.changes).toEqual([
				{ kind: "write", file: abs("Packages/Lib.luau") },
			]);
			expect(await fs.readFile(abs("Packages/Lib.luau"))).toBe(
				"return 2"
			);
		});

		it("should list an edit to compiled code, and write nothing into the compiled path", async () => {
			await compiled();
			rojo.say = async () => {
				await fs.writeFile(
					mirror("ServerScriptService", "Combat", "Combat.luau"),
					"return 2"
				);
				return [];
			};

			const result = await planned("apply");

			expect(result.changes).toEqual([]);
			expect(result.unplaced).toEqual([]);
			expect(result.compiled).toEqual([
				{
					instance: "ServerScriptService/Combat/Combat",
					kind: "changed",
				},
			]);
			expect(
				await fs.readFile(abs("dist/Combat/Server/Combat.luau"))
			).toBe("");
		});

		it("should list a removed and a new script, and write neither", async () => {
			await compiled();
			rojo.say = async () => {
				await fs.delete(
					mirror("ServerScriptService", "Combat", "Hit.luau")
				);
				await fs.writeFile(
					mirror("ServerScriptService", "Combat", "Loot.luau"),
					"return 1"
				);
				return [];
			};

			const result = await planned("apply");

			expect(result.changes).toEqual([]);
			expect(result.unplaced).toEqual([]);
			expect(result.compiled).toEqual([
				{ instance: "ServerScriptService/Combat/Hit", kind: "removed" },
				{ instance: "ServerScriptService/Combat/Loot", kind: "added" },
			]);
			expect(await fs.exists(abs("dist/Combat/Server/Hit.luau"))).toBe(
				true
			);
			expect(await fs.exists(abs("src/Combat/Server/Loot.luau"))).toBe(
				false
			);
		});

		it("should list a property Rojo wrote beside a compiled script as a change to that script", async () => {
			await compiled();
			rojo.say = async () => {
				await fs.writeFile(
					mirror("ServerScriptService", "Combat", "Combat.meta.json"),
					"{}"
				);
				return [];
			};

			const result = await planned("apply");

			expect(result.compiled).toEqual([
				{
					instance: "ServerScriptService/Combat/Combat",
					kind: "changed",
				},
			]);
		});

		it("should list a removed folder once, and not each script in it", async () => {
			await compiled();
			rojo.say = async () => {
				await fs.delete(mirror("ServerScriptService", "Combat"), true);
				return [];
			};

			const result = await planned("apply");

			expect(result.compiled).toEqual([
				{ instance: "ServerScriptService/Combat", kind: "removed" },
			]);
		});

		it("should list a property set on a compiled folder as a change, beside the changes in it", async () => {
			await compiled();
			rojo.say = async () => {
				await fs.writeFile(
					mirror("ServerScriptService", "Combat", "init.meta.json"),
					'{"attributes":{"Level":3}}'
				);
				await fs.delete(
					mirror("ServerScriptService", "Combat", "Hit.luau")
				);
				return [];
			};

			const result = await planned("apply");

			expect(result.compiled).toEqual([
				{ instance: "ServerScriptService/Combat", kind: "changed" },
				{ instance: "ServerScriptService/Combat/Hit", kind: "removed" },
			]);
		});

		it("should list a compiled script Rojo writes in another form as changed, not removed", async () => {
			await compiled();
			rojo.say = async () => {
				await fs.delete(
					mirror("ServerScriptService", "Combat", "Combat.luau")
				);
				await fs.writeFile(
					mirror(
						"ServerScriptService",
						"Combat",
						"Combat",
						"init.luau"
					),
					"return 2"
				);
				return [];
			};

			const result = await planned("apply");

			expect(result.compiled).toEqual([
				{
					instance: "ServerScriptService/Combat/Combat",
					kind: "changed",
				},
			]);
		});

		it("should list a change inside a changed module too", async () => {
			await writeFiles(
				fs,
				"dist/Combat/Server/Mod/init.luau",
				"dist/Combat/Server/Mod/Child.luau"
			);
			await prepare(
				[
					"src/Combat/Server/Mod/init.luau",
					"src/Combat/Server/Mod/Child.luau",
				],
				{ compiledPath: abs("dist") }
			);
			rojo.say = async () => {
				await fs.writeFile(
					mirror("ServerScriptService", "Combat", "Mod", "init.luau"),
					"return 2"
				);
				await fs.writeFile(
					mirror(
						"ServerScriptService",
						"Combat",
						"Mod",
						"Child.luau"
					),
					"return 2"
				);
				return [];
			};

			const result = await planned("apply");

			expect(result.compiled).toEqual([
				{ instance: "ServerScriptService/Combat/Mod", kind: "changed" },
				{
					instance: "ServerScriptService/Combat/Mod/Child",
					kind: "changed",
				},
			]);
		});

		it("should list a property set in Studio on an instance routing made, and write no meta for it", async () => {
			await compiled();
			await fs.writeFile(
				abs("default.rogen.json"),
				JSON.stringify({
					tree: {
						$className: "DataModel",
						ReplicatedStorage: { Packages: { $path: "Packages" } },
					},
				})
			);
			rojo.say = async () => {
				const project = JSON.parse(rojo.projectTexts[0]);
				project.tree.ServerScriptService.$attributes = { Level: 3 };
				await fs.writeFile(
					abs("rogen-syncback.project.json"),
					JSON.stringify(project)
				);
				return [];
			};

			const plan = await planned();

			expect(plan.changes).toEqual([]);
			expect(plan.unplaced).toEqual([
				{
					instance: "ServerScriptService",
					reason: `a property or attribute changed in Studio, and routing made it, so the tree has no node for it; add one`,
				},
			]);
		});

		it("should say why a new instance has no place, as without a compiled path", async () => {
			await prepare(
				[
					"src/Inventory/Server/Bag.luau",
					"lib/Inventory/Server/Cart.luau",
				],
				{
					sourcePaths: [abs("src"), abs("lib")],
					compiledPath: abs("dist"),
				}
			);
			rojo.say = async () => {
				await fs.writeFile(
					mirror("ServerScriptService", "Inventory", "Mail.luau"),
					"return 1"
				);
				return [];
			};

			const plan = await planned();

			expect(plan.compiled).toEqual([]);
			expect(plan.unplaced).toMatchObject([
				{
					instance: "ServerScriptService/Inventory/Mail",
					reason: `files beside it are in more than one place, as many in each: ${abs("lib/Inventory/Server")}, ${abs("src/Inventory/Server")}`,
				},
			]);
		});
	});

	it("should keep the files an ignore glob left out when it removes a folder", async () => {
		await writeFiles(fs, "vendor/kit/A.luau", "vendor/kit/A.spec.luau");
		await prepare(["src/Combat/Server/Combat.luau"], {
			project: {
				tree: {
					$className: "DataModel",
					ReplicatedStorage: { Kit: { $path: "vendor/kit" } },
				},
				globIgnorePaths: ["**/*.spec.luau"],
			},
		});
		rojo.say = async () => {
			await fs.delete(mirror("ReplicatedStorage", "Kit"), true);
			return [];
		};

		await syncback("apply");

		expect(await fs.exists(abs("vendor/kit/A.luau"))).toBe(false);
		expect(await fs.exists(abs("vendor/kit/A.spec.luau"))).toBe(true);
	});

	it("should remove a folder inside a mounted folder once Rojo emptied it", async () => {
		await writeFiles(fs, "Packages/Kit/.gitkeep");
		await prepare(["src/Combat/Server/Combat.luau"], {
			project: {
				tree: {
					$className: "DataModel",
					ReplicatedStorage: { Packages: { $path: "Packages" } },
				},
			},
		});
		rojo.say = async () => {
			await fs.delete(
				mirror("ReplicatedStorage", "Packages", "Kit"),
				true
			);
			await fs.writeFile(
				mirror("ReplicatedStorage", "Packages", "Kit.rbxm"),
				"model"
			);
			return [];
		};

		await syncback("apply");

		expect(await fs.exists(abs("Packages/Kit"))).toBe(false);
		expect(await fs.readFile(abs("Packages/Kit.rbxm"))).toBe("model");
	});

	it("should copy a file syncback's ignorePaths name, since Rojo still reads it", async () => {
		await writeFiles(fs, "vendor/kit/init.luau");
		await prepare(["src/Combat/Server/Combat.luau"], {
			project: {
				tree: {
					$className: "DataModel",
					ReplicatedStorage: { Kit: { $path: "vendor/kit" } },
				},
				syncbackRules: { ignorePaths: ["**/kit/*.luau"] },
			},
		});
		let copied = false;
		rojo.say = async () => {
			copied = await fs.exists(
				mirror("ReplicatedStorage", "Kit", "init.luau")
			);
			return [];
		};

		await syncback();

		expect(copied).toBe(true);
	});

	it.each([
		[undefined, []],
		[true, []],
		[false, [{ kind: "write", file: abs("vendor/kit/Gen") }]],
	])(
		"should take a folder an ignorePaths glob ending in /** names as ignored unless createIgnoreDirPaths is false (%s)",
		async (createIgnoreDirPaths, changes) => {
			await writeFiles(fs, "vendor/kit/init.luau");
			await prepare(["src/Combat/Server/Combat.luau"], {
				project: {
					tree: {
						$className: "DataModel",
						ReplicatedStorage: { Kit: { $path: "vendor/kit" } },
					},
					syncbackRules: {
						ignorePaths: ["vendor/kit/Gen/**"],
						...(createIgnoreDirPaths !== undefined && {
							createIgnoreDirPaths,
						}),
					},
				},
			});
			rojo.say = async () => {
				await fs.createDirectory(
					mirror("ReplicatedStorage", "Kit", "Gen")
				);
				return [];
			};

			const plan = await planned();

			expect(plan.changes).toEqual(changes);
		}
	);

	describe("with a plain Rojo project", () => {
		const said = [
			"Writing to the file system...",
			"Writing src",
			"Writing src/A.luau",
			"Removing src/B.luau",
		];

		beforeEach(async () => {
			await fs.writeFile(abs("default.project.json"), "{}");
			await fs.createDirectory(abs("src"));
			config = configOf({ file: abs("default.project.json") });
			request = {
				selection: selectionOf(config),
				project: config,
				input: "game.rbxl",
				cwd: "/repo",
			};
			rojo.say = async () => said;
		});

		it("should plan with Rojo's own dry run on the project file, listing every line and changing what holds no other", async () => {
			const plan = await planned();

			expect(rojo.requests).toHaveLength(1);
			expect(rojo.requests[0]).toMatchObject({
				flags: [
					"--input",
					"game.rbxl",
					"--non-interactive",
					"--dry-run",
					"--list",
				],
				projectFile: abs("default.project.json"),
			});
			expect(plan).toMatchObject({
				project: config,
				changes: [
					{ kind: "write", file: abs("src/A.luau") },
					{ kind: "remove", file: abs("src/B.luau") },
				],
				listed: [
					{ kind: "write", file: abs("src") },
					{ kind: "write", file: abs("src/A.luau") },
					{ kind: "remove", file: abs("src/B.luau") },
				],
				unplaced: [],
				compiled: [],
			});
		});

		it("should fail with Rojo's error when its dry run fails", async () => {
			const failure = new DiagnosticsError([
				errorDiagnostic("rojo.failed", { resource: "/repo" }, "no"),
			]);
			rojo.say = async () => failure;

			const outcome = await syncback();

			expect(errorOf(outcome)).toBe(failure);
		});

		it("should ask with Rojo's dry run, and run its syncback on a yes", async () => {
			const shown: SyncbackPlan[] = [];

			const outcome = await syncback({
				confirm: async (plan) => {
					shown.push(plan);
					return true;
				},
			});

			expect(shown.map(({ changes }) => changes)).toEqual([
				[
					{ kind: "write", file: abs("src/A.luau") },
					{ kind: "remove", file: abs("src/B.luau") },
				],
			]);
			expect(rojo.requests.map(({ flags }) => flags)).toEqual([
				[
					"--input",
					"game.rbxl",
					"--non-interactive",
					"--dry-run",
					"--list",
				],
				["--input", "game.rbxl", "--non-interactive", "--list"],
			]);
			expect(outcome).toMatchObject({ kind: "written", asked: true });
		});

		it("should not run Rojo's syncback on a no", async () => {
			const outcome = await syncback({ confirm: async () => false });

			expect(rojo.requests).toHaveLength(1);
			expect(outcome).toMatchObject({ kind: "declined", asked: true });
		});

		it("should fail with Rojo's error when its syncback fails", async () => {
			const failure = new DiagnosticsError([
				errorDiagnostic("rojo.failed", { resource: "/repo" }, "no"),
			]);
			rojo.say = async () => failure;

			const outcome = await syncback("apply");

			expect(errorOf(outcome)).toBe(failure);
		});

		it("should run Rojo's syncback on the project file as it is", async () => {
			const done = await planned("apply");

			expect(rojo.requests[0].flags).toEqual([
				"--input",
				"game.rbxl",
				"--non-interactive",
				"--list",
			]);
			expect(done).toEqual({
				project: config,
				changes: [
					{ kind: "write", file: abs("src/A.luau") },
					{ kind: "remove", file: abs("src/B.luau") },
				],
				listed: [
					{ kind: "write", file: abs("src") },
					{ kind: "write", file: abs("src/A.luau") },
					{ kind: "remove", file: abs("src/B.luau") },
				],
				unplaced: [],
				compiled: [],
				leftBehind: [],
				warnings: [],
			});
		});
	});

	describe("with a property set on the folder of a feature", () => {
		const meta = '{"attributes":{"Owner":"you"}}';

		const writeMeta = (...instancePath: string[]) =>
			fs.writeFile(mirror(...instancePath, "init.meta.json"), meta);

		const rewriteNodes = async (
			attributes: Record<string, unknown>,
			...nodes: string[][]
		) => {
			const project = JSON.parse(rojo.projectTexts[0]);
			for (const node of nodes) {
				let found = project.tree;
				for (const name of node) found = found[name];
				found.$attributes = attributes;
			}
			await fs.writeFile(
				abs("rogen-syncback.project.json"),
				JSON.stringify(project)
			);
		};

		it("should write the meta Rojo wrote in its routing folder into the feature folder", async () => {
			await prepare(["src/Combat/Server/Main.server.luau"]);
			rojo.say = async () => {
				await writeMeta("ServerScriptService", "Combat");
				return [];
			};

			const done = await planned("apply");

			expect(done.changes).toEqual([
				{ kind: "write", file: abs("src/Combat/init.meta.json") },
			]);
			expect(done.unplaced).toEqual([]);
			expect(await fs.readFile(abs("src/Combat/init.meta.json"))).toBe(
				meta
			);
			expect(
				await fs.exists(abs("src/Combat/Server/init.meta.json"))
			).toBe(false);
		});

		it("should write the meta of a feature written only in names that spell the route into its folder", async () => {
			await prepare([
				"src/Inventory/Bag@Server.luau",
				"src/Inventory/Save@Server.luau",
			]);
			rojo.say = async () => {
				await writeMeta("ServerScriptService", "Inventory");
				return [];
			};

			const plan = await planned();

			expect(plan.changes).toEqual([
				{ kind: "write", file: abs("src/Inventory/init.meta.json") },
			]);
			expect(plan.unplaced).toEqual([]);
		});

		it("should list a property set on one of the instances a feature folder makes, as its meta sets every one", async () => {
			await prepare([
				"src/Inventory/Server/Bag.luau",
				"src/Inventory/Shared/Item.luau",
			]);
			rojo.say = async () => {
				await writeMeta("ServerScriptService", "Inventory");
				return [];
			};

			const plan = await planned();

			expect(plan.changes).toEqual([]);
			expect(plan.unplaced).toMatchObject([
				{
					instance: "ServerScriptService/Inventory",
					reason: `${abs("src/Inventory/init.meta.json")} would also set it on ReplicatedStorage/Shared/Inventory; set it on all of them in Studio, or edit ${abs("src/Inventory/init.meta.json")}`,
				},
			]);
		});

		it("should write a property set on the instance an init script makes into the meta beside it", async () => {
			await prepare(["src/Net/init.luau", "src/Net/Types.luau"]);
			await fs.writeFile(
				abs("default.rogen.json"),
				'{"tree":{"$className":"DataModel"}}'
			);
			rojo.say = async () => {
				await rewriteNodes({ Owner: "you" }, [
					"ReplicatedStorage",
					"Shared",
					"Net",
				]);
				return [];
			};

			const plan = await planned();

			expect(plan.changes).toEqual([
				{ kind: "write", file: abs("src/Net/init.meta.json") },
			]);
			expect(plan.unplaced).toEqual([]);
		});

		it("should write a property set alike on every instance a feature folder makes into its meta", async () => {
			await prepare([
				"src/Inventory/Server/Bag.luau",
				"src/Inventory/Shared/Item.luau",
			]);
			rojo.say = async () => {
				await writeMeta("ServerScriptService", "Inventory");
				await writeMeta("ReplicatedStorage", "Shared", "Inventory");
				return [];
			};

			const plan = await planned();

			expect(plan.changes).toEqual([
				{ kind: "write", file: abs("src/Inventory/init.meta.json") },
			]);
			expect(plan.unplaced).toEqual([]);
		});

		it("should edit the feature's meta when Rojo changed what it set on the feature's instance", async () => {
			await prepare([
				"src/Combat/Server/Main.server.luau",
				"src/Combat/init.meta.json",
			]);
			await fs.writeFile(
				abs("src/Combat/init.meta.json"),
				'{\n\t"attributes": { "Owner": "me" }\n}\n'
			);
			await fs.writeFile(
				abs("default.rogen.json"),
				'{"tree":{"$className":"DataModel"}}'
			);
			await writeServiceOf(fs).write(request.selection);
			rojo.say = async () => {
				await rewriteNodes({ Owner: "you" }, [
					"ServerScriptService",
					"Combat",
				]);
				return [];
			};

			const done = await planned("apply");

			expect(done.unplaced).toEqual([]);
			expect(done.changes).toEqual([
				{ kind: "write", file: abs("src/Combat/init.meta.json") },
			]);
			expect(await fs.readFile(abs("src/Combat/init.meta.json"))).toBe(
				'{\n\t"attributes": { "Owner": "you" }\n}\n'
			);
		});

		const withFeatureMeta = async (
			text: string,
			spec: Parameters<typeof configOf>[0] = {}
		) => {
			await prepare(
				[
					"src/Combat/Server/Main.server.luau",
					"src/Combat/init.meta.json",
				],
				spec
			);
			await fs.writeFile(abs("src/Combat/init.meta.json"), text);
			await fs.writeFile(
				abs("default.rogen.json"),
				'{"tree":{"$className":"DataModel"}}'
			);
			await writeServiceOf(fs).write(request.selection);
		};

		it("should take a key off the feature's meta when Rojo took it off the feature's instance", async () => {
			await withFeatureMeta('{"attributes":{"Owner":"me"}}');
			rojo.say = async () => {
				const project = JSON.parse(rojo.projectTexts[0]);
				delete project.tree.ServerScriptService.Combat.$attributes;
				await fs.writeFile(
					abs("rogen-syncback.project.json"),
					JSON.stringify(project)
				);
				return [];
			};

			const done = await planned("apply");

			expect(done.changes).toEqual([
				{ kind: "write", file: abs("src/Combat/init.meta.json") },
			]);
			expect(
				JSON.parse(await fs.readFile(abs("src/Combat/init.meta.json")))
			).toEqual({});
		});

		it("should take a key Rojo took off the feature's instance off its meta.json when a meta.jsonc sits beside it", async () => {
			await withFeatureMeta('{"attributes":{"Owner":"me"}}');
			await fs.writeFile(
				abs("src/Combat/init.meta.jsonc"),
				'{"ignoreUnknownInstances":true}'
			);
			rojo.say = async () => {
				const project = JSON.parse(rojo.projectTexts[0]);
				delete project.tree.ServerScriptService.Combat.$attributes;
				await fs.writeFile(
					abs("rogen-syncback.project.json"),
					JSON.stringify(project)
				);
				return [];
			};

			const done = await planned("apply");

			expect(done.changes).toEqual([
				{ kind: "write", file: abs("src/Combat/init.meta.json") },
			]);
			expect(
				JSON.parse(await fs.readFile(abs("src/Combat/init.meta.json")))
			).toEqual({});
			expect(
				JSON.parse(await fs.readFile(abs("src/Combat/init.meta.jsonc")))
			).toEqual({ ignoreUnknownInstances: true });
		});

		it("should leave a feature's meta alone where an ignore glob matches it when Rojo changed what it set", async () => {
			await withFeatureMeta('{"attributes":{"Owner":"me"}}', {
				project: {
					tree: { $className: "DataModel" },
					syncbackRules: {
						ignorePaths: ["src/Combat/init.meta.json"],
					},
				},
			});
			rojo.say = async () => {
				await rewriteNodes({ Owner: "you" }, [
					"ServerScriptService",
					"Combat",
				]);
				return [];
			};

			const plan = await planned();

			expect(plan.changes).toEqual([]);
			expect(plan.unplaced).toEqual([
				{
					instance: "ServerScriptService/Combat",
					reason: `${abs("src/Combat/init.meta.json")} matches an ignore glob of the project, so it is left alone`,
				},
			]);
		});

		it("should write into the feature's meta.jsonc, keeping its comments and other keys", async () => {
			await prepare([
				"src/Combat/Server/Main.server.luau",
				"src/Combat/init.meta.jsonc",
			]);
			await fs.writeFile(
				abs("src/Combat/init.meta.jsonc"),
				'{\n\t// kept\n\t"ignoreUnknownInstances": true\n}\n'
			);
			await writeServiceOf(fs).write(request.selection);
			rojo.say = async () => {
				await writeMeta("ServerScriptService", "Combat");
				return [];
			};

			const done = await planned("apply");

			expect(done.changes).toEqual([
				{ kind: "write", file: abs("src/Combat/init.meta.jsonc") },
			]);
			const text = await fs.readFile(abs("src/Combat/init.meta.jsonc"));
			expect(text).toContain("// kept");
			expect(text).toContain('"ignoreUnknownInstances": true');
			expect(text).toContain('"Owner": "you"');
			expect(await fs.exists(abs("src/Combat/init.meta.json"))).toBe(
				false
			);
		});

		it("should move what Rojo wrote from the feature's meta.json into its meta.jsonc", async () => {
			await prepare([
				"src/Combat/Server/Main.server.luau",
				"src/Combat/init.meta.json",
				"src/Combat/init.meta.jsonc",
			]);
			await fs.writeFile(
				abs("src/Combat/init.meta.json"),
				'{"attributes":{"Owner":"me"},"ignoreUnknownInstances":true}'
			);
			await fs.writeFile(abs("src/Combat/init.meta.jsonc"), "{}");
			await writeServiceOf(fs).write(request.selection);
			rojo.say = async () => {
				await writeMeta("ServerScriptService", "Combat");
				return [];
			};

			const done = await planned("apply");

			expect(done.changes).toEqual([
				{ kind: "write", file: abs("src/Combat/init.meta.jsonc") },
				{ kind: "write", file: abs("src/Combat/init.meta.json") },
			]);
			expect(
				JSON.parse(await fs.readFile(abs("src/Combat/init.meta.jsonc")))
			).toEqual(JSON.parse(meta));
			expect(
				JSON.parse(await fs.readFile(abs("src/Combat/init.meta.json")))
			).toEqual({ ignoreUnknownInstances: true });
		});

		it("should leave a feature's meta alone where an ignore glob matches it", async () => {
			await prepare(["src/Combat/Server/Main.server.luau"], {
				project: {
					tree: { $className: "DataModel" },
					syncbackRules: {
						ignorePaths: ["src/Combat/init.meta.json"],
					},
				},
			});
			rojo.say = async () => {
				await writeMeta("ServerScriptService", "Combat");
				return [];
			};

			const plan = await planned();

			expect(plan.changes).toEqual([]);
			expect(plan.unplaced).toMatchObject([
				{
					instance: "ServerScriptService/Combat",
					reason: `${abs("src/Combat/init.meta.json")} matches an ignore glob of the project, so it is left alone`,
				},
			]);
		});

		it("should list a change Rojo made on one of the instances whose feature meta sets several", async () => {
			await prepare([
				"src/Inventory/Server/Bag.luau",
				"src/Inventory/Shared/Item.luau",
				"src/Inventory/init.meta.json",
			]);
			await fs.writeFile(
				abs("src/Inventory/init.meta.json"),
				'{"attributes":{"Owner":"me"}}'
			);
			await fs.writeFile(
				abs("default.rogen.json"),
				'{"tree":{"$className":"DataModel"}}'
			);
			await writeServiceOf(fs).write(request.selection);
			rojo.say = async () => {
				await rewriteNodes({ Owner: "you" }, [
					"ServerScriptService",
					"Inventory",
				]);
				return [];
			};

			const plan = await planned();

			expect(plan.changes).toEqual([]);
			expect(plan.unplaced).toMatchObject([
				{
					instance: "ServerScriptService/Inventory",
					reason: `${abs("src/Inventory/init.meta.json")} would also set it on ReplicatedStorage/Shared/Inventory; set it on all of them in Studio, or edit ${abs("src/Inventory/init.meta.json")}`,
				},
			]);
		});
	});

	it.each(["init.luau", "init.server.luau"])(
		"should list an instance whose name makes Rojo write %s for a folder no one folder of the project is",
		async (file) => {
			await prepare([
				"src/Inventory/Bag@Server.luau",
				"src/Inventory/Save@Server.luau",
			]);
			rojo.say = async () => {
				await fs.writeFile(
					mirror("ServerScriptService", "Inventory", file),
					"return 2\n"
				);
				return [];
			};

			const plan = await planned();

			expect(plan.changes).toEqual([]);
			expect(plan.unplaced).toEqual([
				{
					instance: "ServerScriptService/Inventory/init",
					reason: `Rojo would write it as ${file}, the init script of ServerScriptService/Inventory; rename it in Studio`,
				},
			]);
		}
	);

	it.each(["init.txt", "init.model.json"])(
		"should place an instance whose name makes Rojo write %s, which Rojo reads as a child of the folder",
		async (file) => {
			await prepare([
				"src/Inventory/Bag@Server.luau",
				"src/Inventory/Save@Server.luau",
			]);
			rojo.say = async () => {
				await fs.writeFile(
					mirror("ServerScriptService", "Inventory", file),
					file === "init.txt"
						? "x"
						: JSON.stringify({ className: "RemoteEvent" })
				);
				return [];
			};

			const plan = await planned();

			expect(plan.unplaced).toEqual([]);
			expect(plan.changes).toEqual([
				{
					kind: "write",
					file: abs(
						`src/Inventory/${file.replace("init", "init@Server")}`
					),
				},
			]);
		}
	);

	it("should name an instance called init by its instance path in a node's mirror folder", async () => {
		await prepare(
			["src/Combat/Server/Combat.luau", "src/Kit/Tools/Hammer.luau"],
			{
				routes: { ...ROUTES, Tools: "ServerScriptService/Tools" },
				project: {
					tree: {
						$className: "DataModel",
						ServerScriptService: {
							Tools: { $className: "Configuration" },
						},
					},
				},
			}
		);
		rojo.say = async () => {
			const { tree } = JSON.parse(rojo.projectTexts[0]);
			await fs.writeFile(
				path.join(
					abs(tree.ServerScriptService.Tools.$path),
					"init.luau"
				),
				"return 2\n"
			);
			return [];
		};

		const plan = await planned();

		expect(plan.unplaced).toEqual([
			{
				instance: "ServerScriptService/Tools/init",
				reason: "Rojo would write it as init.luau, the init script of ServerScriptService/Tools; rename it in Studio",
			},
		]);
	});

	it("should not write a file whose only difference is its line endings", async () => {
		await prepare([]);
		await fs.writeFile(
			abs("src/Inventory/Bag@Server.luau"),
			"return 1\r\n"
		);
		await prepare([]);
		rojo.say = async () => {
			await fs.writeFile(
				mirror("ServerScriptService", "Inventory", "Bag.luau"),
				"return 1\n"
			);
			return [];
		};

		expect((await planned()).changes).toEqual([]);
	});

	it("should list an instance Rojo says it can't sync back", async () => {
		await prepare(["src/Inventory/Bag@Server.luau"]);
		rojo.say = async () => [
			"[WARN  librojo::syncback] Cannot syncback Json at ReplicatedStorage/Shared/Data, skipping",
		];

		const plan = await planned();

		expect(plan.unplaced).toEqual([
			{
				instance: "ReplicatedStorage/Shared/Data",
				reason: "Rojo can't sync back a Json file, so its change stays in the place; copy it by hand",
			},
		]);
	});

	it("should hold the folder from the plan until it has written, while it waits to go on", async () => {
		await prepare(["src/Inventory/Bag@Server.luau"]);
		rojo.say = async () => {
			await fs.writeFile(
				mirror("ServerScriptService", "Inventory", "Bag.luau"),
				"return 2"
			);
			return [];
		};
		let lock: string | undefined;

		const outcome = await syncback({
			confirm: async () => {
				lock = await fs.readFile(abs(".rogen-syncback/lock"));
				return true;
			},
		});

		expect(outcome.kind).toBe("written");
		expect(lock).toBe("4242");
		expect(await fs.readFile(abs("src/Inventory/Bag@Server.luau"))).toBe(
			"return 2"
		);
		expect(await fs.exists(abs(".rogen-syncback"))).toBe(false);
	});

	it("should write nothing, and let go of the folder, when told not to go on", async () => {
		await prepare(["src/Inventory/Bag@Server.luau"]);
		rojo.say = async () => {
			await fs.writeFile(
				mirror("ServerScriptService", "Inventory", "Bag.luau"),
				"return 2"
			);
			return [];
		};

		const outcome = await syncback({ confirm: async () => false });

		expect(outcome.kind).toBe("declined");
		expect(await fs.readFile(abs("src/Inventory/Bag@Server.luau"))).toBe(
			""
		);
		expect(await fs.exists(abs(".rogen-syncback"))).toBe(false);
	});

	it("should write the plan it was shown without running Rojo again", async () => {
		await prepare(["src/Inventory/Bag@Server.luau"]);
		rojo.say = async () => {
			await fs.writeFile(
				mirror("ServerScriptService", "Inventory", "Bag.luau"),
				"return 2"
			);
			return [];
		};
		let shown: SyncbackPlan | undefined;

		const result = await planned({
			confirm: async (plan) => {
				shown = plan;
				return true;
			},
		});

		expect(rojo.requests).toHaveLength(2);
		expect(result.changes).toEqual(shown?.changes);
		expect(await fs.readFile(abs("src/Inventory/Bag@Server.luau"))).toBe(
			"return 2"
		);
	});

	it("should write nothing when a source changed since the plan was shown", async () => {
		await prepare(["src/Inventory/Bag@Server.luau"]);
		rojo.say = async () => {
			await fs.writeFile(
				mirror("ServerScriptService", "Inventory", "Bag.luau"),
				"return 2"
			);
			return [];
		};

		const outcome = await syncback({
			confirm: async () => {
				await fs.writeFile(
					abs("src/Inventory/Bag@Server.luau"),
					"edited"
				);
				return true;
			},
		});

		expect(outcome.kind).toBe("failed");
		expect(await fs.readFile(abs("src/Inventory/Bag@Server.luau"))).toBe(
			"edited"
		);
	});

	it("should write nothing when the config changed since the plan was shown", async () => {
		await prepare(["src/Inventory/Bag@Server.luau"]);
		rojo.say = async () => {
			await fs.writeFile(
				mirror("ServerScriptService", "Inventory", "Bag.luau"),
				"return 2"
			);
			return [];
		};

		const outcome = await syncback({
			confirm: async () => {
				await fs.writeFile(abs("default.rogen.json"), "{}");
				return true;
			},
		});

		expect(outcome.kind).toBe("failed");
		expect(await fs.readFile(abs("src/Inventory/Bag@Server.luau"))).toBe(
			""
		);
	});

	it("should write nothing when the place changed since the plan was shown", async () => {
		await prepare(["src/Inventory/Bag@Server.luau"]);
		await fs.writeFile(abs("game.rbxl"), "first");
		rojo.say = async () => {
			await fs.writeFile(
				mirror("ServerScriptService", "Inventory", "Bag.luau"),
				"return 2"
			);
			return [];
		};

		const outcome = await syncback({
			confirm: async () => {
				await fs.writeFile(abs("game.rbxl"), "saved again");
				return true;
			},
		});

		expect(outcome.kind).toBe("failed");
		expect(await fs.readFile(abs("src/Inventory/Bag@Server.luau"))).toBe(
			""
		);
	});

	it("should plan a renamed file as the removal of its old file and a new file", async () => {
		await prepare(["src/Inventory/Bag@Server.luau"]);
		rojo.say = async () => {
			await fs.delete(
				mirror("ServerScriptService", "Inventory", "Bag.luau")
			);
			await fs.writeFile(
				mirror("ServerScriptService", "Inventory", "Pouch.luau"),
				"return 2"
			);
			return [];
		};

		const plan = await planned();

		expect(plan.changes).toEqual(
			expect.arrayContaining([
				{ kind: "remove", file: abs("src/Inventory/Bag@Server.luau") },
				{ kind: "write", file: abs("src/Inventory/Pouch@Server.luau") },
			])
		);
	});

	it("should leave out a YAML file Rojo stops on, list its instance as it does a JSON file, and sync back the rest", async () => {
		await prepare([
			"src/Inventory/Bag@Server.luau",
			"src/Inventory/Rates@Server.yaml",
		]);
		rojo.say = async () =>
			rojo.requests.length > 1
				? []
				: new DiagnosticsError([
						{
							...errorDiagnostic(
								"rojo.commandFailed",
								{
									resource: abs(
										"rogen-syncback.project.json"
									),
								},
								"Rojo couldn't sync back into this project:"
							),
							details: [
								"Failed to syncback ServerScriptService/Inventory/Rates because cannot syncback Yaml middleware",
							],
						},
					]);

		const plan = await planned();

		expect(rojo.requests).toHaveLength(3);
		expect(JSON.parse(rojo.projectTexts[1]).syncbackRules).toEqual({
			ignorePaths: [
				".rogen-syncback/mirror/ServerScriptService/Inventory/Rates.yaml",
			],
		});
		expect(plan.unplaced).toEqual([
			{
				instance: "ServerScriptService/Inventory/Rates",
				reason: "Rojo can't sync back a Yaml file, so its change stays in the place; copy it by hand",
			},
		]);
	});

	it("should leave out a YAML file Rojo stops on in a folder the tree mounts", async () => {
		await writeFiles(fs, "Packages/Rates.yaml", "Packages/Lib.luau");
		await prepare(["src/Combat/Server/Combat.luau"], {
			project: {
				tree: {
					$className: "DataModel",
					ReplicatedStorage: { Packages: { $path: "Packages" } },
				},
			},
		});
		rojo.say = async () =>
			rojo.requests.length > 1
				? []
				: new DiagnosticsError([
						{
							...errorDiagnostic(
								"rojo.commandFailed",
								{
									resource: abs(
										"rogen-syncback.project.json"
									),
								},
								"Rojo couldn't sync back into this project:"
							),
							details: [
								"Failed to syncback ReplicatedStorage/Packages/Rates because cannot syncback Yaml middleware",
							],
						},
					]);

		const plan = await planned();

		expect(JSON.parse(rojo.projectTexts[1]).syncbackRules).toEqual({
			ignorePaths: [
				".rogen-syncback/mirror/ReplicatedStorage/Packages/Rates.yaml",
			],
		});
		expect(plan.unplaced).toEqual([
			{
				instance: "ReplicatedStorage/Packages/Rates",
				reason: "Rojo can't sync back a Yaml file, so its change stays in the place; copy it by hand",
			},
		]);
	});

	it("should leave out a YAML file the tree keeps under a name of its own", async () => {
		await writeFiles(fs, "config.yaml");
		await prepare(["src/Combat/Server/Combat.luau"], {
			project: {
				tree: {
					$className: "DataModel",
					ReplicatedStorage: { Config: { $path: "config.yaml" } },
				},
			},
		});
		rojo.say = async () =>
			rojo.requests.length > 1
				? []
				: new DiagnosticsError([
						{
							...errorDiagnostic(
								"rojo.commandFailed",
								{
									resource: abs(
										"rogen-syncback.project.json"
									),
								},
								"Rojo couldn't sync back into this project:"
							),
							details: [
								"Failed to syncback ReplicatedStorage/Config because cannot syncback Yaml middleware",
							],
						},
					]);

		const plan = await planned();

		expect(JSON.parse(rojo.projectTexts[1]).syncbackRules).toEqual({
			ignorePaths: [".rogen-syncback/mirror/~kept/0/config.yaml"],
		});
		expect(plan.unplaced).toEqual([
			{
				instance: "ReplicatedStorage/Config",
				reason: "Rojo can't sync back a Yaml file, so its change stays in the place; copy it by hand",
			},
		]);
	});

	it("should run Rojo again without the node of a route's target the place doesn't hold", async () => {
		await prepare(["src/Combat/Server/Combat.luau"]);
		const refusing = (child: string, parent: string) =>
			new DiagnosticsError([
				{
					...errorDiagnostic(
						"rojo.commandFailed",
						{ resource: abs("rogen-syncback.project.json") },
						"Rojo couldn't sync back into this project:"
					),
					details: [
						`Failed to syncback because The child '${child}' of Instance '${parent}' is present only in a project file, and not the provided file.`,
					],
				},
			]);
		rojo.say = async () =>
			[
				refusing("Shared", "ReplicatedStorage"),
				refusing("StarterPlayer", "Game"),
			][rojo.requests.length - 1] ?? [];

		const plan = await planned();

		const tree = (at: number) => JSON.parse(rojo.projectTexts[at]).tree;
		expect(tree(0).ReplicatedStorage.Shared).toBeDefined();
		expect(tree(0).StarterPlayer).toBeDefined();
		expect(tree(2).ReplicatedStorage).toEqual({
			$className: "ReplicatedStorage",
		});
		expect(tree(2).StarterPlayer).toBeUndefined();
		expect(plan.changes).toEqual([]);
	});

	it("should name the file to delete when Rojo refuses to remove an instance a project file defines", async () => {
		await prepare([
			"src/Inventory/Bag@Server.luau",
			"src/Inventory/Save@Server.luau",
		]);
		rojo.say = async () =>
			new DiagnosticsError([
				{
					...errorDiagnostic(
						"rojo.commandFailed",
						{ resource: abs("rogen-syncback.project.json") },
						"Rojo couldn't sync back into this project:"
					),
					details: [
						"Failed to syncback because The child 'Bag' of Instance 'Inventory' is present only in a project file, and not the provided file.",
					],
				},
			]);

		const outcome = await syncback();

		expect(outcome.kind).toBe("failed");
		const error = errorOf(outcome) as DiagnosticsError;
		expect(error.diagnostics).toMatchObject([
			{
				code: "syncback.removedFromProjectFile",
				message: `ServerScriptService/Inventory/Bag is gone from the place, but the tree of the config defines it. Delete ${abs("src/Inventory/Bag@Server.luau")}, then run syncback again.`,
			},
		]);
	});

	it("should make the mirror again without the nodes of init folders when Rojo refuses one the place lacks", async () => {
		await prepare(["src/Net/init.luau", "src/Net/Types.luau"]);
		rojo.say = async () =>
			rojo.requests.length > 1
				? []
				: new DiagnosticsError([
						{
							...errorDiagnostic(
								"rojo.commandFailed",
								{
									resource: abs(
										"rogen-syncback.project.json"
									),
								},
								"Rojo couldn't sync back into this project:"
							),
							details: [
								"Failed to syncback because The child 'Net' of Instance 'Shared' is present only in a project file, and not the provided file.",
							],
						},
					]);

		const outcome = await syncback();

		expect(outcome.kind).not.toBe("failed");
		expect(rojo.requests.length).toBeGreaterThan(1);
	});

	it("should drop only the node of the init folder Rojo refuses", async () => {
		await prepare([
			"src/Net/init.luau",
			"src/Net/Types.luau",
			"src/Other/init.luau",
			"src/Other/Types.luau",
		]);
		rojo.say = async () =>
			rojo.requests.length > 1
				? []
				: new DiagnosticsError([
						{
							...errorDiagnostic(
								"rojo.commandFailed",
								{
									resource: abs(
										"rogen-syncback.project.json"
									),
								},
								"Rojo couldn't sync back into this project:"
							),
							details: [
								"Failed to syncback because The child 'Net' of Instance 'Shared' is present only in a project file, and not the provided file.",
							],
						},
					]);

		await syncback();

		const nodes = (at: number) =>
			JSON.stringify(JSON.parse(rojo.projectTexts[at]).tree);
		expect(nodes(0)).toContain('"Net"');
		expect(nodes(0)).toContain('"Other"');
		const last = rojo.projectTexts.length - 1;
		expect(nodes(last)).not.toContain('"Net"');
		expect(nodes(last)).toContain('"Other"');
	});

	it("should hand Rojo a project file it did not write as it is", async () => {
		await writeFiles(fs, "src/A.luau");
		await fs.writeFile(abs("default.project.json"), "{}");
		config = configOf({ file: abs("default.project.json") });
		request = {
			selection: selectionOf(config),
			project: config,
			input: "game.rbxl",
			cwd: "/repo",
		};

		await syncback();

		expect(rojo.requests[0].projectFile).toBe(abs("default.project.json"));
		expect(await fs.exists(abs("rogen-syncback.project.json"))).toBe(false);
	});

	it("should fail with Rojo's error when it fails for another reason", async () => {
		await prepare(["src/Combat/Server/Combat.luau"]);
		const failure = new DiagnosticsError([
			errorDiagnostic(
				"rojo.commandFailed",
				{ resource: abs("x") },
				"no such file"
			),
		]);
		rojo.say = async () => failure;

		expect(errorOf(await syncback())).toBe(failure);
	});

	it("should plan from what a write would write, with no project file on disk", async () => {
		await writeFiles(fs, "src/A.luau");
		config = configOf({ routes: ROUTES });
		request = {
			selection: selectionOf(config),
			project: config,
			input: "x",
			cwd: "/repo",
		};

		const outcome = await syncback();

		expect(outcome.kind).toBe("planned");
		expect(await fs.exists(abs("default.project.json"))).toBe(false);
	});

	describe("run", () => {
		const loot = async () => {
			await fs.writeFile(
				mirror("ServerScriptService", "Inventory", "Loot.luau"),
				"return 1"
			);
			return [];
		};

		it("should plan a dry run on a check of the project file, and write nothing", async () => {
			await prepare(["src/Inventory/Bag@Server.luau"]);
			await fs.delete(abs("default.project.json"));
			rojo.say = loot;

			const { write, outcome } = await service.run(request.selection, {
				input: "game.rbxl",
				cwd: "/repo",
				mode: "dryRun",
			});

			expect(write.outcomes.map(({ kind }) => kind)).toEqual([
				"wouldWrite",
			]);
			expect(outcome).toMatchObject({
				kind: "planned",
				asked: false,
				plan: {
					changes: [
						{
							kind: "write",
							file: abs("src/Inventory/Loot@Server.luau"),
						},
					],
				},
			});
			expect(await fs.exists(abs("default.project.json"))).toBe(false);
			expect(await fs.exists(abs("src/Inventory/Loot@Server.luau"))).toBe(
				false
			);
		});

		it("should write the project file and the changes when told to", async () => {
			await prepare(["src/Inventory/Bag@Server.luau"]);
			await fs.delete(abs("default.project.json"));
			rojo.say = loot;

			const { write, outcome } = await service.run(request.selection, {
				input: "game.rbxl",
				cwd: "/repo",
				mode: "apply",
			});

			expect(write.outcomes.map(({ kind }) => kind)).toEqual(["wrote"]);
			expect(outcome).toMatchObject({ kind: "written", asked: false });
			expect(
				await fs.readFile(abs("src/Inventory/Loot@Server.luau"))
			).toBe("return 1");
		});

		it("should not run syncback when the project has errors", async () => {
			await prepare(["src/Inventory/Bag@Server.luau"]);
			const selection = new MockConfigSelection([
				{
					status: "broken",
					file: config.file,
					errors: [
						errorDiagnostic(
							"config.unreadable",
							{ resource: config.file },
							"broken"
						),
					],
					lastValid: undefined,
				},
			]);

			const { outcome } = await service.run(selection, {
				input: "game.rbxl",
				cwd: "/repo",
				mode: "apply",
			});

			expect(outcome).toEqual({ kind: "notRun" });
			expect(rojo.requests).toHaveLength(0);
		});

		it("should name the config of a syncback that failed", async () => {
			await prepare(["src/Inventory/Bag@Server.luau"]);
			rojo.say = async () =>
				new DiagnosticsError([
					errorDiagnostic("rojo.failed", { resource: "/repo" }, "no"),
				]);

			const { outcome } = await service.run(request.selection, {
				input: "game.rbxl",
				cwd: "/repo",
				mode: "dryRun",
			});

			expect(outcome).toMatchObject({
				kind: "failed",
				configFile: config.file,
			});
		});

		it("should ask with the plan, and write it on a yes", async () => {
			await prepare(["src/Inventory/Bag@Server.luau"]);
			rojo.say = loot;
			const shown: SyncbackPlan[] = [];

			const { outcome } = await service.run(request.selection, {
				input: "game.rbxl",
				cwd: "/repo",
				mode: {
					confirm: async (plan) => {
						shown.push(plan);
						return true;
					},
				},
			});

			expect(shown).toHaveLength(1);
			expect(outcome).toMatchObject({ kind: "written", asked: true });
			expect(
				await fs.readFile(abs("src/Inventory/Loot@Server.luau"))
			).toBe("return 1");
		});

		it("should write nothing on a no, and say it was declined after asking", async () => {
			await prepare(["src/Inventory/Bag@Server.luau"]);
			rojo.say = loot;

			const { outcome } = await service.run(request.selection, {
				input: "game.rbxl",
				cwd: "/repo",
				mode: { confirm: async () => false },
			});

			expect(outcome).toMatchObject({
				kind: "declined",
				asked: true,
				plan: {
					changes: [
						{
							kind: "write",
							file: abs("src/Inventory/Loot@Server.luau"),
						},
					],
				},
			});
			expect(await fs.exists(abs("src/Inventory/Loot@Server.luau"))).toBe(
				false
			);
		});

		it("should not ask when the plan changes nothing", async () => {
			await prepare(["src/Inventory/Bag@Server.luau"]);
			let asked = false;

			const { outcome } = await service.run(request.selection, {
				input: "game.rbxl",
				cwd: "/repo",
				mode: {
					confirm: async () => {
						asked = true;
						return true;
					},
				},
			});

			expect(asked).toBe(false);
			expect(outcome).toMatchObject({
				kind: "declined",
				asked: false,
				plan: { changes: [] },
			});
		});
	});
});
