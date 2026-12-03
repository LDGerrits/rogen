import path from "path";
import {
	useConfigFixture,
	errors,
	fs,
	selection,
	start,
	write,
} from "./config-fixture.js";

const ROUTES = { server: "ServerScriptService", "*": "ReplicatedStorage" };

const config = (
	name: string,
	rogen: Record<string, unknown>,
	more: Record<string, unknown> = {}
) => ({
	name,
	tree: { $className: "DataModel" },
	...more,
	routes: ROUTES,
	...rogen,
});

const codes = (index: number) => errors(index).map(({ code }) => code);

const onDisk = (file: string): string => path.resolve(file);

describe("configs of one folder", () => {
	useConfigFixture();

	it("should refuse a config copied and not edited, on both files", async () => {
		const game = config("Game", { sourcePaths: ["src/game"] });
		await write("/repo/game.rogen.json", game);
		await write("/repo/lobby.rogen.json", game);

		await start({ names: ["game", "lobby"] });

		expect(codes(0)).toEqual(["config.identicalConfig"]);
		expect(codes(1)).toEqual(["config.identicalConfig"]);
		expect(errors(1)[0].message).toContain("game.rogen.json");
		expect(errors(1)[0].message).toContain("lobby.rogen.json");
		expect(selection.requireValid().isErr()).toBe(true);
	});

	it("should report one error on each of several copies, not one per pair", async () => {
		const game = config("Game", { sourcePaths: ["src/game"] });
		for (const name of ["game", "lobby", "match"])
			await write(`/repo/${name}.rogen.json`, game);

		await start({ names: ["game", "lobby", "match"] });

		for (const index of [0, 1, 2])
			expect(codes(index)).toEqual(["config.identicalConfig"]);
	});

	it("should load a config whose folder can't be listed, with no sibling to clash with", async () => {
		await write(
			"/repo/game.rogen.json",
			config("Game", { sourcePaths: ["src/game"] })
		);
		fs.refuseListing("/repo", "EACCES");

		await start({ names: ["game.rogen.json"] });

		expect(selection.requireValid().isOk()).toBe(true);
	});

	it("should pass a copy with its sources changed and the name kept", async () => {
		await write(
			"/repo/game.rogen.json",
			config("Game", { sourcePaths: ["src/game"] })
		);
		await write(
			"/repo/lobby.rogen.json",
			config("Game", { sourcePaths: ["src/lobby"] })
		);

		await start({ names: ["game", "lobby"] });

		expect(selection.requireValid().isOk()).toBe(true);
	});

	it("should pass a copy with its sources and tree changed and the name kept", async () => {
		await write(
			"/repo/game.rogen.json",
			config(
				"Game",
				{ sourcePaths: ["src/common", "src/game"] },
				{
					tree: {
						$className: "DataModel",
						Place: { $path: "place/game" },
					},
				}
			)
		);
		await write(
			"/repo/lobby.rogen.json",
			config(
				"Game",
				{ sourcePaths: ["./src/common", "src/lobby"] },
				{
					tree: {
						$className: "DataModel",
						Place: { $path: "place/lobby" },
					},
				}
			)
		);

		await start({ names: ["game", "lobby"] });

		expect(selection.requireValid().isOk()).toBe(true);
	});

	it("should pass the dist, release and test outputs of one game", async () => {
		const tree = {
			$className: "DataModel",
			ReplicatedStorage: { DevPackages: { $path: "DevPackages" } },
		};
		await write(
			"/repo/default.rogen.json",
			config("Game", { sourcePaths: ["src", "dev"] }, { tree })
		);
		await write(
			"/repo/dist.rogen.json",
			config(
				"Game",
				{ sourcePaths: ["src", "dev"], compiledPath: "dist" },
				{ tree }
			)
		);
		await write(
			"/repo/release.rogen.json",
			config(
				"Game",
				{ sourcePaths: ["src"] },
				{ tree, globIgnorePaths: ["DevPackages/**"] }
			)
		);
		await write(
			"/repo/test.rogen.json",
			config(
				"Game",
				{ sourcePaths: ["src", "tests"] },
				{
					tree: {
						$className: "DataModel",
						ReplicatedStorage: {
							TestEZ: { $path: "Packages/TestEZ" },
						},
					},
				}
			)
		);

		await start({ names: ["default", "dist", "release", "test"] });

		expect(selection.entries.map((entry) => entry.status)).toEqual([
			"valid",
			"valid",
			"valid",
			"valid",
		]);
	});

	it("should pass two configs that read the same sources under other names", async () => {
		await write(
			"/repo/game.rogen.json",
			config("Game", { sourcePaths: ["src"] })
		);
		await write(
			"/repo/lobby.rogen.json",
			config("Lobby", { sourcePaths: ["src"] })
		);

		await start({ names: ["game", "lobby"] });

		expect(selection.requireValid().isOk()).toBe(true);
	});

	it("should leave a broken sibling to report itself", async () => {
		await write(
			"/repo/game.rogen.json",
			config("Game", { sourcePaths: ["src"] })
		);
		await write("/repo/lobby.rogen.json", "{ nope");

		await start({ names: ["game"] });

		expect(selection.entries[0].status).toBe("valid");
	});

	it("should not compare a Rojo project file", async () => {
		await write("/repo/game.project.json", {
			name: "Game",
			tree: { $className: "DataModel" },
		});
		await write("/repo/lobby.project.json", {
			name: "Game",
			tree: { $className: "DataModel" },
		});

		await start({ names: ["game.project.json", "lobby.project.json"] });

		expect(selection.requireValid().isOk()).toBe(true);
	});

	it("should clear the error when the copy is edited", async () => {
		const game = config("Game", { sourcePaths: ["src/game"] });
		await write("/repo/game.rogen.json", game);
		await write("/repo/lobby.rogen.json", game);
		await start({ names: ["lobby"] });
		await write(
			"/repo/lobby.rogen.json",
			config("Lobby", { sourcePaths: ["src/game"] })
		);

		const reload = await selection.reload([
			onDisk("/repo/lobby.rogen.json"),
		]);

		expect(reload.notices).toEqual([
			{ kind: "recovered", file: "/repo/lobby.rogen.json" },
		]);
	});
});
