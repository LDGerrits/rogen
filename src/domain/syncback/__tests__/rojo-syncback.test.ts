import path from "path";
import { UsageError } from "../../../base/errors.js";
import { Result, ResultError, err, ok } from "../../../base/result.js";
import { errorDiagnostic } from "../../../platform/diagnostics/diagnostic.js";
import { DiagnosticsError } from "../../../platform/diagnostics/diagnostics-error.js";
import { selectionOf } from "../../config/__tests__/mock-config-service.js";
import { ResolvedConfig } from "../../config/resolved-config.js";
import {
	RojoCommandRun,
	RojoCommandService,
} from "../../runner/rojo-command-service.js";
import { configOf } from "../../write/__tests__/fixtures.js";
import { RojoSyncback } from "../rojo-syncback.js";
import { SyncbackRequest } from "../syncback.js";
import { SyncbackLayout } from "../syncback-layout.js";
import { abs, layoutOf } from "./layout-fixtures.js";

class FakeRojo implements RojoCommandService {
	declare readonly _serviceBrand: undefined;

	constructor(
		private readonly ran: (
			project: ResolvedConfig
		) => Result<RojoCommandRun, Error>
	) {}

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
		{ project }: { project?: unknown }
	): Promise<Result<RojoCommandRun, Error>> {
		return this.ran(project as ResolvedConfig);
	}
}

describe("RojoSyncback", () => {
	const config = configOf();
	const request: SyncbackRequest = {
		selection: selectionOf(config),
		project: config,
		input: "game.rbxl",
		cwd: "/repo",
	};

	const failingWith =
		(failure: DiagnosticsError | UsageError) => (project: ResolvedConfig) =>
			ok({ project, messages: [], failure });

	const errorOf = (result: Result<unknown, Error>) =>
		(result as ResultError<Error>).error;

	describe("refusedYaml", () => {
		it("should find no refused YAML file in an error that holds no diagnostics", () => {
			expect(
				RojoSyncback.refusedYaml(
					new Error(
						"Failed to syncback Workspace/Data because cannot syncback Yaml middleware"
					)
				)
			).toBeUndefined();
		});
	});

	describe("plain", () => {
		it("should fail when Rojo can't be run", async () => {
			const failure = new Error("rojo is not installed");
			const rojo = new RojoSyncback(
				request,
				new FakeRojo(() => err(failure))
			);

			expect(errorOf(await rojo.plain(true))).toBe(failure);
		});
	});

	describe("listOn", () => {
		it("should pass on a usage error of Rojo's run as it is", async () => {
			const failure = new UsageError("Rojo is too old", "Update it.");
			const rojo = new RojoSyncback(
				request,
				new FakeRojo(failingWith(failure))
			);

			const listed = await rojo.listOn(
				"/repo/x.project.json",
				new AbortController().signal
			);

			expect(errorOf(listed)).toBe(failure);
		});
	});

	describe("Rojo's failure", () => {
		const failed = (...said: string[]) =>
			new DiagnosticsError([
				{
					...errorDiagnostic(
						"rojo.commandFailed",
						{ resource: config.projectFile },
						"Rojo couldn't sync back into this project:"
					),
					details: said,
				},
			]);
		const listed = async (failure: DiagnosticsError) =>
			errorOf(
				await new RojoSyncback(
					request,
					new FakeRojo(failingWith(failure))
				).listOn("/repo/x.project.json", new AbortController().signal)
			) as DiagnosticsError;

		it.each([
			[
				`Could not deserialize binary place file at ${path.resolve("/repo", "game.rbxl")}`,
			],
			[
				"Could not detect what kind of file was inputted. Expected input file to end in .rbxl, .rbxlx, .rbxm, or .rbxmx.",
			],
		])("should blame the input, not the project, for: %s", async (said) => {
			const explained = await listed(failed(said, "Caused by:", "x"));

			expect(explained.diagnostics[0]).toMatchObject({
				code: "rojo.commandFailed",
				resource: path.resolve("/repo", "game.rbxl"),
				message: "Rojo couldn't read the input as a place or model:",
				details: [
					said.replace(
						path.resolve("/repo", "game.rbxl"),
						"game.rbxl"
					),
					"Caused by:",
					"x",
				],
			});
		});

		it("should name the project file for the staging file Rojo read", async () => {
			const explained = await listed(
				failed(
					"Failed to syncback  because Cannot change the class of Game in project file rogen-syncback.project.json."
				)
			);

			expect(explained.diagnostics[0].details).toEqual([
				`Failed to syncback  because Cannot change the class of Game in project file ${path.basename(config.projectFile)}.`,
			]);
		});

		it("should leave the staging folder out of a path Rojo could not make", async () => {
			const explained = await listed(
				failed(
					"failed to create file `.rogen-syncback/mirror/ServerScriptService/Shop/Long`"
				)
			);

			expect(explained.diagnostics[0].details).toEqual([
				"failed to create file `ServerScriptService/Shop/Long`",
			]);
		});
	});

	describe("explain", () => {
		const noNodes = { holdsNode: () => false };
		const refusal = new DiagnosticsError([
			errorDiagnostic(
				"rojo.failed",
				{ resource: "/repo" },
				"The child 'Gone' of Instance 'Workspace' is present only in a project file"
			),
		]);

		const saying = (...details: string[]) =>
			new DiagnosticsError([
				{
					...errorDiagnostic(
						"rojo.commandFailed",
						{ resource: "/repo" },
						"Rojo couldn't sync back into this project:"
					),
					details,
				},
			]);

		it("should find the node Rojo would not remove", () => {
			expect(RojoSyncback.refusedNode(refusal)).toEqual({
				parent: "Workspace",
				child: "Gone",
			});
			expect(
				RojoSyncback.refusedNode(new Error(refusal.message))
			).toBeUndefined();
		});

		it("should find a node whose name has an apostrophe", () => {
			expect(
				RojoSyncback.refusedNode(
					saying(
						"The child 'Tom's Stuff' of Instance 'Mike's' is present only in a project file,"
					)
				)
			).toEqual({ parent: "Mike's", child: "Tom's Stuff" });
		});

		it.each([
			[
				"The child 'Bag' of 'Tom's Stuff' is duplicated in the place file.",
				["Tom's Stuff"],
			],
			[
				"The child 'StarterPack' of Instance 'Game' is present only in a project file,",
				["StarterPack"],
			],
			[
				"Failed to syncback ServerStorage/Kit because Instance has children with duplicate name (case may not exactly match):",
				["ServerStorage", "Kit"],
			],
			["Failed to syncback ServerStorage/a:b", ["ServerStorage", "a:b"]],
			[
				"Failed to syncback  because name 'Tree 1/2' is not legal to write to the file system",
				[],
			],
		])("should find where Rojo failed in: %s", (said, at) => {
			expect(RojoSyncback.failedAt(saying(said))).toEqual(at);
		});

		it("should find no place in an error that isn't Rojo's", () => {
			expect(
				RojoSyncback.failedAt(
					new Error("Failed to syncback ServerStorage/a:b")
				)
			).toEqual([]);
		});

		it("should name the two instances of one name Rojo can't write", async () => {
			const failure = new DiagnosticsError([
				{
					...errorDiagnostic(
						"rojo.commandFailed",
						{ resource: config.projectFile },
						"Rojo couldn't sync back into this project:"
					),
					details: [
						"Failed to syncback  because Instances that are direct children of an Instance that is made by a project file must have a unique name.",
						"The child 'Bag' of 'ServerScriptService' is duplicated in the place file.",
					],
				},
			]);
			const rojo = new RojoSyncback(
				request,
				new FakeRojo(failingWith(failure))
			);

			const explained = rojo.explain(
				failure,
				await layoutOf([]),
				noNodes
			) as DiagnosticsError;

			expect(explained.kind).toBe("project");
			expect(explained.diagnostics).toMatchObject([
				{
					code: "syncback.unwritableName",
					resource: config.file,
					message:
						"ServerScriptService holds two instances named Bag, which Rojo can't write as files. Rename one in Studio, then run syncback again.",
				},
			]);
		});

		it("should name the instances of one name that Rojo can't write under a script", async () => {
			const failure = new DiagnosticsError([
				{
					...errorDiagnostic(
						"rojo.commandFailed",
						{ resource: config.projectFile },
						"Rojo couldn't sync back into this project:"
					),
					details: [
						"Failed to syncback ReplicatedStorage/Shared/Combat/Oscar because Instance has children with duplicate name (case may not exactly match):",
						"  Delta",
					],
				},
			]);
			const rojo = new RojoSyncback(
				request,
				new FakeRojo(failingWith(failure))
			);

			const explained = rojo.explain(
				failure,
				await layoutOf([]),
				noNodes
			) as DiagnosticsError;

			expect(explained.diagnostics).toMatchObject([
				{
					code: "syncback.unwritableName",
					message:
						"ReplicatedStorage/Shared/Combat/Oscar holds two instances named Delta, which Rojo can't write as files. Rename one in Studio, then run syncback again.",
				},
			]);
		});

		it("should name the instance whose name is too long for a file", async () => {
			const failure = new DiagnosticsError([
				{
					...errorDiagnostic(
						"rojo.commandFailed",
						{ resource: config.projectFile },
						"Rojo couldn't sync back into this project:"
					),
					details: [
						`failed to create file \`ServerScriptService/Shop/${"L".repeat(300)}\``,
						"Caused by: File name too long (os error 36)",
					],
				},
			]);
			const rojo = new RojoSyncback(
				request,
				new FakeRojo(failingWith(failure))
			);

			const explained = rojo.explain(
				failure,
				await layoutOf([]),
				noNodes
			) as DiagnosticsError;

			expect(explained.diagnostics).toMatchObject([
				{
					code: "syncback.unwritableName",
					message: `ServerScriptService/Shop/${"L".repeat(300)} has a name too long for a file. Rename it in Studio, then run syncback again.`,
				},
			]);
		});

		it("should pass on an error about anything else as it is", async () => {
			const failure = new UsageError("Rojo is too old", "Update it.");

			expect(
				new RojoSyncback(
					request,
					new FakeRojo(failingWith(failure))
				).explain(failure, await layoutOf([]), noNodes)
			).toBe(failure);
		});

		it("should say to remove the node from the tree when no file makes the instance Rojo would not remove", async () => {
			const rojo = new RojoSyncback(
				request,
				new FakeRojo(failingWith(refusal))
			);

			const explained = rojo.explain(
				refusal,
				await layoutOf(["src/Inventory/Server/Bag.luau"]),
				noNodes
			);

			expect((explained as DiagnosticsError).diagnostics).toMatchObject([
				{
					code: "syncback.removedFromProjectFile",
					resource: config.file,
					message:
						"Workspace/Gone is gone from the place, but the tree of the config defines it. Remove its node from the tree, then run syncback again.",
				},
			]);
		});

		it.each([
			[
				"a feature side that holds a nested project",
				"ServerScriptService",
				"Shop",
				["src/Shop/Server/A.luau", "src/Shop/Server/B.luau"],
				`ServerScriptService/Shop is gone from the place, but the project file holds it as a node of its own. Delete ${abs("src/Shop/Server/A.luau")}, ${abs("src/Shop/Server/B.luau")}, or put it back in Studio, then run syncback again.`,
			],
			[
				"a service a route makes",
				"Game",
				"ReplicatedStorage",
				[
					"src/A/Shared/A.luau",
					"src/B/Shared/B.luau",
					"src/C/Shared/C.luau",
					"src/D/Shared/D.luau",
				],
				`ReplicatedStorage is gone from the place, but the project file holds it as a node of its own. Delete ${abs("src/A/Shared/A.luau")}, ${abs("src/B/Shared/B.luau")}, ${abs("src/C/Shared/C.luau")} and 1 more, or put it back in Studio, then run syncback again.`,
			],
		])(
			"should name the files of %s that Rojo would not remove",
			async (_, parent, child, files, advice) => {
				const failure = new DiagnosticsError([
					errorDiagnostic(
						"rojo.failed",
						{ resource: "/repo" },
						`The child '${child}' of Instance '${parent}' is present only in a project file`
					),
				]);
				const rojo = new RojoSyncback(
					request,
					new FakeRojo(failingWith(failure))
				);

				const explained = rojo.explain(
					failure,
					await layoutOf(files),
					noNodes
				) as DiagnosticsError;

				expect(explained.diagnostics[0].message).toBe(advice);
				expect(explained.diagnostics[0].message).not.toContain(
					"Remove its node"
				);
			}
		);

		const refusing = (parent: string, child: string) =>
			new DiagnosticsError([
				errorDiagnostic(
					"rojo.failed",
					{ resource: "/repo" },
					`The child '${child}' of Instance '${parent}' is present only in a project file`
				),
			]);

		it("should name only the files that are nodes of the project file", async () => {
			const failure = refusing("ServerScriptService", "Shop");
			const rojo = new RojoSyncback(
				request,
				new FakeRojo(failingWith(failure))
			);

			const explained = rojo.explain(
				failure,
				await layoutOf([
					"src/Shop/Server/Lib.luau",
					"src/Shop/Server/ShopService.luau",
				]),
				{ holdsNode: (instancePath) => instancePath.includes("Lib") }
			) as DiagnosticsError;

			expect(explained.diagnostics[0].message).toBe(
				`ServerScriptService/Shop is gone from the place, but the project file holds it as a node of its own. Delete ${abs("src/Shop/Server/Lib.luau")}, or put it back in Studio, then run syncback again.`
			);
		});

		it("should name the folder that alone makes the instance", async () => {
			const failure = refusing("Shop", "Buy");
			const rojo = new RojoSyncback(
				request,
				new FakeRojo(failingWith(failure))
			);
			const folder = abs("src/Shop/Buy@Shared");

			const explained = rojo.explain(
				failure,
				new SyncbackLayout(
					config,
					[],
					[],
					[
						{
							folder,
							instancePath: [
								"ReplicatedStorage",
								"Shared",
								"Shop",
								"Buy",
							],
						},
					]
				),
				noNodes
			) as DiagnosticsError;

			expect(explained.diagnostics).toMatchObject([
				{
					resource: folder,
					message: `ReplicatedStorage/Shared/Shop/Buy is gone from the place, but the project file holds it as a node of its own. Delete ${folder}, or put it back in Studio, then run syncback again.`,
				},
			]);
		});

		it("should say to remove the node when the tree defines the instance files are in", async () => {
			const failure = refusing("ServerScriptService", "Shop");
			const project = configOf({
				project: {
					tree: {
						$className: "DataModel",
						ServerScriptService: { Shop: { $className: "Folder" } },
					},
				},
			});
			const rojo = new RojoSyncback(
				{ ...request, project },
				new FakeRojo(failingWith(failure))
			);

			const explained = rojo.explain(
				failure,
				await layoutOf(["src/Shop/Server/ShopService.luau"]),
				noNodes
			) as DiagnosticsError;

			expect(explained.diagnostics[0].message).toBe(
				"ServerScriptService/Shop is gone from the place, but the tree of the config defines it. Remove its node from the tree, then run syncback again."
			);
		});
	});
});
