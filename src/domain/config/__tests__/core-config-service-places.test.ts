import { errorDiagnostic } from "../../../platform/diagnostics/diagnostic.js";
import path from "path";
import {
	errors,
	fs,
	plain,
	resolved,
	selection,
	service,
	start,
	useConfigFixture,
	write,
} from "./config-fixture.js";

const ROUTES = { server: "ServerScriptService", "*": "ReplicatedStorage" };

const onDisk = (file: string): string => path.resolve(file);

describe("CoreConfigService places", () => {
	useConfigFixture();

	beforeEach(async () => {
		await fs.createDirectory("/repo/places/shared/src");
		await fs.createDirectory("/repo/places/lobby/src");
		await write("/repo/places/lobby/default.rogen.json", {
			name: "Lobby",
			sourcePaths: ["../shared/src", "src"],
			routes: ROUTES,
		});
	});

	const lobby = (cwd = "/repo/places/lobby") => start({}, cwd);

	it("should read a place as a project of its own folder", async () => {
		await lobby();

		expect(plain(resolved())).toMatchObject({
			file: "/repo/places/lobby/default.rogen.json",
			name: "Lobby",
			projectFile: "/repo/places/lobby/default.project.json",
		});
	});

	it("should list the shared code and then the place's own as source paths", async () => {
		await lobby();

		expect(resolved()?.sourcePaths).toEqual([
			"/repo/places/shared/src",
			"/repo/places/lobby/src",
		]);
	});

	it("should read only what the place's file says", async () => {
		await write("/repo/default.rogen.json", {
			name: "Root",
			globIgnorePaths: ["**/*.spec.luau"],
			routes: { "*": "Workspace" },
		});
		await lobby();

		expect(plain(resolved())).toMatchObject({
			routes: ROUTES,
			ignored: [],
		});
	});

	it("should take servePort, servePlaceIds, placeId and gameId as ordinary keys", async () => {
		await write("/repo/places/lobby/default.rogen.json", {
			name: "Lobby",
			servePort: 34873,
			servePlaceIds: [1],
			placeId: 2,
			gameId: 3,
			routes: ROUTES,
		});
		await lobby();

		expect(errors()).toEqual([]);
		expect(resolved()?.project.getFile()).toMatchObject({
			servePort: 34873,
			servePlaceIds: [1],
			placeId: 2,
			gameId: 3,
		});
	});

	it("should not number the places: no port is computed", async () => {
		await lobby();

		expect(resolved()?.project.servePort).toBeUndefined();
	});

	it("should not read a config in the folders below the one it selected", async () => {
		await write("/repo/default.rogen.json", { name: "Root" });
		await start();

		expect(selection.files).toEqual(
			new Set(["/repo/default.rogen.json", "/repo/default.rogen.jsonc"])
		);
	});

	it("should fail for the folder of the shared code, which has no config", async () => {
		const result = await start({ names: ["places/shared"] });

		expect(result.isErr()).toBe(true);
		expect((result as { error: Error }).error.message).toContain(
			'No default.rogen.json or default.project.json in "places/shared"'
		);
	});

	it("should fail for a path that does not exist", async () => {
		const result = await start({ names: ["places/lobbby"] });

		expect(result.isErr()).toBe(true);
		expect((result as { error: Error }).error.message).toContain(
			'"places/lobbby" not found'
		);
	});
});

describe("CoreConfigService selectCovering", () => {
	useConfigFixture();

	beforeEach(async () => {
		await fs.createDirectory("/repo/places/shared/src");
		await fs.createDirectory("/repo/places/lobby/src");
		await fs.createDirectory("/repo/places/arena/src");
		for (const name of ["lobby", "arena"])
			await write(`/repo/places/${name}/default.rogen.json`, {
				name,
				sourcePaths: ["../shared/src", "src"],
				routes: ROUTES,
			});
		await start();
	});

	it("should group the paths by the config that covers them, in the order given", async () => {
		const covered = (
			await service.selectCovering([
				onDisk("/repo/places/arena/src/A.luau"),
				onDisk("/repo/places/lobby/src/B.luau"),
				onDisk("/repo/places/arena/src/C.luau"),
			])
		).unwrap();

		expect(
			covered.groups.map(({ selection, indexes, whole }) => ({
				file: selection.entries[0].file,
				indexes,
				whole,
			}))
		).toEqual([
			{
				file: "/repo/places/arena/default.rogen.json",
				indexes: [0, 2],
				whole: false,
			},
			{
				file: "/repo/places/lobby/default.rogen.json",
				indexes: [1],
				whole: false,
			},
		]);
	});

	it("should answer a path that no config above reads through the configs beside it that do", async () => {
		const covered = (
			await service.selectCovering([
				onDisk("/repo/places/shared/src/A.luau"),
			])
		).unwrap();

		expect(
			covered.groups.map(({ selection, indexes }) => [
				selection.entries[0].file,
				indexes,
			])
		).toEqual([
			["/repo/places/arena/default.rogen.json", [0]],
			["/repo/places/lobby/default.rogen.json", [0]],
		]);
		expect(covered.uncovered).toEqual([]);
	});

	it("should leave out a path that no config reads, by its position", async () => {
		const covered = (
			await service.selectCovering([
				onDisk("/repo/places/shared/A.luau"),
				onDisk("/repo/places/lobby/src/B.luau"),
			])
		).unwrap();

		expect(covered.uncovered).toEqual([0]);
		expect(covered.groups).toHaveLength(1);
	});

	it("should name the places that read shared code through their source paths", async () => {
		expect(
			await service.readersOf(onDisk("/repo/places/shared/src/A.luau"))
		).toEqual([
			"/repo/places/arena/default.rogen.json",
			"/repo/places/lobby/default.rogen.json",
		]);
	});

	it("should name a place whose config is broken as a reader only when no other place reads the file", async () => {
		await write("/repo/places/arena/default.rogen.json", "{ nope");
		await start();
		const file = onDisk("/repo/places/shared/src/A.luau");

		expect(await service.readersOf(file)).toEqual([
			"/repo/places/lobby/default.rogen.json",
		]);

		await write("/repo/places/lobby/default.rogen.json", {
			name: "lobby",
			sourcePaths: ["src"],
			routes: ROUTES,
		});
		await start();

		expect(await service.readersOf(file)).toEqual([
			"/repo/places/arena/default.rogen.json",
		]);
	});

	it("should answer a file outside the default's source paths by the default, not by a broken project beside it", async () => {
		await write("/repo/default.rogen.json", { routes: ROUTES });
		await write("/repo/places/arena/default.rogen.json", "{ nope");
		await start();

		expect(await service.coversOf(onDisk("/repo/README.md"))).toEqual([
			{ file: "/repo/default.rogen.json", whole: false },
		]);
	});

	it("should take the readers of the nearest folder level, however many folders are beside the file", async () => {
		for (let index = 0; index < 20; index++)
			for (let inner = 0; inner < 12; inner++)
				await fs.createDirectory(
					`/repo/places/shared/src/c${index}/d${inner}`
				);
		await start();

		expect(
			await service.readersOf(onDisk("/repo/places/shared/src/A.luau"))
		).toEqual([
			"/repo/places/arena/default.rogen.json",
			"/repo/places/lobby/default.rogen.json",
		]);
	});

	it("should name the places that mount a folder through their tree as its readers", async () => {
		await fs.createDirectory("/repo/Packages");
		for (const name of ["lobby", "arena"])
			await write(`/repo/places/${name}/default.rogen.json`, {
				name,
				sourcePaths: ["src"],
				routes: ROUTES,
				tree: {
					$className: "DataModel",
					ReplicatedStorage: {
						Packages: { $path: "../../Packages" },
					},
				},
			});
		await start();

		expect(
			await service.readersOf(onDisk("/repo/Packages/Promise.luau"))
		).toEqual([
			"/repo/places/arena/default.rogen.json",
			"/repo/places/lobby/default.rogen.json",
		]);
	});

	it("should name the readers of a folder by the folder itself", async () => {
		expect(
			await service.readersOf(onDisk("/repo/places/shared/src"))
		).toEqual([
			"/repo/places/arena/default.rogen.json",
			"/repo/places/lobby/default.rogen.json",
		]);
	});

	it("should fail when the config covering a path can't be selected", async () => {
		await write("/repo/places/lobby/dist.rogen.json", {});
		await write("/repo/places/lobby/dist.rogen.jsonc", {});

		const result = await service.selectCovering([
			onDisk("/repo/places/lobby/dist.rogen.json"),
		]);

		expect(result.isErr()).toBe(true);
	});

	it("should name no reader for a file in no place's source paths", async () => {
		await start();

		expect(
			await service.readersOf(onDisk("/repo/places/shared/A.luau"))
		).toEqual([]);
	});

	it("should find the readers from inside the shared folder up to the repository root", async () => {
		await fs.createDirectory("/repo/.git");
		await start({}, "/repo/places/shared");

		expect(
			await service.readersOf(onDisk("/repo/places/shared/src/A.luau"))
		).toEqual([
			"/repo/places/arena/default.rogen.json",
			"/repo/places/lobby/default.rogen.json",
		]);
	});

	it("should look no higher than the folder shared with the working directory outside a repository", async () => {
		await start({}, "/repo/places/shared");

		expect(
			await service.readersOf(onDisk("/repo/places/shared/src/A.luau"))
		).toEqual([]);
	});

	it("should take a rokit.toml as the root of a repository without git", async () => {
		await fs.writeFile("/repo/rokit.toml", "");
		await start({}, "/repo/places/shared");

		expect(
			await service.readersOf(onDisk("/repo/places/shared/src/A.luau"))
		).toEqual([
			"/repo/places/arena/default.rogen.json",
			"/repo/places/lobby/default.rogen.json",
		]);
	});

	it("should mark a config named by its own file as read whole", async () => {
		const covered = (
			await service.selectCovering([
				onDisk("/repo/places/lobby/default.rogen.json"),
			])
		).unwrap();

		expect(covered.groups[0]).toMatchObject({ whole: true });
	});

	it("should stand the default of the working directory for an undefined target", async () => {
		await start({}, "/repo/places/arena");

		const covered = (await service.selectCovering([undefined])).unwrap();

		expect(covered.groups[0].selection.entries[0].file).toEqual(
			"/repo/places/arena/default.rogen.json"
		);
	});

	it("should read the working directory's config once for a path in it and an undefined target", async () => {
		await fs.createDirectory("/repo/.git");
		await start({}, "/repo/places/arena");

		const covered = (
			await service.selectCovering([
				undefined,
				onDisk("/repo/places/arena/src/A.luau"),
			])
		).unwrap();

		expect(
			covered.groups.map(({ selection, indexes }) => [
				selection.entries[0].file,
				indexes,
			])
		).toEqual([["/repo/places/arena/default.rogen.json", [0, 1]]]);
		expect(covered.around).toEqual([
			"/repo/places/lobby/default.rogen.json",
		]);
	});

	it("should answer an undefined target through the places below a working directory without a config", async () => {
		const covered = (await service.selectCovering([undefined])).unwrap();

		expect(
			covered.groups.map(({ selection }) => selection.entries[0].file)
		).toEqual([
			"/repo/places/arena/default.rogen.json",
			"/repo/places/lobby/default.rogen.json",
		]);
	});

	it("should answer an undefined target through the places beside a folder without a config", async () => {
		await fs.createDirectory("/repo/.git");
		await start({}, "/repo/places/shared");

		const covered = (await service.selectCovering([undefined])).unwrap();

		expect(
			covered.groups.map(({ selection }) => selection.entries[0].file)
		).toEqual([
			"/repo/places/arena/default.rogen.json",
			"/repo/places/lobby/default.rogen.json",
		]);
	});

	it("should fail when no config is here, above, beside or below and a target needs one", async () => {
		await fs.createDirectory("/repo/.git");
		await fs.createDirectory("/repo/tools");
		await start({}, "/repo/tools");
		for (const name of ["lobby", "arena"])
			await fs.delete(`/repo/places/${name}/default.rogen.json`);

		const result = await service.selectCovering([undefined]);

		expect(result.isErr()).toBe(true);
	});

	it("should answer an undefined target by the configs named with it, which then answer only for it", async () => {
		const covered = (
			await service.selectCovering(
				[
					onDisk("/repo/places/lobby/default.rogen.json"),
					undefined,
					onDisk("/repo/places/arena/default.rogen.json"),
				],
				true
			)
		).unwrap();

		expect(
			covered.groups.map(({ selection, indexes, whole }) => ({
				file: selection.entries[0].file,
				indexes,
				whole,
			}))
		).toEqual([
			{
				file: "/repo/places/lobby/default.rogen.json",
				indexes: [1],
				whole: false,
			},
			{
				file: "/repo/places/arena/default.rogen.json",
				indexes: [1],
				whole: false,
			},
		]);
		expect(covered.uncovered).toEqual([]);
	});

	it("should still read a named config whole beside an undefined target when not scoping", async () => {
		const covered = (
			await service.selectCovering([
				onDisk("/repo/places/lobby/default.rogen.json"),
				undefined,
			])
		).unwrap();

		expect(covered.groups).toMatchObject([
			{ indexes: [0, 1], whole: true },
		]);
	});

	it("should keep a path given beside a config named for an undefined target", async () => {
		const covered = (
			await service.selectCovering(
				[
					onDisk("/repo/places/lobby/default.rogen.json"),
					undefined,
					onDisk("/repo/places/lobby/src/B.luau"),
				],
				true
			)
		).unwrap();

		expect(covered.groups).toMatchObject([
			{ indexes: [1, 2], whole: false },
		]);
	});
	it("should answer a path through the config named with it, not the one that covers it", async () => {
		const covered = (
			await service.selectCovering(
				[
					onDisk("/repo/places/arena/default.rogen.json"),
					onDisk("/repo/places/lobby/src/B.luau"),
				],
				true
			)
		).unwrap();

		expect(
			covered.groups.map(({ selection, indexes, whole }) => ({
				file: selection.entries[0].file,
				indexes,
				whole,
			}))
		).toEqual([
			{
				file: "/repo/places/arena/default.rogen.json",
				indexes: [1],
				whole: false,
			},
		]);
	});

	it("should read a named config whole, and each path by its own config, unless asked to scope", async () => {
		const covered = (
			await service.selectCovering([
				onDisk("/repo/places/arena/default.rogen.json"),
				onDisk("/repo/places/lobby/src/B.luau"),
			])
		).unwrap();

		expect(
			covered.groups.map(({ selection, indexes, whole }) => [
				selection.entries[0].file,
				indexes,
				whole,
			])
		).toEqual([
			["/repo/places/arena/default.rogen.json", [0], true],
			["/repo/places/lobby/default.rogen.json", [1], false],
		]);
	});

	it("should answer a path through each config named with it", async () => {
		const covered = (
			await service.selectCovering(
				[
					onDisk("/repo/places/arena/default.rogen.json"),
					onDisk("/repo/places/lobby/default.rogen.json"),
					onDisk("/repo/places/shared/src/A.luau"),
				],
				true
			)
		).unwrap();

		expect(
			covered.groups.map(({ selection, indexes }) => [
				selection.entries[0].file,
				indexes,
			])
		).toEqual([
			["/repo/places/arena/default.rogen.json", [2]],
			["/repo/places/lobby/default.rogen.json", [2]],
		]);
		expect(covered.uncovered).toEqual([]);
	});
});

describe("CoreConfigService selectCovering for an instance", () => {
	useConfigFixture();

	const filesOf = async (cwd: string) => {
		await start({}, cwd).catch(() => undefined);
		const covered = await service.selectCovering([undefined]);
		return covered.map(({ groups }) =>
			groups.map(({ selection }) => selection.entries[0].file)
		);
	};

	beforeEach(async () => {
		await fs.createDirectory("/repo/src/common");
		await fs.createDirectory("/repo/src/match/arena");
		for (const name of ["lobby", "match"])
			await write(`/repo/${name}.rogen.json`, {
				name,
				sourcePaths: ["src/common", `src/${name}`],
				routes: ROUTES,
			});
	});

	it("should answer through every place of a folder that has no default", async () => {
		expect((await filesOf("/repo")).unwrap()).toEqual([
			"/repo/lobby.rogen.json",
			"/repo/match.rogen.json",
		]);
	});

	it("should answer through the places of the nearest folder above that has any", async () => {
		expect((await filesOf("/repo/src/match/arena")).unwrap()).toEqual([
			"/repo/lobby.rogen.json",
			"/repo/match.rogen.json",
		]);
	});

	it("should answer through the default and the places beside it alike", async () => {
		await write("/repo/default.rogen.json", { routes: ROUTES });

		expect((await filesOf("/repo/src/match")).unwrap()).toEqual([
			"/repo/default.rogen.json",
			"/repo/lobby.rogen.json",
			"/repo/match.rogen.json",
		]);
	});

	it("should answer through the default of the working directory and the configs beside it", async () => {
		await write("/repo/default.rogen.json", { routes: ROUTES });

		expect((await filesOf("/repo")).unwrap()).toEqual([
			"/repo/default.rogen.json",
			"/repo/lobby.rogen.json",
			"/repo/match.rogen.json",
		]);
	});

	it("should answer through a plain project file above that has no config", async () => {
		for (const name of ["lobby", "match"])
			await fs.delete(`/repo/${name}.rogen.json`);
		await write("/repo/default.project.json", {
			name: "Game",
			tree: { $className: "DataModel" },
		});

		expect((await filesOf("/repo/src/match")).unwrap()).toEqual([
			"/repo/default.project.json",
		]);
	});

	it("should answer through a plain project file and the configs beside it", async () => {
		await write("/repo/default.project.json", {
			name: "Game",
			tree: { $className: "DataModel" },
		});

		expect((await filesOf("/repo")).unwrap()).toEqual([
			"/repo/default.project.json",
			"/repo/lobby.rogen.json",
			"/repo/match.rogen.json",
		]);
	});

	it("should find the places below however many folders another folder there holds", async () => {
		for (const name of ["lobby", "match"]) {
			await fs.delete(`/repo/${name}.rogen.json`);
			await write(`/repo/places/${name}/default.rogen.json`, {
				routes: ROUTES,
			});
		}
		for (let index = 0; index < 250; index++)
			await fs.createDirectory(`/repo/assets/a${index}`);

		expect((await filesOf("/repo")).unwrap()).toEqual([
			"/repo/places/lobby/default.rogen.json",
			"/repo/places/match/default.rogen.json",
		]);
	});

	it("should answer through plain project files in the folders below", async () => {
		for (const name of ["lobby", "match"]) {
			await fs.delete(`/repo/${name}.rogen.json`);
			await write(`/repo/places/${name}/default.project.json`, {
				name,
				tree: { $className: "DataModel" },
			});
		}
		for (let index = 0; index < 250; index++)
			await write(`/repo/assets/${index}.png`, "");

		expect((await filesOf("/repo")).unwrap()).toEqual([
			"/repo/places/lobby/default.project.json",
			"/repo/places/match/default.project.json",
		]);
	});

	it("should answer through the default of the working directory alone when it is the only config", async () => {
		await write("/repo/src/match/default.rogen.json", { routes: ROUTES });

		expect((await filesOf("/repo/src/match")).unwrap()).toEqual([
			"/repo/src/match/default.rogen.json",
		]);
	});

	it("should answer through the places in the folders below when none is here or above", async () => {
		for (const name of ["lobby", "match"]) {
			await fs.delete(`/repo/${name}.rogen.json`);
			await write(`/repo/places/${name}/default.rogen.json`, {
				routes: ROUTES,
			});
		}

		expect((await filesOf("/repo")).unwrap()).toEqual([
			"/repo/places/lobby/default.rogen.json",
			"/repo/places/match/default.rogen.json",
		]);
	});

	it("should fail as before when the working directory holds a folder named as the default", async () => {
		await fs.createDirectory("/repo/src/match/default.rogen.json");

		expect((await filesOf("/repo/src/match")).isErr()).toBe(true);
	});

	it("should fail as before when the working directory holds a config that needs migrating", async () => {
		await start({}, "/repo/src/match").catch(() => undefined);
		service.registerFolderCheck(async (folder) =>
			folder === path.resolve("/repo/src/match")
				? [
						errorDiagnostic(
							"legacy.config",
							{ resource: folder },
							"old"
						),
					]
				: []
		);

		expect((await service.selectCovering([undefined])).isErr()).toBe(true);
	});

	it("should fail as before when the working directory holds two defaults", async () => {
		await write("/repo/src/match/default.rogen.json", { routes: ROUTES });
		await write("/repo/src/match/default.rogen.jsonc", { routes: ROUTES });

		expect((await filesOf("/repo/src/match")).isErr()).toBe(true);
	});

	it("should fail as before when a folder holds two defaults", async () => {
		await write("/repo/default.rogen.json", { routes: ROUTES });
		await write("/repo/default.rogen.jsonc", { routes: ROUTES });

		expect((await filesOf("/repo/src/match")).isErr()).toBe(true);
	});
});

describe("CoreConfigService coversOf", () => {
	useConfigFixture();

	beforeEach(async () => {
		await fs.createDirectory("/repo/src/pkg");
		await fs.createDirectory("/repo/tools");
		await write("/repo/default.rogen.json", {
			name: "Game",
			routes: ROUTES,
		});
		await write("/repo/src/pkg/default.project.json", { name: "Pkg" });
		await write("/repo/tools/default.project.json", { name: "Tools" });
		await write("/repo/src/pkg/init.luau", "");
		await write("/repo/tools/run.luau", "");
	});

	describe("beside a config that compiles", () => {
		beforeEach(async () => {
			await write("/repo/dist.rogen.json", {
				name: "Game",
				routes: ROUTES,
				compiledPath: "dist",
			});
			await write("/repo/dist/A.luau", "");
			await write("/repo/src/A.luau", "");
		});

		it("should cover a compiled file by the config that compiles it, not the default", async () => {
			expect(await service.coversOf("/repo/dist/A.luau")).toEqual([
				{ file: "/repo/dist.rogen.json", whole: false },
			]);
		});

		it("should keep the default for a file it reads", async () => {
			expect(await service.coversOf("/repo/src/A.luau")).toEqual([
				{ file: "/repo/default.rogen.json", whole: false },
			]);
		});

		it("should cover a file the default above doesn't read by the configs beside it that do", async () => {
			await write("/repo/places/lobby/default.rogen.json", {
				name: "Lobby",
				sourcePaths: ["../shared"],
				routes: ROUTES,
			});
			await write("/repo/places/shared/A.luau", "");

			expect(
				await service.coversOf("/repo/places/shared/A.luau")
			).toEqual([
				{ file: "/repo/places/lobby/default.rogen.json", whole: false },
			]);
		});

		it("should keep the default for a file no config reads, which it then reports", async () => {
			expect(await service.coversOf("/repo/tools/run.luau")).toEqual([
				{ file: "/repo/tools/default.project.json", whole: false },
			]);
			expect(await service.coversOf("/repo/README.md")).toEqual([
				{ file: "/repo/default.rogen.json", whole: false },
			]);
		});
	});

	it("should skip a plain project file inside the source paths of a config above it", async () => {
		expect(await service.coversOf("/repo/src/pkg/init.luau")).toEqual([
			{ file: "/repo/default.rogen.json", whole: false },
		]);
	});

	it("should cover a project file inside the source paths of a config above it as a file of that config", async () => {
		await write("/repo/src/Shop/Items.project.json", { name: "Items" });

		expect(
			await service.coversOf("/repo/src/pkg/default.project.json")
		).toEqual([{ file: "/repo/default.rogen.json", whole: false }]);
		expect(
			await service.coversOf("/repo/src/Shop/Items.project.json")
		).toEqual([{ file: "/repo/default.rogen.json", whole: false }]);
	});

	it("should keep a plain project file outside every source path above it", async () => {
		expect(await service.coversOf("/repo/tools/run.luau")).toEqual([
			{ file: "/repo/tools/default.project.json", whole: false },
		]);
	});

	it("should group a path under the nested project with the config above it", async () => {
		const covered = (
			await service.selectCovering([onDisk("/repo/src/pkg/init.luau")])
		).unwrap();

		expect(covered.groups[0].selection.entries[0].file).toEqual(
			"/repo/default.rogen.json"
		);
	});

	it("should cover an existing project file path whole by the config beside it", async () => {
		await write("/repo/dist.rogen.json", { name: "Dist" });
		await write("/repo/dist.project.json", { name: "Dist" });

		expect(await service.coversOf("/repo/dist.project.json")).toEqual([
			{ file: "/repo/dist.rogen.json", whole: true },
		]);
	});

	it("should cover an existing project file path with no config beside it as itself, whole", async () => {
		await write("/repo/gone.project.json", { name: "Gone" });

		expect(await service.coversOf("/repo/gone.project.json")).toEqual([
			{ file: "/repo/gone.project.json", whole: true },
		]);
	});
	it("should keep a plain project file when only plain projects lie above it, up to the root", async () => {
		await write("/default.project.json", { name: "Root" });

		expect(await service.coversOf("/repo/tools/run.luau")).toEqual([
			{ file: "/repo/tools/default.project.json", whole: false },
		]);
	});

	it("should keep a plain project file when the config above it is broken", async () => {
		await fs.delete("/repo/default.rogen.json");
		await write("/default.rogen.json", "{");

		expect(await service.coversOf("/repo/tools/run.luau")).toEqual([
			{ file: "/repo/tools/default.project.json", whole: false },
		]);
	});
});

describe("CoreConfigService coversOf named configs", () => {
	useConfigFixture();

	const place = (name: string, sourcePaths: string[]) =>
		write(`/repo/${name}.rogen.json`, {
			name,
			sourcePaths,
			routes: ROUTES,
		});

	beforeEach(async () => {
		for (const folder of ["common", "game", "lobby"])
			await fs.createDirectory(`/repo/src/${folder}`);
		await place("game", ["src/common", "src/game"]);
		await place("lobby", ["src/common", "src/lobby"]);
		await start();
	});

	const filesOf = async (target: string) =>
		(await service.coversOf(target)).map(({ file }) => file);

	it("should leave out a config that compiles the same sources as one that doesn't", async () => {
		await write("/repo/game.dist.rogen.json", {
			name: "game",
			sourcePaths: ["src/common", "src/game"],
			compiledPath: "dist",
			routes: ROUTES,
		});

		expect(await filesOf("/repo/src/common/Util.luau")).toEqual([
			"/repo/game.rogen.json",
			"/repo/lobby.rogen.json",
		]);
		expect(await filesOf("/repo/dist/common/Util.luau")).toEqual([
			"/repo/game.dist.rogen.json",
		]);
	});

	it("should take the one named config whose source paths hold the file", async () => {
		expect(await filesOf("/repo/src/game/Main.luau")).toEqual([
			"/repo/game.rogen.json",
		]);
	});

	it("should take every named config that holds a shared file, whether or not it exists yet", async () => {
		expect(await filesOf("/repo/src/common/New/Util.luau")).toEqual([
			"/repo/game.rogen.json",
			"/repo/lobby.rogen.json",
		]);
	});

	it("should take every config that has a source path inside a folder", async () => {
		expect(await filesOf("/repo/src")).toEqual([
			"/repo/game.rogen.json",
			"/repo/lobby.rogen.json",
		]);
		expect(await filesOf("/repo/src/lobby")).toEqual([
			"/repo/lobby.rogen.json",
		]);
	});

	it("should cover nothing for a file in no source path", async () => {
		expect(await filesOf("/repo/README.md")).toEqual([]);
		expect(await filesOf("/repo/src/other/A.luau")).toEqual([]);
	});

	it("should prefer a default config at or above the file to the named ones", async () => {
		await write("/repo/src/game/default.rogen.json", { name: "Inner" });

		expect(await filesOf("/repo/src/game/Main.luau")).toEqual([
			"/repo/src/game/default.rogen.json",
		]);
	});

	it("should not keep a copy beside another config for a path neither covers", async () => {
		await write("/repo/game2.rogen.json", {
			name: "game",
			sourcePaths: ["src/common", "src/game"],
			routes: ROUTES,
		});

		expect(await filesOf("/repo/src/lobby/Main.luau")).toEqual([
			"/repo/lobby.rogen.json",
		]);
		expect(await filesOf("/repo/src/game/Main.luau")).toEqual([
			"/repo/game.rogen.json",
			"/repo/game2.rogen.json",
		]);
	});

	it("should keep a config that is broken, since its source paths can't be told", async () => {
		await write("/repo/lobby.rogen.json", { routes: 3 });

		expect(await filesOf("/repo/src/game/Main.luau")).toEqual([
			"/repo/game.rogen.json",
			"/repo/lobby.rogen.json",
		]);
	});

	it("should put a target in the group of each config that covers it", async () => {
		const covered = (
			await service.selectCovering([
				onDisk("/repo/src/common/Util.luau"),
				onDisk("/repo/src/lobby/Main.luau"),
				onDisk("/repo/README.md"),
			])
		).unwrap();

		expect(
			covered.groups.map(({ selection, indexes }) => [
				selection.entries[0].file,
				indexes,
			])
		).toEqual([
			["/repo/game.rogen.json", [0]],
			["/repo/lobby.rogen.json", [0, 1]],
		]);
		expect(covered.uncovered).toEqual([2]);
	});
});
