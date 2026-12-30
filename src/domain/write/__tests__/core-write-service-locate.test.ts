import { jest } from "@jest/globals";
import path from "path";
import { toPosix } from "../../../base/path.js";
import { FileType } from "../../../platform/file-system/file-system-service.js";
import { PlannedFilesIndex } from "../locate/planned-files-index.js";
import { MemoryFileSystemService } from "../../../platform/file-system/memory-file-system-service.js";
import { ResolvedConfig } from "../../config/resolved-config.js";
import { RojoFile } from "../../rojo/rojo.js";
import { ResolvedConfigSpec } from "../../config/__tests__/mock-config-service.js";
import {
	abs,
	absPosix,
	writeServiceOf,
	configOf as baseConfigOf,
	indexOf,
	locateIn,
	writeFiles,
} from "./fixtures.js";

const configOf = (overrides: ResolvedConfigSpec = {}): ResolvedConfig =>
	baseConfigOf({
		routes: {
			Server: "ServerScriptService",
			Client: "StarterPlayer/StarterPlayerScripts",
			"*": "ReplicatedStorage/Shared",
		},
		...overrides,
	});

describe("CoreWriteService.locate", () => {
	let fs: MemoryFileSystemService;

	const write = (...paths: string[]) => writeFiles(fs, ...paths);

	const writeService = () => writeServiceOf(fs);

	const locate = async (
		paths?: readonly string[],
		overrides: ResolvedConfigSpec = {}
	) => {
		const config = configOf(overrides);
		return (
			await locateIn(writeService(), config, {
				args:
					paths?.map((p) => abs(p) + (p.endsWith("/") ? "/" : "")) ??
					[],
				cwd: abs(),
			})
		).unwrap().files;
	};

	const instancePaths = (located: Awaited<ReturnType<typeof locate>>) =>
		located.map(
			(location) =>
				"instancePath" in location && location.instancePath?.join("/")
		);

	beforeEach(() => {
		fs = new MemoryFileSystemService();
	});

	it("should give the warnings about the config's mounts beside the files", async () => {
		await write("src/Util.luau");

		const located = (
			await locateIn(
				writeService(),
				configOf({
					project: {
						tree: {
							$className: "DataModel",
							ReplicatedStorage: {
								Packages: { $path: "Packages" },
							},
						},
					},
				}),
				{ args: [], cwd: abs() }
			)
		).unwrap();

		expect(located.configWarnings).toMatchObject([
			{ code: "tree.mountMissing" },
		]);
	});

	describe("a named file", () => {
		beforeEach(() =>
			write("src/Util.luau", "src/Net/Http.luau", "src/Net/Socket.luau")
		);

		const namedSources = async (args: string[]) =>
			(await locate(args))
				.filter(
					(location) => location.status === "placed" && location.named
				)
				.map(({ source }) => source);

		it("should be marked as named", async () => {
			expect(await namedSources(["src/Util.luau"])).toEqual([
				abs("src/Util.luau"),
			]);
		});

		it("should mark a file that doesn't exist yet", async () => {
			expect(await namedSources(["src/New.luau"])).toEqual([
				abs("src/New.luau"),
			]);
		});

		it("should not mark the files found in a directory", async () => {
			expect(await namedSources(["src/Net"])).toEqual([]);
		});

		it("should keep the mark when the directory holding the file is named too", async () => {
			const expected = [abs("src/Net/Http.luau")];

			expect(
				await namedSources(["src/Net/Http.luau", "src/Net"])
			).toEqual(expected);
			expect(
				await namedSources(["src/Net", "src/Net/Http.luau"])
			).toEqual(expected);
		});

		it("should not mark the files behind an instance", async () => {
			const located = (
				await locateIn(writeService(), configOf(), {
					args: ["ReplicatedStorage.Shared.Util"],
					cwd: abs(),
				})
			).unwrap();

			expect(located.instances[0].files).toHaveLength(1);
			expect(located.instances[0].files[0]).not.toHaveProperty("named");
		});
	});

	describe("a file with a position after it", () => {
		const save = "src/Inventory/Server/Save.luau";

		it.each([
			`${save}:12`,
			`${save}:12:5`,
			`${save}:12: attempt to index nil`,
			`${save}:12:5: attempt to index nil`,
			`${save}:12:5 - error: bad`,
			`${save}:`,
		])("should read %j as the file", async (arg) => {
			await write(save);

			expect(await locate([arg])).toMatchObject([
				{ status: "placed", source: abs(save) },
			]);
		});

		it("should read a position on a file that doesn't exist yet", async () => {
			await write("src/Other.luau");

			expect(await locate([`${save}:3`])).toMatchObject([
				{ status: "placed", source: abs(save), exists: false },
			]);
		});

		it("should keep a colon that isn't followed by a number", async () => {
			await write("src/Other.luau");

			expect(await locate(["src/Name:x.luau"])).toMatchObject([
				{ source: abs("src/Name:x.luau") },
			]);
		});

		it("should cut a Windows path at its position and not at its drive letter", async () => {
			const withDrive = await locate(["C:\\repo\\src\\Save.luau"]);
			const withLine = await locate(["C:\\repo\\src\\Save.luau:12"]);

			expect(withLine.map(({ source }) => source)).toEqual(
				withDrive.map(({ source }) => source)
			);
		});

		it("should keep a position on something that is neither there nor a file type", async () => {
			await write("src/Other.luau");

			expect(await locate(["src/Nope:12"])).toMatchObject([
				{ source: abs("src/Nope:12") },
			]);
		});
	});

	it("should place a file with its route and how the route matched", async () => {
		await write(
			"src/Inventory/Server/Save.luau",
			"src/Net/Http@Client.luau",
			"src/Net/Socket.client.luau",
			"src/Anti/@Server",
			"src/Anti/Check.luau",
			"src/Util.luau"
		);

		const located = await locate([
			"src/Inventory/Server/Save.luau",
			"src/Net/Http@Client.luau",
			"src/Net/Socket.client.luau",
			"src/Anti/Check.luau",
			"src/Util.luau",
		]);

		expect(located).toEqual([
			{
				status: "placed",
				source: abs("src/Inventory/Server/Save.luau"),
				exists: true,
				instancePath: ["ServerScriptService", "Inventory", "Save"],
				route: "Server",
				routeMatch: "folder",
				routedBy: absPosix("src/Inventory/Server"),
				folderNodes: [
					{
						folder: absPosix("src/Inventory"),
						instancePath: ["ServerScriptService", "Inventory"],
					},
				],
				named: true,
				code: "module",
			},
			{
				status: "placed",
				source: abs("src/Net/Http@Client.luau"),
				exists: true,
				instancePath: [
					"StarterPlayer",
					"StarterPlayerScripts",
					"Net",
					"Http",
				],
				route: "Client",
				routeMatch: "suffix",
				routedBy: absPosix("src/Net/Http@Client.luau"),
				folderNodes: [
					{
						folder: absPosix("src/Net"),
						instancePath: [
							"StarterPlayer",
							"StarterPlayerScripts",
							"Net",
						],
					},
				],
				named: true,
				code: "module",
			},
			expect.objectContaining({
				source: abs("src/Net/Socket.client.luau"),
				exists: true,
				routeMatch: "suffix",
			}),
			{
				status: "placed",
				source: abs("src/Anti/Check.luau"),
				exists: true,
				instancePath: ["ServerScriptService", "Anti", "Check"],
				route: "Server",
				routeMatch: "marker",
				routedBy: absPosix("src/Anti"),
				folderNodes: [
					{
						folder: absPosix("src/Anti"),
						instancePath: ["ServerScriptService", "Anti"],
					},
				],
				named: true,
				code: "module",
			},
			{
				status: "placed",
				source: abs("src/Util.luau"),
				exists: true,
				instancePath: ["ReplicatedStorage", "Shared", "Util"],
				route: "*",
				routeMatch: "fallback",
				named: true,
				code: "module",
			},
		]);
	});

	it("should mark a data file Rojo makes a ModuleScript from as a module, and no other data file", async () => {
		const files = [
			"src/Data/Rates@Server.json",
			"src/Data/Opts@Server.jsonc",
			"src/Data/Costs@Server.toml",
			"src/Data/Theme@Server.yaml",
			"src/Data/Skin@Server.yml",
			"src/Data/Note@Server.txt",
			"src/Data/Strings@Server.csv",
			"src/Data/Crate@Server.model.json",
			"src/Data/Tool@Server.rbxm",
			"src/Data/Lib@Server.project.json",
		];
		await write(...files);
		await fs.writeFile(
			abs("src/Data/Lib@Server.project.json"),
			JSON.stringify({ name: "Lib", tree: { $className: "Folder" } })
		);

		const located = await locate(files);

		expect(
			located.map((location) =>
				location.status === "placed" ? location.code : location.status
			)
		).toEqual([
			"module",
			"module",
			"module",
			"module",
			"module",
			undefined,
			undefined,
			undefined,
			undefined,
			undefined,
		]);
	});

	it("should say the tree mounts a file inside a folder it mounts", async () => {
		await write("src/Vendor/Lib/Init.luau", "src/Save.luau");

		expect(
			await locate(["src/Vendor/Lib/Init.luau"], {
				project: {
					name: "game",
					tree: {
						$className: "DataModel",
						ReplicatedStorage: {
							Vendor: { $path: "src/Vendor" },
						},
					},
				},
			})
		).toEqual([
			{
				status: "mounted",
				source: abs("src/Vendor/Lib/Init.luau"),
				exists: true,
				node: ["ReplicatedStorage", "Vendor"],
				instancePath: ["ReplicatedStorage", "Vendor", "Lib", "Init"],
				code: "module",
			},
		]);
	});

	it("should start the instance path of a file inside the root mount at the root, as Rojo's sourcemap does", async () => {
		await write("src/A/X.luau");

		expect(
			await locate(["src/A/X.luau", "src"], {
				name: "lib",
				routes: {},
				sourcePaths: [],
				project: { name: "lib", tree: { $path: "src" } },
			})
		).toMatchObject([
			{ status: "mounted", node: [], instancePath: ["lib", "A", "X"] },
			{ status: "mounted", node: [], instancePath: ["lib"] },
		]);
	});

	it("should name a file the tree mounts under a compiled path as Rojo reads it", async () => {
		await write("src/Vendor/Boot.server.lang", "src/Save.luau");

		expect(
			await locate(["src/Vendor/Boot.server.lang"], {
				compiledPath: abs("out"),
				project: {
					name: "game",
					syncRules: [
						{
							pattern: "*.lang",
							use: "moduleScript",
							suffix: ".lang",
						},
					],
					tree: {
						$className: "DataModel",
						ReplicatedStorage: {
							Vendor: { $path: "src/Vendor" },
						},
					},
				},
			})
		).toMatchObject([
			{
				status: "mounted",
				instancePath: ["ReplicatedStorage", "Vendor", "Boot.server"],
			},
		]);
	});

	describe("what a mount makes of the files in it", () => {
		const project = {
			name: "game",
			tree: {
				$className: "DataModel",
				ReplicatedStorage: { Packages: { $path: "Packages" } },
				ServerScriptService: { Server: { $path: "server" } },
			},
		};
		const instanceOf = async (file: string) => {
			const [location] = await locate([file], { project });
			return location.status === "mounted"
				? location.instancePath?.join("/")
				: location.status;
		};

		beforeEach(() =>
			write(
				"Packages/A.luau",
				"Packages/Sub/B.server.luau",
				"Packages/A.meta.json",
				"Packages/README.md",
				"Packages/Group/init.luau",
				"Packages/Group/C.luau",
				"server/init.server.luau",
				"server/Main.luau",
				"server/Data.model.json",
				"server/Info.txt"
			)
		);

		it("should name the instance a file becomes, as Rojo reads it", async () => {
			expect(await instanceOf("Packages/A.luau")).toEqual(
				"ReplicatedStorage/Packages/A"
			);
			expect(await instanceOf("Packages/Sub/B.server.luau")).toEqual(
				"ReplicatedStorage/Packages/Sub/B"
			);
			expect(await instanceOf("server/Data.model.json")).toEqual(
				"ServerScriptService/Server/Data"
			);
			expect(await instanceOf("server/Info.txt")).toEqual(
				"ServerScriptService/Server/Info"
			);
		});

		it("should make an init file the instance of its folder", async () => {
			expect(await instanceOf("server/init.server.luau")).toEqual(
				"ServerScriptService/Server"
			);
			expect(await instanceOf("Packages/Group/init.luau")).toEqual(
				"ReplicatedStorage/Packages/Group"
			);
			expect(await instanceOf("Packages/Group/C.luau")).toEqual(
				"ReplicatedStorage/Packages/Group/C"
			);
		});

		it("should name the instance a meta file changes, and none for a file Rojo reads nothing from", async () => {
			expect(await instanceOf("Packages/A.meta.json")).toEqual(
				"ReplicatedStorage/Packages/A"
			);
			expect(await instanceOf("Packages/README.md")).toBeUndefined();
		});

		it("should list the mounts inside a folder that holds some", async () => {
			expect(
				await locate(["."], {
					project: {
						name: "game",
						tree: {
							$className: "DataModel",
							ReplicatedStorage: {
								One: { $path: "a/one" },
								Two: { $path: "a/two" },
							},
						},
					},
				})
			).toMatchObject([
				{
					status: "mounted",
					source: abs("a/one"),
					instancePath: ["ReplicatedStorage", "One"],
				},
				{
					status: "mounted",
					source: abs("a/two"),
					instancePath: ["ReplicatedStorage", "Two"],
				},
			]);
		});

		describe("asked by instance", () => {
			const filesFor = async (instance: string) => {
				const located = (
					await locateIn(writeService(), configOf({ project }), {
						args: [instance],
						cwd: abs(),
					})
				).unwrap();
				return located.instances[0].files.map(({ source }) => source);
			};

			it("should find the file of a mounted instance", async () => {
				expect(await filesFor("ReplicatedStorage.Packages.A")).toEqual([
					abs("Packages/A.luau"),
				]);
				expect(
					await filesFor("ReplicatedStorage.Packages.Sub.B")
				).toEqual([abs("Packages/Sub/B.server.luau")]);
			});

			it("should find the init file of a mounted folder", async () => {
				expect(await filesFor("ServerScriptService.Server")).toEqual([
					abs("server/init.server.luau"),
				]);
				expect(
					await filesFor("ReplicatedStorage.Packages.Group")
				).toEqual([abs("Packages/Group/init.luau")]);
				expect(
					await filesFor("ReplicatedStorage.Packages.Group.C")
				).toEqual([abs("Packages/Group/C.luau")]);
			});

			it("should find nothing for an instance no mounted file makes", async () => {
				expect(
					await filesFor("ReplicatedStorage.Packages.Nope")
				).toEqual([]);
				expect(
					await filesFor("ReplicatedStorage.Packages.A.Inside")
				).toEqual([]);
			});
		});
	});

	describe("a folder the tree mounts outside the source paths", () => {
		const project = {
			name: "game",
			tree: {
				$className: "DataModel",
				ReplicatedStorage: {
					Packages: { $path: "Packages" },
					DevPackages: { $path: "DevPackages" },
				},
			},
		};

		beforeEach(() => write("Packages/A.luau", "DevPackages/B.luau"));

		it("should be said to be mounted, with the files in it", async () => {
			expect(
				await locate(["Packages", "Packages/A.luau"], { project })
			).toMatchObject([
				{
					status: "mounted",
					source: abs("Packages"),
					node: ["ReplicatedStorage", "Packages"],
				},
				{
					status: "mounted",
					source: abs("Packages/A.luau"),
					node: ["ReplicatedStorage", "Packages"],
				},
			]);
		});

		it("should be said to be mounted even when a glob in ignored matches the mount itself", async () => {
			expect(
				await locate(["DevPackages", "DevPackages/B.luau"], {
					project,
					ignored: [toPosix(abs("DevPackages"))],
				})
			).toMatchObject([
				{
					status: "mounted",
					source: abs("DevPackages"),
					node: ["ReplicatedStorage", "DevPackages"],
				},
				{
					status: "mounted",
					source: abs("DevPackages/B.luau"),
					node: ["ReplicatedStorage", "DevPackages"],
				},
			]);
		});

		it("should be said to be ignored for a file in the mount that a glob matches", async () => {
			const pattern = `${toPosix(abs("DevPackages"))}/**`;

			expect(
				await locate(["DevPackages", "DevPackages/B.luau"], {
					project,
					ignored: [pattern],
				})
			).toMatchObject([
				{
					status: "mounted",
					source: abs("DevPackages"),
					node: ["ReplicatedStorage", "DevPackages"],
				},
				{
					status: "ignored",
					source: abs("DevPackages/B.luau"),
					pattern,
				},
			]);
		});
	});

	it("should say a file is ignored when a glob matches it in a mount inside a source path", async () => {
		await write("src/Vendor/Promise.luau", "src/Vendor/Promise.spec.luau");
		const pattern = abs("**/*.spec.luau");

		expect(
			await locate(
				["src/Vendor/Promise.luau", "src/Vendor/Promise.spec.luau"],
				{
					project: {
						tree: {
							ReplicatedStorage: {
								Vendor: { $path: "src/Vendor" },
							},
						},
					},
					ignored: [pattern],
				}
			)
		).toMatchObject([
			{
				status: "mounted",
				source: abs("src/Vendor/Promise.luau"),
				instancePath: ["ReplicatedStorage", "Vendor", "Promise"],
			},
			{
				status: "ignored",
				source: abs("src/Vendor/Promise.spec.luau"),
				pattern,
			},
		]);
	});

	it("should say a file is ignored when a glob names a folder above it in a mount, as Rojo reads nothing of that folder", async () => {
		await write(
			"src/Vendor/docs/deep/Page.luau",
			"Packages/docs/Page.luau"
		);
		const paths = [
			"src/Vendor/docs/deep/Page.luau",
			"Packages/docs/Page.luau",
		];
		const pattern = absPosix("**/docs");

		expect(
			await locate(paths, {
				project: {
					tree: {
						ReplicatedStorage: {
							Vendor: { $path: "src/Vendor" },
							Packages: { $path: "Packages" },
						},
					},
				},
				ignored: [pattern, `!${absPosix("Packages/docs/Page.luau")}`],
			})
		).toMatchObject(
			paths.map((file) => ({
				status: "ignored",
				source: abs(file),
				pattern,
			}))
		);
	});

	it("should say a file is mounted when a glob names only the mount or a folder above it", async () => {
		await write("src/Lib/Vendor/Page.luau", "Libs/Packages/Page.luau");
		const paths = ["src/Lib/Vendor/Page.luau", "Libs/Packages/Page.luau"];

		expect(
			await locate(paths, {
				project: {
					tree: {
						ReplicatedStorage: {
							Vendor: { $path: "src/Lib/Vendor" },
							Packages: { $path: "Libs/Packages" },
						},
					},
				},
				ignored: [
					"src/Lib",
					"src/Lib/Vendor",
					"Libs",
					"Libs/Packages",
				].map((folder) => absPosix(folder)),
			})
		).toMatchObject([
			{
				status: "mounted",
				source: abs(paths[0]),
				instancePath: ["ReplicatedStorage", "Vendor", "Page"],
			},
			{
				status: "mounted",
				source: abs(paths[1]),
				instancePath: ["ReplicatedStorage", "Packages", "Page"],
			},
		]);
	});

	it("should say a path outside the source paths is ignored when a glob matches it and no mount is there", async () => {
		await write("DevPackages/B.luau");
		const pattern = `${toPosix(abs("DevPackages"))}/**`;

		expect(
			await locate(["DevPackages", "DevPackages/B.luau"], {
				ignored: [pattern],
			})
		).toMatchObject([
			{ status: "ignored", source: abs("DevPackages"), pattern },
			{ status: "ignored", source: abs("DevPackages/B.luau"), pattern },
		]);
	});

	it("should say a file beside a default.project.json is in that nested project", async () => {
		await write("src/Nest/default.project.json", "src/Nest/code.luau");

		expect(await locate(["src/Nest/code.luau"])).toMatchObject([
			{
				status: "inProject",
				source: abs("src/Nest/code.luau"),
				project: toPosix(abs("src/Nest/default.project.json")),
			},
		]);
	});

	it("should name the file that replaced another at the same instance", async () => {
		await write("src/Types.lua", "src/Types.luau");

		expect(await locate(["src/Types.lua"])).toEqual([
			{
				status: "replaced",
				source: abs("src/Types.lua"),
				exists: true,
				by: abs("src/Types.luau"),
			},
		]);
	});

	it("should say an init file Rojo reads after another is replaced by it", async () => {
		await write("src/Net/init.plugin.luau", "src/Net/init.client.luau");

		expect(await locate(["src/Net/init.plugin.luau"])).toMatchObject([
			{ status: "replaced", by: abs("src/Net/init.client.luau") },
		]);
	});

	it("should rank the init files among the files of one name, wherever a plain file sits", async () => {
		await write(
			"src/Net.luau",
			"src/Net/init.luau",
			"src/Net/init.server.luau"
		);

		expect(await locate(["src/Net/init.server.luau"])).toMatchObject([
			{ status: "replaced", by: abs("src/Net/init.luau") },
		]);
	});

	it("should say an init file Rojo reads first replaces one that routes, even when no route takes it", async () => {
		await write("src/Hud/init.luau", "src/Hud/init.server.luau");

		expect(
			await locate(["src/Hud/init.luau", "src/Hud/init.server.luau"], {
				routes: {
					Server: "ServerScriptService",
					Client: "StarterPlayer/StarterPlayerScripts",
				},
			})
		).toMatchObject([
			{ status: "unrouted" },
			{ status: "replaced", by: abs("src/Hud/init.luau") },
		]);
	});

	it("should say an init file that no route takes is replaced by the init file Rojo reads before it", async () => {
		await write("src/Hud/init.server.luau", "src/Hud/init.csv");

		expect(
			await locate(["src/Hud/init.csv"], {
				routes: { Server: "ServerScriptService" },
			})
		).toMatchObject([
			{ status: "replaced", by: abs("src/Hud/init.server.luau") },
		]);
	});

	it("should say an init file that a glob ignores replaces one that routes, since Rojo reads it anyway", async () => {
		await write("src/Hud/init.luau", "src/Hud/init.server.luau");

		expect(
			await locate(["src/Hud/init.server.luau"], {
				ignored: ["**/init.luau"],
			})
		).toMatchObject([{ status: "replaced", by: abs("src/Hud/init.luau") }]);
	});

	it("should place an init file that no init file Rojo reads first sits beside", async () => {
		await write(
			"src/Hud/init.server.luau",
			"src/Hud/init.client.luau",
			"src/Hud/init.meta.json"
		);

		expect(
			await locate(["src/Hud/init.server.luau"], {
				routes: { Server: "ServerScriptService" },
			})
		).toMatchObject([{ status: "placed" }]);
	});

	it("should say the tree displaced a file whose node it defines, or a folder under its $path", async () => {
		await write("src/Save.luau", "src/Packages/A.luau", "src/Kept.luau");
		const project = {
			name: "repo",
			tree: {
				$className: "DataModel",
				ReplicatedStorage: {
					Shared: {
						Save: { $path: "hand/Save.luau" },
						Packages: { $path: "Packages" },
					},
				},
			},
		};

		expect(await locate(undefined, { project })).toEqual([
			{
				status: "placed",
				source: abs("src/Kept.luau"),
				exists: true,
				instancePath: ["ReplicatedStorage", "Shared", "Kept"],
				route: "*",
				routeMatch: "fallback",
				code: "module",
			},
			{
				status: "displaced",
				source: abs("src/Packages/A.luau"),
				exists: true,
				node: ["ReplicatedStorage", "Shared", "Packages"],
			},
			{
				status: "displaced",
				source: abs("src/Save.luau"),
				exists: true,
				node: ["ReplicatedStorage", "Shared", "Save"],
			},
		]);
	});

	it("should report an unrouted file, and an ignored file or folder with the glob that ignored it", async () => {
		await write(
			"src/Util.luau",
			"src/Specs/A.spec.luau",
			"src/Specs/deep/B.luau"
		);
		const glob = abs("src/Specs");

		const located = await locate(
			["src/Util.luau", "src/Specs", "src/Specs/deep/B.luau"],
			{
				routes: { Server: "ServerScriptService" },
				ignored: [glob],
			}
		);

		expect(located).toEqual([
			{ status: "unrouted", source: abs("src/Util.luau"), exists: true },
			{
				status: "ignored",
				source: abs("src/Specs"),
				pattern: glob,
				exists: true,
			},
			{
				status: "ignored",
				source: abs("src/Specs/deep/B.luau"),
				exists: true,
				pattern: glob,
			},
		]);
	});

	it("should stand a directory for every file below it, sorted, and never list the directory itself", async () => {
		await write(
			"src/Inventory/Server/Save.luau",
			"src/Inventory/Client/Hud.luau",
			"src/Other.luau"
		);

		const located = await locate(["src/Inventory"]);

		expect(located.map(({ source }) => source)).toEqual([
			abs("src/Inventory/Client/Hud.luau"),
			abs("src/Inventory/Server/Save.luau"),
		]);
	});

	it("should list everything below a directory that holds the source paths", async () => {
		await write("src/A.luau");

		const located = await locate(["."]);

		expect(located.map(({ source }) => source)).toEqual([
			abs("src/A.luau"),
		]);
	});

	it("should locate every scanned path when given none", async () => {
		await write("src/B.luau", "src/A/Server/C.luau");

		const located = await locate();

		expect(located.map(({ source }) => source)).toEqual([
			abs("src/A/Server/C.luau"),
			abs("src/B.luau"),
		]);
	});

	it("should place no TypeScript file in a project with no compiler, as Rojo never reads one", async () => {
		await write(
			"src/Shop/Hud.tsx",
			"src/Shop/Cart.ts",
			"src/Shop/Bag.luau"
		);

		expect(
			(await locate(["src/Shop/Hud.tsx", "src/Shop/Cart.ts"])).map(
				({ status }) => status
			)
		).toEqual(["notInstance", "notInstance"]);
	});

	it("should say a directory is empty when nothing in it places, with the Folder routing makes of it", async () => {
		await write("src/Docs/notes.md");
		await fs.createDirectory(abs("src/Empty"));

		expect(await locate(["src/Empty", "src/Docs"])).toEqual([
			{
				status: "empty",
				source: abs("src/Empty"),
				exists: true,
				instancePath: ["ReplicatedStorage", "Shared", "Empty"],
			},
			{
				status: "empty",
				source: abs("src/Docs"),
				exists: true,
				instancePath: ["ReplicatedStorage", "Shared", "Docs"],
			},
		]);
	});

	it("should say a directory is empty when only files a glob ignores are in it, and name those files too", async () => {
		await write("src/Docs/notes.md", "src/Other.luau");
		const pattern = `${toPosix(abs("src"))}/**/*.md`;

		expect(
			await locate(["src/Docs", "src/Docs/notes.md"], {
				ignored: [pattern],
			})
		).toEqual([
			{
				status: "empty",
				source: abs("src/Docs"),
				exists: true,
				instancePath: ["ReplicatedStorage", "Shared", "Docs"],
			},
			{
				status: "ignored",
				source: abs("src/Docs/notes.md"),
				exists: true,
				pattern,
			},
		]);
	});

	describe("a file that doesn't exist yet", () => {
		it("should be placed as if it did, with folders that don't exist either", async () => {
			await write("src/Other.luau");

			const located = await locate(["src/Combat/Server/Hit.luau"]);

			expect(located).toEqual([
				expect.objectContaining({
					status: "placed",
					instancePath: ["ServerScriptService", "Combat", "Hit"],
				}),
			]);
			expect(await fs.exists(abs("src/Combat"))).toBe(false);
		});

		it("should say it doesn't exist, in a folder that does and in one that doesn't", async () => {
			await write("src/Combat/Server/Other.luau", "src/Here.luau");

			const located = await locate([
				"src/Combat/Server/Hit.luau",
				"src/Nope/Deep/X.luau",
				"src/Here.luau",
			]);

			expect(
				located.map(({ source, exists }) => [source, exists])
			).toEqual([
				[abs("src/Combat/Server/Hit.luau"), false],
				[abs("src/Nope/Deep/X.luau"), false],
				[abs("src/Here.luau"), true],
			]);
		});

		it("should mark a missing path named as a folder by a trailing separator only", async () => {
			await write("src/Other.luau");

			const located = [
				...(await locate(["src/Combat/"])),
				...(await locate(["src/Module"])),
				...(await locate(["src/Combat/Hit.luau"])),
			];

			expect(located).toMatchObject([
				{ status: "missing", folder: true },
				{ status: "missing" },
				{ status: "placed" },
			]);
			expect(located[1]).not.toHaveProperty("folder");
			expect(located[2]).not.toHaveProperty("folder");
		});

		it("should not mark an existing folder", async () => {
			await write("src/Combat/Hit.luau");

			expect(await locate(["src/Combat/"])).toMatchObject([
				{ status: "placed" },
			]);
		});

		it("should replace a file that does exist", async () => {
			await write("src/Analytics.lua");

			const located = await locate([
				"src/Analytics.lua",
				"src/Analytics.luau",
			]);

			expect(located.map(({ status }) => status)).toEqual([
				"replaced",
				"placed",
			]);
		});

		it("should never be written to the listing it sits on", async () => {
			await write("src/Other.luau");
			const listing = await indexOf(fs, [abs("src")]);

			const planned = new PlannedFilesIndex(
				listing,
				[abs("src")],
				[abs("src/Combat/Server/Hit.luau")],
				(source) => RojoFile.at(source, configOf().syncRules)
			);

			expect(planned.getEntries(abs("src/Combat"))).toBeDefined();
			expect(listing.getEntries(abs("src/Combat"))).toBeUndefined();
		});

		it("should sit beside the files that exist", async () => {
			await write("src/Other.luau");

			expect(
				await locate(["src/Combat/Server/Hit.luau", "src/Other.luau"])
			).toMatchObject([
				{
					status: "placed",
					instancePath: ["ServerScriptService", "Combat", "Hit"],
				},
				{
					status: "placed",
					instancePath: ["ReplicatedStorage", "Shared", "Other"],
				},
			]);
		});

		it("should only be planned when paths are named", async () => {
			await write("src/Other.luau");

			expect((await locate()).map(({ source }) => source)).toEqual([
				abs("src/Other.luau"),
			]);
		});

		it("should not be added when it isn't a source file", async () => {
			await write("src/Other.luau");

			expect(await locate(["src/Notes.md"])).toEqual([
				{
					status: "missing",
					source: abs("src/Notes.md"),
					exists: false,
				},
			]);
		});
	});

	it("should report a path outside the source paths, one that isn't an instance, and one that doesn't exist", async () => {
		await write("src/Save.meta.json", "src/Save.luau", "README.md");

		const located = await locate([
			"README.md",
			"src/Save.meta.json",
			"src/Nowhere",
		]);

		expect(located).toEqual([
			{ status: "outside", source: abs("README.md"), exists: true },
			{
				status: "notInstance",
				source: abs("src/Save.meta.json"),
				exists: true,
			},
			{
				status: "missing",
				source: abs("src/Nowhere"),
				exists: false,
			},
		]);
	});

	describe("a file in the compiled path", () => {
		beforeEach(() =>
			write("src/Shop/Shared/util.ts", "out/Shop/Shared/util.luau")
		);

		const locateCompiled = (target: string) =>
			locate([target], {
				compiledPath: abs("out"),
				routes: { Shared: "ReplicatedStorage/Shared" },
			});

		it("should be answered as the compiled form of the source file that makes it", async () => {
			expect(await locateCompiled("out/Shop/Shared/util.luau")).toEqual([
				{
					status: "compiled",
					source: toPosix(abs("out/Shop/Shared/util.luau")),
					exists: true,
					from: toPosix(abs("src/Shop/Shared/util.ts")),
					instancePath: [
						"ReplicatedStorage",
						"Shared",
						"Shop",
						"util",
					],
				},
			]);
		});

		it("should give the compiled files in a folder of the compiled path", async () => {
			expect(await locateCompiled("out/Shop")).toMatchObject([
				{
					status: "compiled",
					source: toPosix(abs("out/Shop/Shared/util.luau")),
				},
			]);
		});

		it("should stay outside the source paths when no source file makes it", async () => {
			await write("out/Stale.luau");

			expect(await locateCompiled("out/Stale.luau")).toMatchObject([
				{ status: "outside" },
			]);
		});
	});

	describe("a source path that is not a folder", () => {
		it("should say a file there is not an instance", async () => {
			await fs.writeFile(abs("src"), "");

			const located = (
				await locateIn(writeService(), configOf(), {
					args: [abs("src")],
					cwd: abs(),
				})
			).unwrap();

			expect(located.files).toEqual([
				{ status: "notInstance", source: abs("src"), exists: true },
			]);
		});

		it("should say a file named in it does not exist, with the error that stops the write, when it is not there", async () => {
			const located = (
				await locateIn(writeService(), configOf(), {
					args: [abs("src/A.luau")],
					cwd: abs(),
				})
			).unwrap();

			expect(located.files).toEqual([
				{ status: "missing", source: abs("src/A.luau"), exists: false },
			]);
			expect(located.diagnostics).toMatchObject([
				{ code: "scan.missingSourcePath", resource: abs("src") },
			]);
		});
	});

	describe("an entry of unknown type", () => {
		const unknownEntry = async (name: string) => {
			await write("src/Other.luau", name);
			const readDirectory = fs.readDirectory.bind(fs);
			jest.spyOn(fs, "readDirectory").mockImplementation(async (dir) =>
				(await readDirectory(dir)).map(([entry, type]) => [
					entry,
					toPosix(path.join(dir, entry)) === toPosix(abs(name))
						? FileType.Unknown
						: type,
				])
			);
			return configOf();
		};

		it("should be reported as not an instance rather than missing", async () => {
			const config = await unknownEntry("src/Pipe.md");

			expect(
				(
					await locateIn(writeService(), config, {
						args: [abs("src/Pipe.md")],
						cwd: abs(),
					})
				).unwrap().files
			).toEqual([
				{
					status: "notInstance",
					source: abs("src/Pipe.md"),
					exists: true,
				},
			]);
		});

		it("should not be replaced by a planned file", async () => {
			const config = await unknownEntry("src/Pipe.luau");
			const service = writeService();

			const named = await locateIn(service, config, {
				args: [abs("src/Pipe.luau")],
				cwd: abs(),
			});
			const all = await locateIn(service, config);

			expect(named.unwrap().files).toEqual(
				all
					.unwrap()
					.files.filter(
						({ source }) => source === absPosix("src/Pipe.luau")
					)
					.map((file) => ({ ...file, named: true }))
			);
		});
	});

	describe("an init folder", () => {
		const files = [
			"src/Combat/Server/Moves/init.luau",
			"src/Combat/Server/Moves/Punch.luau",
			"src/Combat/Server/Moves/Kick.server.luau",
			"src/Combat/Server/Moves/Heavy/Slam.luau",
			"src/Combat/Server/Moves/Notes.md",
		];

		it("should list its init script as the folder and every other script below it, in the whole tree and in a query for the folder", async () => {
			await write(...files);

			const everything = await locate();
			const asked = await locate(["src/Combat/Server/Moves"]);

			expect(instancePaths(everything)).toEqual([
				"ServerScriptService/Combat/Moves/Heavy/Slam",
				"ServerScriptService/Combat/Moves/Kick",
				"ServerScriptService/Combat/Moves/Punch",
				"ServerScriptService/Combat/Moves",
			]);
			expect(asked).toEqual(everything);
			expect(everything[3]).toMatchObject({
				source: abs("src/Combat/Server/Moves/init.luau"),
				exists: true,
				route: "Server",
				routeMatch: "folder",
			});
		});

		it("should place a file added below it as a child of the folder", async () => {
			await write(...files);

			const located = await locate([
				"src/Combat/Server/Moves/Sweep.luau",
			]);

			expect(instancePaths(located)).toEqual([
				"ServerScriptService/Combat/Moves/Sweep",
			]);
		});

		it("should say a file below it that Rojo doesn't read isn't an instance", async () => {
			await write(...files);

			expect(await locate(["src/Combat/Server/Moves/Notes.md"])).toEqual([
				{
					status: "notInstance",
					source: abs("src/Combat/Server/Moves/Notes.md"),
					exists: true,
				},
			]);
		});

		it("should report a file ignored inside it as ignored, as the write leaves it out", async () => {
			await write(...files);
			const ignored = [abs("**/Punch.luau"), abs("**/Heavy")];

			const asked = await locate(
				[
					"src/Combat/Server/Moves/Punch.luau",
					"src/Combat/Server/Moves/Heavy/Slam.luau",
				],
				{ ignored }
			);
			const everything = await locate(undefined, { ignored });

			expect(asked).toEqual([
				{
					status: "ignored",
					pattern: abs("**/Punch.luau"),
					source: abs("src/Combat/Server/Moves/Punch.luau"),
					exists: true,
				},
				{
					status: "ignored",
					pattern: abs("**/Heavy"),
					source: abs("src/Combat/Server/Moves/Heavy/Slam.luau"),
					exists: true,
				},
			]);
			expect(instancePaths(everything)).toEqual([
				false,
				"ServerScriptService/Combat/Moves/Kick",
				false,
				"ServerScriptService/Combat/Moves",
			]);
		});

		it("should find only the script a line number names, and a folder with what is in it", async () => {
			await write(
				"src/Net/init.luau",
				"src/Net/Types.luau",
				"src/Net/Remote.luau"
			);
			const config = configOf();
			const files = async (instance: string) =>
				(
					await locateIn(writeService(), config, {
						args: [instance],
						cwd: abs(),
					})
				)
					.unwrap()
					.instances[0].files.map(({ source }) => source);

			expect(await files("ReplicatedStorage.Shared.Net:3: oops")).toEqual(
				[abs("src/Net/init.luau")]
			);
			expect(await files("ReplicatedStorage.Shared.Net")).toEqual([
				abs("src/Net/Remote.luau"),
				abs("src/Net/Types.luau"),
				abs("src/Net/init.luau"),
			]);
		});

		it("should place an init script only at its own route, and find the other sides' files at their own nodes", async () => {
			await write(
				"src/Net/init.luau",
				"src/Net/Types.luau",
				"src/Net/Server/Remote.luau",
				"src/Net/Client/Listener.luau"
			);
			const config = configOf();

			const located = (
				await locateIn(writeService(), config, {
					args: [abs("src/Net/init.luau"), "ServerScriptService.Net"],
					cwd: abs(),
				})
			).unwrap();

			expect(located.files).toEqual([
				{
					status: "placed",
					source: abs("src/Net/init.luau"),
					exists: true,
					instancePath: ["ReplicatedStorage", "Shared", "Net"],
					route: "*",
					routeMatch: "fallback",
					folderNodes: [
						{
							folder: absPosix("src/Net"),
							instancePath: [
								"ReplicatedStorage",
								"Shared",
								"Net",
							],
						},
					],
					named: true,
					code: "module",
				},
			]);
			expect(
				located.instances[0].files.map(({ source }) => source)
			).toEqual([abs("src/Net/Server/Remote.luau")]);
		});
	});

	describe("where an instance no file places would go", () => {
		const foldersFor = async (...references: string[]) =>
			foldersIn(configOf(), ...references);

		const foldersIn = async (
			config: ResolvedConfig,
			...references: string[]
		) => {
			const located = (
				await locateIn(writeService(), config, {
					args: references,
					cwd: abs(),
				})
			).unwrap();
			return located.instances.map(({ folders }) => folders);
		};

		it("should list the files with the name of the instance, those on its own path first", async () => {
			await write(
				"src/Other/Prices.luau",
				"src/Another/Prices.luau",
				"src/Shop/Sever/Prices.luau",
				"src/Shop/Sever/Server/Buy.server.luau"
			);

			const located = (
				await locateIn(writeService(), configOf(), {
					args: ["ServerScriptService.Shop.Sever.Prices"],
					cwd: abs(),
				})
			).unwrap();

			expect(
				located.instances[0].sameName?.map(
					({ source, instancePath }) => [source, instancePath]
				)
			).toEqual([
				[
					abs("src/Shop/Sever/Prices.luau"),
					["ReplicatedStorage", "Shared", "Shop", "Sever", "Prices"],
				],
				[
					abs("src/Another/Prices.luau"),
					["ReplicatedStorage", "Shared", "Another", "Prices"],
				],
				[
					abs("src/Other/Prices.luau"),
					["ReplicatedStorage", "Shared", "Other", "Prices"],
				],
			]);
		});

		it("should name the folder of the files placed beside it", async () => {
			await write(
				"src/Inventory/Server/Save.luau",
				"src/Inventory/Server/Load.luau",
				"src/Inventory/Types.luau"
			);

			expect(
				await foldersFor("ServerScriptService.Inventory.NewThing")
			).toEqual([[abs("src/Inventory/Server")]]);
		});

		it("should name every folder that supplies the parent, sorted", async () => {
			await write(
				"src/Inventory/Server/Save.luau",
				"extra/Inventory/Server/Load.luau"
			);

			expect(
				await foldersIn(
					configOf({ sourcePaths: [abs("src"), abs("extra")] }),
					"ServerScriptService.Inventory.NewThing"
				)
			).toEqual([
				[abs("extra/Inventory/Server"), abs("src/Inventory/Server")],
			]);
		});

		it("should count the init script that places the parent", async () => {
			await write("src/Net/Server/Moves/init.luau");

			expect(
				await foldersFor("ServerScriptService.Net.Moves.Kick")
			).toEqual([[abs("src/Net/Server/Moves")]]);
		});

		it("should name the folder beside a folder's init script for its sibling", async () => {
			await write("src/Net/Server/Moves/init.luau");

			expect(
				await foldersFor("ServerScriptService.Net.NewThing")
			).toEqual([[abs("src/Net/Server")]]);
		});

		it("should count an init script whose name carries a route as the folder it is", async () => {
			await write("src/Net/Moves/init@Server.luau");

			expect(
				await foldersFor("ServerScriptService.Net.NewThing")
			).toEqual([[abs("src/Net")]]);
		});

		it("should not name the folder of a file that only its own @ suffix routes", async () => {
			await write(
				"src/Shop/ShopService@Server.luau",
				"src/Shop/Prices.luau"
			);

			expect(await foldersFor("ServerScriptService.Shop.Cart")).toEqual([
				[abs("src/Shop/Server")],
			]);
		});

		it("should go up to the nearest parent something is placed in", async () => {
			await write("src/Inventory/Server/Save.luau");

			expect(
				await foldersFor("ServerScriptService.Inventory.Deep.NewThing")
			).toEqual([[abs("src/Inventory/Server")]]);
		});

		it("should name nothing for a service or an instance in an empty parent", async () => {
			await write("src/Inventory/Server/Save.luau");

			expect(await foldersFor("Workspace", "Workspace.Map.Tree")).toEqual(
				[[], []]
			);
		});

		it("should name the folder for the first file on a new side of a feature", async () => {
			await write("src/Shop/Types.luau");

			expect(await foldersFor("ServerScriptService.Shop.Buy")).toEqual([
				[abs("src/Shop/Server")],
			]);
		});

		it("should name the source path's routing folder for a feature that doesn't exist yet", async () => {
			await write("src/Other/Types.luau");

			expect(
				await foldersFor("ServerScriptService.Shop.Cart.Buy")
			).toEqual([[abs("src/Shop/Cart/Server")]]);
		});

		it("should go only as deep as the folders that exist", async () => {
			await write("src/Shop/Types.luau");

			expect(
				await foldersFor("ServerScriptService.Shop.Cart.Buy")
			).toEqual([[abs("src/Shop/Cart/Server")]]);
		});

		it("should name a route's folder for an instance directly in its target", async () => {
			await write("src/Other/Types.luau");

			expect(await foldersFor("ServerScriptService.Boot")).toEqual([
				[abs("src/Server")],
			]);
		});

		it("should drop a candidate that a governing route sends elsewhere", async () => {
			await write("src/Shop/@Client", "src/Shop/Types.luau");

			expect(await foldersFor("ServerScriptService.Shop.Buy")).toEqual([
				[],
			]);
		});

		it("should name nothing when no route leads the instance", async () => {
			await write("src/Shop/Types.luau");

			expect(await foldersFor("Workspace.Shop.Buy")).toEqual([[]]);
		});

		it("should name the rename of a file whose misspelt route left it out of place", async () => {
			await write("src/Shop/Buy.Server.luau");

			const [instance] = (
				await locateIn(writeService(), configOf(), {
					args: ["ServerScriptService.Shop.Buy"],
					cwd: abs(),
				})
			).unwrap().instances;

			expect(instance.fixes).toEqual([
				{
					code: "route.dotRoute",
					rename: {
						from: abs("src/Shop/Buy.Server.luau"),
						to: abs("src/Shop/Buy@Server.luau"),
					},
				},
			]);
			expect(instance.folders).toEqual([]);
		});

		it("should not offer a rename that places a different instance", async () => {
			await write("src/Shop/Cart.Server.luau");

			const [instance] = (
				await locateIn(writeService(), configOf(), {
					args: ["ServerScriptService.Shop.Buy"],
					cwd: abs(),
				})
			).unwrap().instances;

			expect(instance.fixes).toEqual([]);
		});

		it("should go up past a parent that is a module, which holds no folder", async () => {
			await write("src/Util.luau");

			expect(
				await foldersFor("ReplicatedStorage.Shared.Util.Child")
			).toEqual([[abs("src")]]);
		});

		it("should name the folder under the fallback route for an instance only it leads to", async () => {
			await write("src/Other/Types.luau");

			expect(
				await foldersFor("ReplicatedStorage.Shared.Cart.Helper")
			).toEqual([[abs("src/Cart")]]);
		});

		it("should name nothing when no route leads the instance and there is no fallback", async () => {
			await write("src/Other/Types.luau");

			expect(
				await foldersIn(
					configOf({ routes: { Server: "ServerScriptService" } }),
					"Workspace.Map.Tree"
				)
			).toEqual([[]]);
		});

		it("should name nothing when files place the instance", async () => {
			await write("src/Inventory/Server/Save.luau");

			expect(
				await foldersFor("ServerScriptService.Inventory.Save")
			).toEqual([[]]);
		});
	});

	describe("a path in a config that can't be placed", () => {
		beforeEach(async () => {
			await write("src/Locked/A.luau", "src/B.luau");
			fs.refuseListing(abs("src/Locked"), "EACCES");
		});

		it("should block each path asked for, by the error that reaches it or else the first", async () => {
			const located = (
				await locateIn(writeService(), configOf(), {
					args: [abs("src/Locked"), abs("src/B.luau")],
					cwd: abs(),
				})
			).unwrap();

			expect(located.diagnostics).toMatchObject([
				{ code: "scan.unreadable" },
			]);
			expect(located.files).toEqual([
				{
					source: absPosix("src/Locked"),
					exists: true,
					status: "blocked",
					by: located.diagnostics[0],
					own: true,
				},
				{
					source: absPosix("src/B.luau"),
					exists: true,
					status: "blocked",
					by: located.diagnostics[0],
					own: false,
				},
			]);
		});

		it("should block a file below the folder, though it can't be listed", async () => {
			const located = (
				await locateIn(writeService(), configOf(), {
					args: [abs("src/Locked/Deep/New.luau")],
					cwd: abs(),
				})
			).unwrap();

			expect(located.diagnostics).toMatchObject([
				{ code: "scan.unreadable" },
			]);
			expect(located.files).toMatchObject([
				{
					source: absPosix("src/Locked/Deep/New.luau"),
					status: "blocked",
					own: true,
				},
			]);
		});

		it("should fail when an instance is asked for beside the path", async () => {
			const located = await locateIn(writeService(), configOf(), {
				args: [abs("src/B.luau"), "ReplicatedStorage.Shared.B"],
				cwd: abs(),
			});

			expect(located.isErr()).toBe(true);
		});
	});

	it("should index the source paths it reads itself", async () => {
		await write("src/A.luau");

		const located = await locateIn(writeServiceOf(fs), configOf());

		expect(located.unwrap().files).toMatchObject([
			{ status: "placed", source: abs("src/A.luau"), exists: true },
		]);
	});
});
