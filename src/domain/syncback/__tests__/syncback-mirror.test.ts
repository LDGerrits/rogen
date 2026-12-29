import path from "path";
import { toPosix } from "../../../base/path.js";
import { EmptyFolder, PlacedLocation } from "../../write/write-service.js";
import { RojoFile } from "../../rojo/rojo.js";
import { RojoNode, RojoProjectFile } from "../../rojo/rojo-project.js";
import { SyncRules } from "../../rojo/sync-rules.js";
import { foldedName, SyncbackMirror } from "../syncback-mirror.js";

const ROOT = ".rogen-syncback/mirror";

const onDisk = (file: string): string => toPosix(path.resolve(file));

const placed = (source: string, ...instancePath: string[]): PlacedLocation => ({
	status: "placed",
	source: onDisk(`/repo/${source}`),
	exists: true,
	instancePath,
	route: "server",
	routeMatch: "suffix",
});

const mirrorOf = (
	written: RojoProjectFile,
	files: readonly PlacedLocation[],
	folders: readonly string[] = [],
	texts: Readonly<Record<string, string>> = {},
	tree: RojoNode = written.tree,
	routeTargets: readonly (readonly string[])[] = [],
	emptyFolders: readonly EmptyFolder[] = []
) =>
	SyncbackMirror.of({
		written,
		tree,
		routeTargets,
		dir: onDisk("/repo"),
		root: ROOT,
		placed: files,
		emptyFolders,
		reads: [onDisk("/repo/src")],
		fileAt: (target) => RojoFile.at(target, SyncRules.DEFAULT),
		isFolder: async (target) => folders.map(onDisk).includes(target),
		readText: async (target) =>
			Object.entries(texts).find(
				([file]) => onDisk(file) === target
			)?.[1],
	});

const optional = (target: string) => ({ optional: target });

describe("SyncbackMirror", () => {
	it("should move a node the write made from a file into the mirror, named for its instance", async () => {
		const mirror = await mirrorOf(
			{
				tree: {
					$className: "DataModel",
					ServerScriptService: {
						Inventory: {
							$className: "Folder",
							Bag: {
								$path: optional(
									"src/Inventory/Bag@Server.luau"
								),
							},
						},
					},
				},
			},
			[
				placed(
					"src/Inventory/Bag@Server.luau",
					"ServerScriptService",
					"Inventory",
					"Bag"
				),
			]
		);

		expect(mirror.file.tree).toEqual({
			$className: "DataModel",
			ServerScriptService: { $path: `${ROOT}/ServerScriptService` },
		});
		expect(mirror.entries).toEqual([
			{
				mirror: "ServerScriptService/Inventory/Bag.luau",
				target: "/repo/src/Inventory/Bag@Server.luau",
				kind: "file",
			},
			{
				mirror: "ServerScriptService/Inventory/Bag.meta.json",
				target: "/repo/src/Inventory/Bag@Server.meta.json",
				kind: "file",
			},
		]);
		expect(mirror.folders).toEqual([
			"ServerScriptService/Inventory",
			"ServerScriptService",
		]);
	});

	it("should keep the script suffix in the mirror's name", async () => {
		const mirror = await mirrorOf(
			{
				tree: {
					ServerScriptService: {
						Boot: {
							$path: optional("src/Boot@Server.server.luau"),
						},
					},
				},
			},
			[
				placed(
					"src/Boot@Server.server.luau",
					"ServerScriptService",
					"Boot"
				),
			]
		);

		expect(mirror.entries[0].mirror).toEqual(
			"ServerScriptService/Boot.server.luau"
		);
	});

	it("should keep a node with a class of its own as a node that reads its mirror folder", async () => {
		const mirror = await mirrorOf(
			{
				tree: {
					StarterPlayer: {
						$className: "StarterPlayer",
						StarterPlayerScripts: {
							$className: "StarterPlayerScripts",
							Hud: { $path: optional("src/Hud.client.luau") },
						},
					},
				},
			},
			[
				placed(
					"src/Hud.client.luau",
					"StarterPlayer",
					"StarterPlayerScripts",
					"Hud"
				),
			]
		);

		expect(mirror.file.tree).toEqual({
			StarterPlayer: {
				$className: "StarterPlayer",
				StarterPlayerScripts: {
					$className: "StarterPlayerScripts",
					$path: `${ROOT}/StarterPlayer/StarterPlayerScripts`,
				},
			},
		});
	});

	it("should point the user's own nodes at a copy in the mirror, so Rojo writes nothing else", async () => {
		const mirror = await mirrorOf(
			{
				tree: {
					ReplicatedStorage: {
						Packages: { $path: "Packages" },
						Lib: {
							$className: "Folder",
							$path: { optional: "lib/Lib.luau" },
						},
					},
				},
			},
			[],
			["/repo/Packages"]
		);

		expect(mirror.file.tree).toEqual({
			ReplicatedStorage: {
				Packages: { $path: `${ROOT}/ReplicatedStorage/Packages` },
				Lib: {
					$className: "Folder",
					$path: { optional: `${ROOT}/~kept/0/Lib.luau` },
				},
			},
		});
		expect(mirror.entries).toEqual([
			{
				mirror: "ReplicatedStorage/Packages",
				target: "/repo/Packages",
				kind: "folder",
			},
			{
				mirror: "~kept/0/Lib.luau",
				target: "/repo/lib/Lib.luau",
				kind: "file",
			},
			{
				mirror: "~kept/0/Lib.meta.json",
				target: "/repo/lib/Lib.meta.json",
				kind: "file",
			},
		]);
	});

	it("should read a node with no $path from an empty folder of its own, where Rojo writes the children Studio adds to it", async () => {
		const mirror = await mirrorOf(
			{
				tree: {
					$className: "DataModel",
					ReplicatedStorage: {
						Remotes: {
							$className: "Folder",
							Hit: { $className: "RemoteEvent" },
						},
					},
				},
			},
			[]
		);

		expect(mirror.file.tree).toEqual({
			$className: "DataModel",
			ReplicatedStorage: {
				Remotes: {
					$className: "Folder",
					$path: `${ROOT}/~kept/1`,
					Hit: {
						$className: "RemoteEvent",
						$path: `${ROOT}/~kept/0`,
					},
				},
			},
		});
		expect(mirror.entries).toEqual([]);
		expect(mirror.nodeFolders).toEqual([
			{
				mirror: "~kept/0",
				node: ["ReplicatedStorage", "Remotes", "Hit"],
			},
			{ mirror: "~kept/1", node: ["ReplicatedStorage", "Remotes"] },
		]);
		expect(mirror.folders).toEqual(["~kept/0", "~kept/1"]);
	});

	it("should read a route's target from an empty folder of its own when nothing else gives it one, where Rojo writes the features Studio adds for routing to place", async () => {
		const mirror = await mirrorOf(
			{
				tree: {
					$className: "DataModel",
					StarterPlayer: {
						$className: "StarterPlayer",
						StarterPlayerScripts: {
							$className: "StarterPlayerScripts",
						},
					},
				},
			},
			[],
			[],
			{},
			{ $className: "DataModel" },
			[["StarterPlayer", "StarterPlayerScripts"]]
		);

		expect(mirror.file.tree).toMatchObject({
			StarterPlayer: {
				StarterPlayerScripts: { $path: `${ROOT}/~kept/0` },
			},
		});
		expect(mirror.nodeFolders).toEqual([]);
	});

	it("should add a node for a route's target the write made no node for, read from an empty folder of its own", async () => {
		const mirror = await mirrorOf(
			{
				tree: {
					$className: "DataModel",
					ServerScriptService: { $className: "ServerScriptService" },
				},
			},
			[],
			[],
			{},
			{ $className: "DataModel" },
			[
				["ReplicatedStorage", "Shared"],
				["StarterPlayer", "StarterPlayerScripts"],
				["ReplicatedStorage", "Shared"],
				["ServerScriptService"],
			]
		);

		expect(mirror.file.tree).toEqual({
			$className: "DataModel",
			ServerScriptService: {
				$className: "ServerScriptService",
				$path: `${ROOT}/~kept/0`,
			},
			ReplicatedStorage: {
				$className: "ReplicatedStorage",
				Shared: {
					$className: "Folder",
					$path: `${ROOT}/~kept/1`,
				},
			},
			StarterPlayer: {
				$className: "StarterPlayer",
				StarterPlayerScripts: {
					$className: "StarterPlayerScripts",
					$path: `${ROOT}/~kept/2`,
				},
			},
		});
		expect(mirror.instancePathOf("~kept/1/Shop/Types.luau")).toEqual([
			"ReplicatedStorage",
			"Shared",
			"Shop",
			"Types.luau",
		]);
	});

	it("should drop a node it added for a route's target, with the nodes it added inside it, and no node of the project's own", async () => {
		const mirror = await mirrorOf(
			{
				tree: {
					$className: "DataModel",
					Workspace: { $className: "Workspace", Shared: {} },
				},
			},
			[],
			[],
			{},
			{ $className: "DataModel" },
			[
				["ServerStorage", "Shared"],
				["ReplicatedStorage", "Shared", "Net"],
			]
		);

		expect(mirror.dropAdded("Workspace", "Shared")).toBe(false);
		expect(mirror.dropAdded("Game", "ReplicatedStorage")).toBe(true);
		expect(mirror.dropAdded("ReplicatedStorage", "Shared")).toBe(false);
		expect(mirror.dropAdded("ServerStorage", "Shared")).toBe(true);
		expect(mirror.file.tree).toEqual({
			$className: "DataModel",
			Workspace: { $className: "Workspace", Shared: {} },
			ServerStorage: { $className: "ServerStorage" },
		});
	});

	it("should drop the node of a compiled instance with the mirror's paths it held", async () => {
		const compiled = onDisk("/repo/out");
		const mirror = await SyncbackMirror.of({
			written: {
				name: "G",
				tree: {
					$className: "DataModel",
					ServerScriptService: {
						$className: "ServerScriptService",
						Combat: {
							$path: "out/Combat.luau",
							Hit: { $path: "out/Combat/Hit.luau" },
						},
					},
				},
			},
			tree: { $className: "DataModel" },
			routeTargets: [],
			dir: onDisk("/repo"),
			root: ROOT,
			placed: [],
			emptyFolders: [],
			reads: [compiled],
			compiled,
			fileAt: (target) => RojoFile.at(target, SyncRules.DEFAULT),
			isFolder: async () => false,
			readText: async () => undefined,
		});

		expect(mirror.dropCompiled("Workspace", "Combat")).toBeUndefined();
		expect(
			mirror.dropCompiled("ServerScriptService", "Other")
		).toBeUndefined();
		expect(
			mirror.dropCompiled("ServerScriptService", "Combat")?.map(toPosix)
		).toEqual([
			"~kept/0/Combat.luau",
			"~kept/0/Combat.meta.json",
			"~kept/1/Hit.luau",
			"~kept/1/Hit.meta.json",
		]);
		expect(
			mirror.dropCompiled("ServerScriptService", "Combat")
		).toBeUndefined();
		expect(
			(mirror.file.tree.ServerScriptService as Record<string, unknown>)
				.Combat
		).toBeUndefined();
	});

	it("should add no node for a route's target in a service Studio fills, below a node with a $path, or below one that ignores unknown instances", async () => {
		const tree: RojoNode = {
			$className: "DataModel",
			ReplicatedStorage: { $path: "vendor" },
			ServerStorage: {
				$className: "ServerStorage",
				$ignoreUnknownInstances: true,
			},
		};
		const mirror = await mirrorOf(
			{ tree: structuredClone(tree) },
			[],
			[],
			{},
			{ $className: "DataModel" },
			[
				["Workspace", "Shared"],
				["ReplicatedStorage", "Shared"],
				["ServerStorage", "Modules"],
			]
		);

		expect(mirror.file.tree.Workspace).toBeUndefined();
		expect(mirror.file.tree.ReplicatedStorage).toEqual({
			$path: `${ROOT}/~kept/0/vendor`,
		});
		expect(mirror.file.tree.ServerStorage).toEqual(tree.ServerStorage);
	});

	it("should add no node for a route's target when the project's root mounts a path", async () => {
		const mirror = await mirrorOf(
			{ tree: { $path: "src" } },
			[],
			["/repo/src"],
			{},
			{ $path: "src" },
			[["ReplicatedStorage", "Shared"]]
		);

		expect(mirror.file.tree).toEqual({ $path: `${ROOT}/~kept/0` });
	});

	it("should give no folder to a service, a node routing made, or a node that ignores unknown instances, as Rojo leaves the instances Studio makes there alone", async () => {
		const routed = {
			$className: "Folder",
			Config: { $className: "Configuration" },
		};
		const ignoring = {
			$className: "Model",
			$ignoreUnknownInstances: true,
		};
		const mirror = await mirrorOf(
			{
				tree: {
					$className: "DataModel",
					Lighting: { $properties: { ClockTime: 14 } },
					ReplicatedStorage: { Routed: routed, Ignoring: ignoring },
				},
			},
			[],
			[],
			{},
			{
				$className: "DataModel",
				Lighting: { $properties: { ClockTime: 14 } },
				ReplicatedStorage: { Ignoring: ignoring },
			}
		);

		expect(mirror.file.tree).toEqual({
			$className: "DataModel",
			Lighting: { $properties: { ClockTime: 14 } },
			ReplicatedStorage: { Routed: routed, Ignoring: ignoring },
		});
		expect(mirror.nodeFolders).toEqual([]);
	});

	it.each(["StringValue", "ModuleScript", "LocalizationTable"])(
		"should keep a %s node with no $path as it is, as Rojo drops the property its file would hold from a node with a $path",
		async (className) => {
			const mirror = await mirrorOf(
				{
					tree: {
						$className: "DataModel",
						ReplicatedStorage: {
							$path: "vendor",
							Version: { $className: className },
						},
					},
				},
				[],
				["/repo/vendor"]
			);

			expect(mirror.file.tree.ReplicatedStorage).toEqual({
				$path: `${ROOT}/ReplicatedStorage`,
				Version: { $className: className },
			});
			expect(mirror.nodeFolders).toEqual([]);
		}
	);

	it("should name the project paths that would share a mirror path on a case-blind system", async () => {
		const mirror = await mirrorOf(
			{
				tree: {
					ServerScriptService: {
						bag: { $path: optional("src/Server/bag.luau") },
						Bag: { $path: optional("src/Bag@Server.luau") },
					},
				},
			},
			[
				placed("src/Server/bag.luau", "ServerScriptService", "bag"),
				placed("src/Bag@Server.luau", "ServerScriptService", "Bag"),
			]
		);

		expect(mirror.clashes).toEqual([
			["/repo/src/Server/bag.luau", "/repo/src/Bag@Server.luau"],
			[
				"/repo/src/Server/bag.meta.json",
				"/repo/src/Bag@Server.meta.json",
			],
		]);
	});

	it("should find folders whose names macOS takes for one", async () => {
		const file = (source: string, feature: string, name: string) =>
			placed(source, "ServerScriptService", feature, name);
		const mirror = await mirrorOf(
			{
				tree: {
					ServerScriptService: {
						Maß: {
							$className: "Folder",
							A: { $path: "src/Maß/A@Server.luau" },
						},
						Mass: {
							$className: "Folder",
							B: { $path: "src/Mass/B@Server.luau" },
						},
					},
				},
			},
			[
				file("src/Maß/A@Server.luau", "Maß", "A"),
				file("src/Mass/B@Server.luau", "Mass", "B"),
			]
		);

		expect(mirror.clashes).toContainEqual([
			"/repo/src/Maß/A@Server.luau",
			"/repo/src/Mass/B@Server.luau",
		]);
	});

	it.each([
		["Maß", "MASS"],
		["Maß", "MAẞ"],
		["ﬁ", "FI"],
		["Σας", "ΣΑΣ"],
		["İ", "i̇"],
		["ΐ", "Ϊ́"],
		["K", "\u212a"],
	])("should fold %s and %s into one name", (name, other) => {
		expect(foldedName(name)).toBe(foldedName(other));
	});

	it("should tell a dotless ı from an i, as macOS does", () => {
		expect(foldedName("Kır")).not.toBe(foldedName("Kir"));
	});

	it("should move a folder the write mounted whole as one entry", async () => {
		const mirror = await mirrorOf(
			{
				tree: {
					ServerScriptService: {
						Panel: { $path: optional("src/Panel") },
					},
				},
			},
			[
				placed(
					"src/Panel/Row.luau",
					"ServerScriptService",
					"Panel",
					"Row"
				),
			],
			["/repo/src/Panel"]
		);

		expect(mirror.entries).toEqual([
			{
				mirror: "ServerScriptService/Panel",
				target: "/repo/src/Panel",
				kind: "folder",
			},
		]);
	});

	describe("a folder an init script makes", () => {
		const panel = (): PlacedLocation => ({
			...placed("src/Panel/init.luau", "ServerScriptService", "Panel"),
			folderNodes: [
				{
					instancePath: ["ServerScriptService", "Panel"],
					folder: onDisk("/repo/src/Panel"),
				},
			],
		});
		const written = (): RojoProjectFile => ({
			tree: {
				ServerScriptService: {
					Panel: { $path: optional("src/Panel") },
				},
			},
		});

		it("should read from its parent's folder by default, with no node of its own", async () => {
			const mirror = await mirrorOf(
				written(),
				[panel()],
				["/repo/src/Panel"]
			);

			expect(mirror.file.tree).toEqual({
				ServerScriptService: { $path: `${ROOT}/ServerScriptService` },
			});
		});

		it("should read from its parent's folder when the node reads its init script", async () => {
			const mirror = await mirrorOf(
				{
					tree: {
						ServerScriptService: {
							Panel: { $path: optional("src/Panel/init.luau") },
						},
					},
				},
				[panel()],
				[],
				{},
				{ $className: "DataModel" }
			);

			expect(mirror.file.tree).toEqual({
				ServerScriptService: { $path: `${ROOT}/ServerScriptService` },
			});
		});

		it("should keep the node of a script read from outside the source paths", async () => {
			const mirror = await mirrorOf(
				{
					tree: {
						ServerScriptService: {
							Panel: { $path: optional("vendor/Panel.luau") },
						},
					},
				},
				[placed("vendor/Panel.luau", "ServerScriptService", "Panel")],
				[],
				{},
				{ $className: "DataModel" }
			);

			expect(mirror.file.tree.ServerScriptService).toHaveProperty(
				"Panel"
			);
		});
	});

	describe("an instance's name", () => {
		const named = (name: string) =>
			mirrorOf(
				{
					tree: {
						$className: "DataModel",
						ServerScriptService: {
							Shop: {
								$className: "Folder",
								[name]: {
									$path: optional("src/Shop/Item.luau"),
								},
							},
						},
					},
				},
				[
					placed(
						"src/Shop/Item.luau",
						"ServerScriptService",
						"Shop",
						name
					),
				]
			);
		const isMirrored = async (name: string) =>
			!(await named(name)).holdsNode([
				"ServerScriptService",
				"Shop",
				name,
			]);

		it.each(["Größe", "日本", "Tom's", "Rock & Roll", "A+B", "ไทย"])(
			"should name a file of the mirror when it is %s",
			async (name) => {
				expect(await isMirrored(name)).toBe(true);
			}
		);

		it.each([
			"[game]",
			"{a}",
			"a*",
			"what?",
			"!a",
			"Car (1)",
			"a,b",
			"'quoted'",
			"Größe".normalize("NFD"),
		])("should keep its node when it is %s", async (name) => {
			expect(await isMirrored(name)).toBe(false);
		});
	});

	describe("with an instance only a folder's init meta makes", () => {
		const remote = ["ReplicatedStorage", "Shop", "Buy"];
		const written = (node: object): RojoProjectFile => ({
			tree: {
				$className: "DataModel",
				ReplicatedStorage: {
					Shop: {
						$className: "Folder",
						Buy: node as RojoNode,
					},
				},
			},
		});
		const event = { $className: "RemoteEvent" };
		const own = { $className: "DataModel" };
		const meta = { "/repo/src/Shop/Buy/init.meta.json": "{}" };
		const mirrored = (
			node: object,
			{
				folder = "/repo/src/Shop/Buy",
				folders = [folder],
				texts = meta,
				tree = own,
			}: {
				folder?: string;
				folders?: string[];
				texts?: Record<string, string>;
				tree?: RojoNode;
			} = {}
		) =>
			mirrorOf(
				written(node),
				[placed("src/Shop/A.luau", "ReplicatedStorage", "Shop", "A")],
				folders,
				texts,
				tree,
				[],
				[{ folder: onDisk(folder), instancePath: remote }]
			);

		it.each([
			["a class", event],
			["attributes", { $className: "Folder", $attributes: { a: 1 } }],
		])("should mirror the folder when it gives %s", async (_, node) => {
			const mirror = await mirrored(node);

			expect(mirror.entries).toEqual([
				{
					mirror: "ReplicatedStorage/Shop/Buy",
					target: onDisk("/repo/src/Shop/Buy"),
					kind: "folder",
				},
			]);
			expect(mirror.holdsNode(remote)).toBe(false);
			expect(mirror.holdsNode(["ReplicatedStorage"])).toBe(true);
		});

		it("should mount a node of the tree elsewhere when the service that holds it is mounted for the feature beside it", async () => {
			const packages = { Packages: { $path: "Packages" } };
			const mirror = await mirrorOf(
				{
					tree: {
						...own,
						ReplicatedStorage: {
							...packages,
							Shop: {
								Buy: event,
								$path: optional("src/Shop/Shared"),
							},
						},
					},
				},
				[
					placed(
						"src/Shop/Shared/Prices.luau",
						"ReplicatedStorage",
						"Shop",
						"Prices"
					),
				],
				[
					"/repo/src/Shop/Buy",
					"/repo/src/Shop/Shared",
					"/repo/Packages",
				],
				meta,
				{ ...own, ReplicatedStorage: packages },
				[],
				[
					{
						folder: onDisk("/repo/src/Shop/Buy"),
						instancePath: remote,
					},
				]
			);

			expect(mirror.file.tree.ReplicatedStorage).toMatchObject({
				$path: `${ROOT}/ReplicatedStorage`,
				Packages: { $path: `${ROOT}/~kept/0` },
			});
			expect(mirror.entries.map((entry) => entry.mirror)).not.toContain(
				"ReplicatedStorage/Packages"
			);
		});

		it.each<[string, object, Parameters<typeof mirrored>[1]]>([
			[
				"the folder routes it",
				event,
				{
					folder: "/repo/src/Shop/Buy@shared",
					texts: { "/repo/src/Shop/Buy@shared/init.meta.json": "{}" },
				},
			],
			["the meta is of another folder", event, { texts: {} }],
			["the folder is gone", event, { folders: [] }],
			[
				"the config's tree has the node",
				event,
				{ tree: written(event).tree },
			],
			["the node has children", { ...event, Kid: event }, {}],
		])("should keep the node when %s", async (_, node, options) => {
			const mirror = await mirrored(node, options);

			expect(mirror.holdsNode(remote)).toBe(true);
		});
	});

	it("should list the folder of a plain folder node that nothing was made from", async () => {
		const mirror = await mirrorOf(
			{
				tree: {
					$className: "DataModel",
					Workspace: { Map: { $className: "Folder" } },
				},
			},
			[]
		);

		expect([...mirror.treeFolders]).toEqual([
			["Workspace/Map", ["Workspace", "Map"]],
		]);
	});

	it("should keep a plain folder as a node when a child stays, and read it from a folder no parent reads", async () => {
		const mirror = await mirrorOf(
			{
				tree: {
					ServerScriptService: {
						Inventory: {
							$className: "Folder",
							Bag: {
								$path: optional(
									"src/Inventory/Bag@Server.luau"
								),
							},
							Lib: { $path: "vendor/lib" },
						},
					},
				},
			},
			[
				placed(
					"src/Inventory/Bag@Server.luau",
					"ServerScriptService",
					"Inventory",
					"Bag"
				),
			]
		);

		expect(mirror.file.tree).toEqual({
			ServerScriptService: {
				Inventory: {
					$className: "Folder",
					$path: `${ROOT}/ServerScriptService/Inventory`,
					Lib: { $path: `${ROOT}/~kept/0/lib` },
				},
			},
		});
	});

	it("should read a folder node that stays from a mirror folder outside the folders its parents read", async () => {
		const mirror = await mirrorOf(
			{
				tree: {
					ReplicatedStorage: {
						$className: "ReplicatedStorage",
						Shared: {
							$className: "Folder",
							Util: { $path: optional("src/Util.luau") },
							Net: {
								$path: optional("src/Net"),
								Types: {
									$path: optional("src/Net/Types.luau"),
								},
							},
						},
					},
				},
			},
			[
				placed("src/Util.luau", "ReplicatedStorage", "Shared", "Util"),
				placed(
					"src/Net/Types.luau",
					"ReplicatedStorage",
					"Shared",
					"Net",
					"Types"
				),
			],
			["/repo/src/Net"]
		);

		expect(mirror.file.tree).toEqual({
			ReplicatedStorage: {
				$className: "ReplicatedStorage",
				Shared: {
					$className: "Folder",
					$path: `${ROOT}/ReplicatedStorage/Shared`,
					Net: { $path: optional(`${ROOT}/~kept/0`) },
				},
			},
		});
		expect(mirror.entries).toContainEqual({
			mirror: "~kept/0",
			target: "/repo/src/Net",
			kind: "folder",
		});
		expect(mirror.entries).toContainEqual({
			mirror: "~kept/0/Types.luau",
			target: "/repo/src/Net/Types.luau",
			kind: "file",
		});
	});

	it("should read a folder a node mounts whole from the folder of its entry, and keep what lies below it out of that folder", async () => {
		const mirror = await mirrorOf(
			{
				tree: {
					ReplicatedStorage: {
						Net: {
							$path: "src/Net",
							Sub: {
								$className: "Folder",
								A: { $path: optional("src/A.luau") },
								B: { $path: "vendor/B" },
							},
						},
					},
				},
			},
			[placed("src/A.luau", "ReplicatedStorage", "Net", "Sub", "A")],
			["/repo/src/Net"]
		);

		expect(mirror.file.tree).toEqual({
			ReplicatedStorage: {
				Net: {
					$path: `${ROOT}/ReplicatedStorage/Net`,
					Sub: {
						$className: "Folder",
						$path: `${ROOT}/~kept/0`,
						B: { $path: `${ROOT}/~kept/1/B` },
					},
				},
			},
		});
	});

	it("should read a root that mounts a folder from a copy in the mirror", async () => {
		const mirror = await mirrorOf(
			{ name: "csv", tree: { $path: "src" } },
			[],
			["/repo/src"]
		);

		expect(mirror.file.tree).toEqual({ $path: `${ROOT}/~kept/0` });
		expect(mirror.entries).toEqual([
			{ mirror: "~kept/0", target: "/repo/src", kind: "folder" },
		]);
	});

	it("should read a root that mounts a file from a copy in the mirror", async () => {
		const mirror = await mirrorOf(
			{ name: "model", tree: { $path: "Model.rbxmx" } },
			[]
		);

		expect(mirror.file.tree).toEqual({
			$path: `${ROOT}/~kept/0/Model.rbxmx`,
		});
	});

	it("should refuse to make a project with a $path outside the mirror", () => {
		expect(() =>
			SyncbackMirror.assertInside(
				{ tree: { $className: "DataModel", A: { $path: "src" } } },
				ROOT
			)
		).toThrow('"src"');
	});

	it("should refuse a $path outside the mirror below a child whose key starts with $", () => {
		expect(() =>
			SyncbackMirror.assertInside(
				{
					tree: {
						$className: "DataModel",
						$Foo: { Inner: { $path: "lib/Mod" } },
					},
				},
				ROOT
			)
		).toThrow('"lib/Mod"');
	});

	it("should point a mount below a child whose key starts with $ at a copy in the mirror", async () => {
		const mirror = await mirrorOf(
			{
				tree: {
					ReplicatedStorage: {
						$Foo: {
							$className: "Folder",
							Inner: { $path: "lib/Mod" },
						},
					},
				},
			},
			[],
			["/repo/lib/Mod"]
		);

		expect(mirror.file.tree).toEqual({
			ReplicatedStorage: {
				$Foo: {
					$className: "Folder",
					$path: `${ROOT}/~kept/1`,
					Inner: { $path: `${ROOT}/~kept/0/Inner` },
				},
			},
		});
		expect(mirror.entries).toEqual([
			{
				mirror: "~kept/0/Inner",
				target: "/repo/lib/Mod",
				kind: "folder",
			},
		]);
	});

	it("should copy a nested project with what it reads, laid out as on disk", async () => {
		const mirror = await mirrorOf(
			{
				tree: {
					$className: "DataModel",
					ReplicatedStorage: {
						Nested: { $path: "nested.project.json" },
					},
				},
			},
			[],
			["/repo/lib"],
			{
				"/repo/nested.project.json": JSON.stringify({
					name: "Nested",
					tree: {
						Value: { $path: "string_value.txt" },
						Inner: { $path: "inner/inner.project.json" },
					},
				}),
				"/repo/inner/inner.project.json": JSON.stringify({
					name: "Inner",
					tree: { $path: "../lib" },
				}),
			}
		);

		expect(mirror.file.tree).toEqual({
			$className: "DataModel",
			ReplicatedStorage: {
				Nested: { $path: `${ROOT}/~kept/0/nested.project.json` },
			},
		});
		expect(mirror.entries).toEqual(
			expect.arrayContaining([
				{
					mirror: "~kept/0/nested.project.json",
					target: "/repo/nested.project.json",
					kind: "file",
				},
				{
					mirror: "~kept/0/inner/inner.project.json",
					target: "/repo/inner/inner.project.json",
					kind: "file",
				},
				{
					mirror: "~kept/0/string_value.txt",
					target: "/repo/string_value.txt",
					kind: "file",
				},
				{ mirror: "~kept/0/lib", target: "/repo/lib", kind: "folder" },
			])
		);
	});

	it("should copy a nested project the write placed as a project, not as a JSON file", async () => {
		const mirror = await mirrorOf(
			{
				tree: {
					$className: "DataModel",
					ServerScriptService: {
						Vendor: {
							$className: "Folder",
							Widget: {
								$path: optional(
									"src/Vendor/Widget@Server.project.json"
								),
							},
						},
					},
				},
			},
			[
				placed(
					"src/Vendor/Widget@Server.project.json",
					"ServerScriptService",
					"Vendor",
					"Widget"
				),
			],
			[],
			{
				"/repo/src/Vendor/Widget@Server.project.json": JSON.stringify({
					name: "Widget",
					tree: { $className: "Folder" },
				}),
			},
			{ $className: "DataModel" }
		);

		expect(mirror.entries).toEqual([
			{
				mirror: "~kept/0/Widget@Server.project.json",
				target: "/repo/src/Vendor/Widget@Server.project.json",
				kind: "file",
			},
		]);
		expect(mirror.file.tree).toEqual({
			$className: "DataModel",
			ServerScriptService: {
				Vendor: {
					$className: "Folder",
					Widget: {
						$path: optional(
							`${ROOT}/~kept/0/Widget@Server.project.json`
						),
					},
				},
			},
		});
	});

	it("should keep a file under its own name when the name of its instance would make Rojo read it as another kind of file", async () => {
		const files = [
			"Rates.model@Server.json",
			"Odd.meta@Server.json",
			"Odd.project@Server.json",
		];
		const mirror = await mirrorOf(
			{
				tree: {
					$className: "DataModel",
					ServerScriptService: {
						Inventory: {
							$className: "Folder",
							"Rates.model": {
								$path: optional(`src/Inventory/${files[0]}`),
							},
							"Odd.meta": {
								$path: optional(`src/Inventory/${files[1]}`),
							},
							"Odd.project": {
								$path: optional(`src/Inventory/${files[2]}`),
							},
						},
					},
				},
			},
			[
				placed(
					`src/Inventory/${files[0]}`,
					"ServerScriptService",
					"Inventory",
					"Rates.model"
				),
				placed(
					`src/Inventory/${files[1]}`,
					"ServerScriptService",
					"Inventory",
					"Odd.meta"
				),
				placed(
					`src/Inventory/${files[2]}`,
					"ServerScriptService",
					"Inventory",
					"Odd.project"
				),
			],
			[],
			{},
			{ $className: "DataModel" }
		);

		expect(
			mirror.entries
				.filter(({ mirror }) => !mirror.endsWith(".meta.json"))
				.map(({ mirror }) => mirror)
		).toEqual([
			`~kept/0/${files[0]}`,
			`~kept/1/${files[1]}`,
			`~kept/2/${files[2]}`,
		]);
	});

	it("should read a kept file and a folder kept under a spare folder as the instances they are", async () => {
		const mirror = await mirrorOf(
			{
				tree: {
					$path: "place",
					ReplicatedStorage: {
						Packages: { $path: "Packages" },
						Config: { $path: "config.yaml" },
					},
				},
			},
			[],
			["/repo/place", "/repo/Packages"]
		);

		expect(mirror.file.tree).toEqual({
			$path: `${ROOT}/~kept/0`,
			ReplicatedStorage: {
				Packages: { $path: `${ROOT}/~kept/1/Packages` },
				Config: { $path: `${ROOT}/~kept/2/config.yaml` },
			},
		});
		expect(mirror.instancePathOf("~kept/1/Packages/Promise")).toEqual([
			"ReplicatedStorage",
			"Packages",
			"Promise",
		]);
		expect(mirror.instancePathOf("~kept/2/config.yaml")).toEqual([
			"ReplicatedStorage",
			"Config",
		]);
		expect(mirror.instancePathOf("~kept/2/config.meta.json")).toEqual([
			"ReplicatedStorage",
			"Config",
		]);
	});

	it("should read the copy of a kept project as the instance it makes", async () => {
		const mirror = await mirrorOf(
			{
				tree: {
					$className: "DataModel",
					ReplicatedStorage: {
						Nested: { $path: "nested/default.project.json" },
					},
				},
			},
			[],
			["/repo/nested/lib"],
			{
				"/repo/nested/default.project.json": JSON.stringify({
					name: "Nested",
					tree: { $path: "lib" },
				}),
			}
		);

		expect(mirror.instancePathOf("~kept/0/default.project.json")).toEqual([
			"ReplicatedStorage",
			"Nested",
		]);
	});

	it("should read a file in a kept project's copy as the instance its project mounts it at", async () => {
		const mirror = await mirrorOf(
			{
				tree: {
					$className: "DataModel",
					ReplicatedStorage: {
						Nested: { $path: "nested/default.project.json" },
					},
				},
			},
			[],
			[
				"/repo/nested/lib",
				"/repo/nested/tools",
				"/repo/nested/inner/src",
			],
			{
				"/repo/nested/default.project.json": JSON.stringify({
					name: "Nested",
					tree: {
						$path: "lib",
						Tools: { $path: "tools" },
						Settings: { $path: "settings.luau" },
						Inner: { $path: "inner/inner.project.json" },
					},
				}),
				"/repo/nested/inner/inner.project.json": JSON.stringify({
					name: "Inner",
					tree: { $path: "src" },
				}),
			}
		);

		expect(mirror.instancePathOf("~kept/0/lib/Util.luau")).toEqual([
			"ReplicatedStorage",
			"Nested",
			"Util.luau",
		]);
		expect(mirror.instancePathOf("~kept/0/tools/Hammer.luau")).toEqual([
			"ReplicatedStorage",
			"Nested",
			"Tools",
			"Hammer.luau",
		]);
		expect(mirror.instancePathOf("~kept/0/settings.luau")).toEqual([
			"ReplicatedStorage",
			"Nested",
			"Settings",
		]);
		expect(mirror.instancePathOf("~kept/0/settings.meta.json")).toEqual([
			"ReplicatedStorage",
			"Nested",
			"Settings",
		]);
		expect(mirror.instancePathOf("~kept/0/inner/src/Deep.luau")).toEqual([
			"ReplicatedStorage",
			"Nested",
			"Inner",
			"Deep.luau",
		]);
	});

	it("should give the path in the project of a mirror path, and none for a new one", async () => {
		const mirror = await mirrorOf(
			{
				tree: {
					ServerScriptService: {
						Bag: { $path: optional("src/Bag@Server.luau") },
						Panel: { $path: optional("src/Panel") },
					},
				},
			},
			[
				placed("src/Bag@Server.luau", "ServerScriptService", "Bag"),
				placed(
					"src/Panel/Row.luau",
					"ServerScriptService",
					"Panel",
					"Row"
				),
			],
			["/repo/src/Panel"]
		);

		expect(mirror.targetOf("ServerScriptService/Bag.luau")).toEqual(
			"/repo/src/Bag@Server.luau"
		);
		expect(mirror.targetOf("ServerScriptService/Panel/New.luau")).toEqual(
			"/repo/src/Panel/New.luau"
		);
		expect(
			mirror.targetOf("ServerScriptService/Mail.luau")
		).toBeUndefined();
	});

	it("should write each sync rule for the mirror files it matched, and leave out the legacy LocalScript rule", async () => {
		const mirror = await mirrorOf(
			{
				syncRules: [
					{
						pattern: "src/Hud.client.luau",
						use: "legacyClientScript",
					},
					{
						pattern: "src/**/*.mock.luau",
						use: "moduleScript",
						suffix: ".mock.luau",
					},
				],
				tree: {},
			},
			[]
		);

		expect(
			mirror.rulesFor(
				[
					{
						mirror: "StarterPlayer/StarterPlayerScripts/Hud.client.luau",
						target: "/repo/src/Hud.client.luau",
					},
					{
						mirror: "ServerScriptService/A.mock.luau",
						target: "/repo/src/A.mock.luau",
					},
				],
				ROOT,
				"/repo"
			)
		).toEqual([
			{
				pattern: `${ROOT}/ServerScriptService/A.mock.luau`,
				use: "moduleScript",
				suffix: ".mock.luau",
			},
		]);
		expect(mirror.file).not.toHaveProperty("syncRules");
	});

	it("should leave out a mirror file a sync rule's exclude matches", async () => {
		const mirror = await mirrorOf(
			{
				syncRules: [
					{
						pattern: "src/**/*.luau",
						exclude: "src/**/*.spec.luau",
						use: "moduleScript",
					},
				],
				tree: {},
			},
			[]
		);

		expect(
			mirror.rulesFor(
				[
					{
						mirror: "ServerScriptService/A.luau",
						target: "/repo/src/A.luau",
					},
					{
						mirror: "ServerScriptService/A.spec.luau",
						target: "/repo/src/A.spec.luau",
					},
				],
				ROOT,
				"/repo"
			)
		).toEqual([
			{
				pattern: `${ROOT}/ServerScriptService/A.luau`,
				use: "moduleScript",
			},
		]);
	});

	it("should give a path in a folder mounted inside another the target of the inner folder", async () => {
		const mirror = await mirrorOf(
			{
				tree: {
					ServerScriptService: {
						Panel: {
							$path: "src/Panel",
							Inner: { $path: optional("src/Other") },
						},
					},
				},
			},
			[
				placed(
					"src/Other/Row.luau",
					"ServerScriptService",
					"Panel",
					"Inner",
					"Row"
				),
			],
			["/repo/src/Panel", "/repo/src/Other"]
		);

		expect(
			mirror.targetOf("ServerScriptService/Panel/Inner/New.luau")
		).toEqual("/repo/src/Other/New.luau");
	});

	it("should give a node below a kept file a folder of its own for the children Studio adds", async () => {
		const mirror = await mirrorOf(
			{
				tree: {
					ServerScriptService: {
						Lib: {
							$path: "lib/Lib.luau",
							Child: { $className: "Folder" },
						},
					},
				},
			},
			[]
		);

		const [folder] = mirror.nodeFolders;
		expect(folder.node).toEqual(["ServerScriptService", "Lib", "Child"]);
		expect(
			(mirror.file.tree.ServerScriptService as RojoNode).Lib
		).toMatchObject({
			$path: `${ROOT}/~kept/0/Lib.luau`,
			Child: { $className: "Folder", $path: `${ROOT}/${folder.mirror}` },
		});
	});

	it("should keep a file in a source path that the write did not place as a file of its own", async () => {
		const mirror = await mirrorOf(
			{
				tree: {
					ServerScriptService: { Other: { $path: "src/Other.luau" } },
				},
			},
			[],
			[],
			{},
			{ $className: "DataModel" }
		);

		expect(mirror.entries).toEqual([
			{
				mirror: "~kept/0/Other.luau",
				target: "/repo/src/Other.luau",
				kind: "file",
			},
			{
				mirror: "~kept/0/Other.meta.json",
				target: "/repo/src/Other.meta.json",
				kind: "file",
			},
		]);
	});

	it("should read an init script of the user's tree beside a moved sibling from a spare folder named for the init", async () => {
		const shop = "/repo/src/Shop/init@Server.luau";
		const mirror = await mirrorOf(
			{
				tree: {
					ServerScriptService: {
						Shop: { $path: optional("src/Shop/init@Server.luau") },
						Bag: { $path: optional("src/Bag@Server.luau") },
					},
				},
			},
			[
				{
					...placed(
						"src/Shop/init@Server.luau",
						"ServerScriptService",
						"Shop"
					),
					folderNodes: [
						{
							instancePath: ["ServerScriptService", "Shop"],
							folder: "/repo/src/Shop",
						},
					],
				},
				placed("src/Bag@Server.luau", "ServerScriptService", "Bag"),
			]
		);

		expect(mirror.entries).toEqual(
			expect.arrayContaining([
				{ mirror: "~kept/0/init.luau", target: shop, kind: "file" },
				{
					mirror: "~kept/0/init.meta.json",
					target: "/repo/src/Shop/init@Server.meta.json",
					kind: "file",
				},
			])
		);
		expect(mirror.instancePathOf("~kept/0/New.luau")).toEqual([
			"ServerScriptService",
			"Shop",
			"New.luau",
		]);
	});

	it("should copy each project and path a nested project reads once, and a project it names that is missing or broken", async () => {
		const mirror = await mirrorOf(
			{
				tree: {
					ReplicatedStorage: { Kit: { $path: "kit.project.json" } },
				},
			},
			[],
			["/repo/lib"],
			{
				"/repo/kit.project.json": JSON.stringify({
					tree: {
						A: { $path: "lib" },
						B: { $path: "lib" },
						C: { $path: "gone.project.json" },
						D: { $path: "bad.project.json" },
						E: { $path: "inner.project.json" },
						F: { $path: "inner.project.json" },
					},
				}),
				"/repo/bad.project.json": "{",
				"/repo/inner.project.json": JSON.stringify({
					tree: { $path: "lib" },
				}),
			}
		);

		expect(mirror.entries).toEqual([
			{
				mirror: "~kept/0/kit.project.json",
				target: "/repo/kit.project.json",
				kind: "file",
			},
			{
				mirror: "~kept/0/gone.project.json",
				target: "/repo/gone.project.json",
				kind: "file",
			},
			{
				mirror: "~kept/0/bad.project.json",
				target: "/repo/bad.project.json",
				kind: "file",
			},
			{
				mirror: "~kept/0/inner.project.json",
				target: "/repo/inner.project.json",
				kind: "file",
			},
			{ mirror: "~kept/0/lib", target: "/repo/lib", kind: "folder" },
		]);
	});
});
