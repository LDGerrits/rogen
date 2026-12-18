import { jest } from "@jest/globals";
import path from "path";
import { errorDiagnostic } from "../../../platform/diagnostics/diagnostic.js";
import { DiagnosticsError } from "../../../platform/diagnostics/diagnostics-error.js";
import { ConfigDiscovery } from "../config-discovery.js";
import { MockEnvironmentService } from "../../../platform/environment/__tests__/mock-environment-service.js";
import { MemoryFileSystemService } from "../../../platform/file-system/memory-file-system-service.js";
import { ProjectError } from "../../../base/errors.js";
import { Result, ResultError } from "../../../base/result.js";
import { discoveryOf } from "./config-of.js";

function errorOf(result: Result<unknown, Error>): Error {
	return (result as ResultError<Error>).error;
}

describe("ConfigDiscovery", () => {
	let fs: MemoryFileSystemService;
	let discovery: ConfigDiscovery;
	const cwd = "/repo";

	const from = (directory: string) =>
		discoveryOf(fs, new MockEnvironmentService(directory));

	beforeEach(async () => {
		fs = new MemoryFileSystemService();
		await fs.createDirectory(cwd);
		discovery = from(cwd);
	});

	describe("with nothing named", () => {
		it("should resolve the default.rogen.json here", async () => {
			await fs.writeFile("/repo/default.rogen.json", "{}");

			const found = (await discovery.discover([])).unwrap();

			expect(found).toEqual({
				home: "/repo",
				files: ["/repo/default.rogen.json"],
				noneNamed: true,
				notes: [],
			});
		});

		it("should resolve a default.rogen.jsonc", async () => {
			await fs.writeFile("/repo/default.rogen.jsonc", "{}");

			expect((await discovery.discover([])).unwrap().files).toEqual([
				"/repo/default.rogen.jsonc",
			]);
		});

		it("should resolve the default and nothing else beside it", async () => {
			await fs.writeFile("/repo/default.rogen.json", "{}");
			await fs.writeFile("/repo/dist.rogen.json", "{}");
			await fs.writeFile("/repo/release.rogen.jsonc", "{}");

			expect((await discovery.discover([])).unwrap().files).toEqual([
				"/repo/default.rogen.json",
			]);
		});

		it("should prefer the default config to a plain default.project.json", async () => {
			await fs.writeFile("/repo/default.rogen.json", "{}");
			await fs.writeFile("/repo/default.project.json", "{}");

			expect((await discovery.discover([])).unwrap().files).toEqual([
				"/repo/default.rogen.json",
			]);
		});

		it("should fail, pointing at init, when there is none", async () => {
			const result = await discovery.discover([]);

			expect(errorOf(result).message).toEqual(
				"No default.rogen.json or default.project.json in this folder. Run 'rogen init' to create one."
			);
			expect(errorOf(result)).toBeInstanceOf(ProjectError);
		});

		it("should point at the project above instead of init when run in a folder inside it", async () => {
			await fs.writeFile("/repo/default.rogen.json", "{}");
			await fs.createDirectory("/repo/src/deep");

			const result = await from("/repo/src/deep").discover([]);

			expect(errorOf(result).message).toEqual(
				'No default.rogen.json or default.project.json in this folder. A project is in "../..". Run Rogen there, or name that folder.'
			);
		});

		it("should point at the places above instead of init when run in a folder inside them", async () => {
			await fs.writeFile("/repo/lobby.rogen.json", "{}");
			await fs.writeFile("/repo/match.rogen.json", "{}");
			await fs.createDirectory("/repo/src/match");

			const result = await from("/repo/src/match").discover([]);

			expect(errorOf(result).message).toEqual(
				'No default.rogen.json or default.project.json in this folder. The configs nearest above are in "../..": lobby.rogen.json, match.rogen.json. Run Rogen there, or name one.'
			);
		});

		it("should point at the places below instead of init when run above them", async () => {
			await fs.writeFile("/repo/places/lobby/default.rogen.json", "{}");
			await fs.writeFile("/repo/places/arena/default.rogen.json", "{}");
			await fs.writeFile("/repo/node_modules/x/default.rogen.json", "{}");

			const result = await discovery.discover([]);

			expect(errorOf(result).message).toEqual(
				'No default.rogen.json or default.project.json in this folder. Configs are in "places/arena", "places/lobby". Run Rogen there, or name one.'
			);
		});

		it("should name the configs of the working directory for a folder in it without one", async () => {
			await fs.writeFile("/repo/lobby.rogen.json", "{}");
			await fs.writeFile("/repo/match.rogen.json", "{}");
			await fs.createDirectory("/repo/src/lobby");

			const result = await discovery.discover(["src"]);

			expect(errorOf(result).message).toEqual(
				'No default.rogen.json or default.project.json in "src". The folder you are in holds lobby.rogen.json, match.rogen.json. Name one of them.'
			);
		});

		it("should pass over a folder below that can't be read", async () => {
			await fs.createDirectory("/repo/locked/inner");
			await fs.writeFile("/repo/places/lobby/default.rogen.json", "{}");
			const read = fs.readDirectory.bind(fs);
			jest.spyOn(fs, "readDirectory").mockImplementation((folder) =>
				folder === path.resolve("/repo/locked")
					? Promise.reject(new Error("EACCES"))
					: read(folder)
			);

			const result = await discovery.discover([]);

			expect(errorOf(result).message).toEqual(
				'No default.rogen.json or default.project.json in this folder. Configs are in "places/lobby". Run Rogen there, or name one.'
			);
		});

		it("should look in every folder below, but no more than 200 folders two levels down, for a config", async () => {
			for (let index = 0; index < 250; index++)
				await fs.createDirectory(
					`/repo/f${String(index).padStart(3, "0")}`
				);
			await fs.writeFile("/repo/f249/default.rogen.json", "{}");
			expect(errorOf(await discovery.discover([])).message).toContain(
				'Configs are in "f249"'
			);
			await fs.delete("/repo/f249/default.rogen.json");
			for (let index = 0; index < 201; index++)
				await fs.createDirectory(
					`/repo/f000/g${String(index).padStart(3, "0")}`
				);
			await fs.writeFile("/repo/f000/g200/default.rogen.json", "{}");

			const result = await discovery.discover([]);

			expect(errorOf(result).message).toEqual(
				"No default.rogen.json or default.project.json in this folder. Run 'rogen init' to create one."
			);
		});

		it("should give the command with a config's name when there is no default", async () => {
			await fs.writeFile("/repo/lobby.rogen.json", "{}");
			const named = discoveryOf(
				fs,
				Object.assign(new MockEnvironmentService(cwd), {
					invocation: ["build", "-o", "game.rbxl"],
				})
			);

			const result = await named.discover([]);

			expect(errorOf(result).message).toContain(
				"It holds lobby.rogen.json. Name it: 'rogen build lobby -o game.rbxl'."
			);
		});

		it("should say as in the command when several configs could be meant", async () => {
			await fs.writeFile("/repo/dist.rogen.json", "{}");
			await fs.writeFile("/repo/lobby.rogen.json", "{}");
			const named = discoveryOf(
				fs,
				Object.assign(new MockEnvironmentService(cwd), {
					invocation: ["serve"],
				})
			);

			const result = await named.discover([]);

			expect(errorOf(result).message).toContain(
				"Name one of them, as in 'rogen serve dist'."
			);
		});

		it("should name the other configs of the folder when there is no default", async () => {
			await fs.writeFile("/repo/dist.rogen.json", "{}");
			await fs.writeFile("/repo/release.rogen.jsonc", "{}");

			const result = await discovery.discover([]);

			expect(errorOf(result).message).toEqual(
				"No default.rogen.json or default.project.json in this folder. It holds dist.rogen.json, release.rogen.jsonc. Name one of them."
			);
		});

		it("should name the stale config a registered check finds", async () => {
			await fs.writeFile("/repo/.rogen.json", "{}");
			const checked = discoveryOf(
				fs,
				new MockEnvironmentService("/repo"),
				new Set([
					async (folder: string) => [
						errorDiagnostic(
							"stale",
							{ resource: path.join(folder, ".rogen.json") },
							"is old."
						),
					],
				])
			);

			const result = await checked.discover([]);

			const error = errorOf(result);
			expect(error).toBeInstanceOf(DiagnosticsError);
			expect((error as DiagnosticsError).diagnostics).toMatchObject([
				{ code: "stale", resource: path.join("/repo", ".rogen.json") },
			]);
		});

		it("should name the stale config before adopting a plain project", async () => {
			await fs.writeFile("/repo/.rogen.json", "{}");
			await fs.writeFile("/repo/default.project.json", "{}");
			const checked = discoveryOf(
				fs,
				new MockEnvironmentService("/repo"),
				new Set([
					async (folder: string) => [
						errorDiagnostic(
							"stale",
							{ resource: path.join(folder, ".rogen.json") },
							"is old."
						),
					],
				])
			);

			const result = await checked.discover([]);

			expect(errorOf(result)).toBeInstanceOf(DiagnosticsError);
		});

		it("should not search the folders above", async () => {
			await fs.writeFile("/repo/default.rogen.json", "{}");
			await fs.createDirectory("/repo/src/Inventory");

			const result = await from("/repo/src/Inventory").discover([]);

			expect(errorOf(result).message).toContain(
				"No default.rogen.json or default.project.json in this folder"
			);
		});

		it("should not search the folders above for a plain project either", async () => {
			await fs.writeFile("/repo/default.project.json", "{}");
			await fs.createDirectory("/repo/src");

			const result = await from("/repo/src").discover([]);

			expect(result.isErr()).toBe(true);
		});

		it("should adopt the Rojo project file here when no config is here", async () => {
			await fs.writeFile("/repo/default.project.json", "{}");

			const found = (await discovery.discover([])).unwrap();

			expect(found.files).toEqual(["/repo/default.project.json"]);
		});

		it("should adopt default.project.jsonc when nothing else is there", async () => {
			await fs.writeFile("/repo/default.project.jsonc", "{}");

			const found = (await discovery.discover([])).unwrap();

			expect(found.files).toEqual(["/repo/default.project.jsonc"]);
		});

		it("should not take a project file of another name for the default", async () => {
			await fs.writeFile("/repo/test.project.json", "{}");

			const result = await discovery.discover([]);

			expect(result.isErr()).toBe(true);
		});

		it("should ignore a directory named like a config", async () => {
			await fs.createDirectory("/repo/default.rogen.json");

			const result = await discovery.discover([]);

			expect(result.isErr()).toBe(true);
		});

		it("should fail when the working directory can't be read", async () => {
			const result = await from("/nowhere").discover([]);

			expect(errorOf(result).message).toContain(
				`Could not look for a config file in ${path.resolve("/nowhere")}`
			);
		});

		it("should fail when both extensions of the default are here", async () => {
			await fs.writeFile("/repo/default.rogen.json", "{}");
			await fs.writeFile("/repo/default.rogen.jsonc", "{}");

			const result = await discovery.discover([]);

			expect(errorOf(result)).toBeInstanceOf(DiagnosticsError);
			expect(errorOf(result).message).toEqual(
				"/repo/default.rogen.json - error: default.rogen.json and default.rogen.jsonc both write default.project.json. Keep one of them. (config.bothExtensions)"
			);
		});

		it("should not mind both extensions of a stem it is not asked for", async () => {
			await fs.writeFile("/repo/default.rogen.json", "{}");
			await fs.writeFile("/repo/dist.rogen.json", "{}");
			await fs.writeFile("/repo/dist.rogen.jsonc", "{}");

			expect((await discovery.discover([])).unwrap().files).toEqual([
				"/repo/default.rogen.json",
			]);
		});
	});

	describe("with a file named in the working directory", () => {
		beforeEach(async () => {
			await fs.writeFile("/repo/default.rogen.json", "{}");
			await fs.writeFile("/repo/dist.rogen.json", "{}");
		});

		it("should resolve a .rogen.json path to that file", async () => {
			const found = (
				await discovery.discover(["dist.rogen.json"])
			).unwrap();

			expect(found.files).toEqual(["/repo/dist.rogen.json"]);
		});

		it("should resolve a .rogen.jsonc file that is not the default", async () => {
			await fs.writeFile("/repo/release.rogen.jsonc", "{}");

			const found = (
				await discovery.discover(["release.rogen.jsonc"])
			).unwrap();

			expect(found.files).toEqual(["/repo/release.rogen.jsonc"]);
		});

		it("should resolve an X.project.json path to the X.rogen.json beside it", async () => {
			await fs.writeFile("/repo/dist.project.json", "{}");

			const found = (
				await discovery.discover(["dist.project.json"])
			).unwrap();

			expect(found.files).toEqual(["/repo/dist.rogen.json"]);
		});

		it("should resolve an X.project.json path that is not there to the X.rogen.json beside it", async () => {
			const found = (
				await discovery.discover(["dist.project.json"])
			).unwrap();

			expect(found.files).toEqual(["/repo/dist.rogen.json"]);
		});

		it("should resolve a bare name to its X.rogen.json", async () => {
			const found = (await discovery.discover(["dist"])).unwrap();

			expect(found.files).toEqual(["/repo/dist.rogen.json"]);
			expect(found.notes).toEqual([]);
		});

		it("should resolve a bare name to its X.rogen.jsonc", async () => {
			await fs.writeFile("/repo/release.rogen.jsonc", "{}");

			const found = (await discovery.discover(["release"])).unwrap();

			expect(found.files).toEqual(["/repo/release.rogen.jsonc"]);
		});

		it("should resolve a bare name to a plain X.project.json when no config has that name", async () => {
			await fs.writeFile("/repo/test.project.json", "{}");

			const found = (await discovery.discover(["test"])).unwrap();

			expect(found.files).toEqual(["/repo/test.project.json"]);
		});

		it("should prefer the config of a bare name to a plain project file", async () => {
			await fs.writeFile("/repo/dist.project.json", "{}");

			const found = (await discovery.discover(["dist"])).unwrap();

			expect(found.files).toEqual(["/repo/dist.rogen.json"]);
		});

		it("should resolve default to the default config", async () => {
			const found = (await discovery.discover(["default"])).unwrap();

			expect(found.files).toEqual(["/repo/default.rogen.json"]);
		});

		it("should take a plain X.project.json path beside a config of another name", async () => {
			await fs.writeFile("/repo/nested.project.json", "{}");

			const found = (
				await discovery.discover(["nested.project.json"])
			).unwrap();

			expect(found.files).toEqual(["/repo/nested.project.json"]);
		});

		it("should take a plain project file with comments that is named", async () => {
			await fs.writeFile("/repo/test.project.jsonc", "{}");

			const found = (
				await discovery.discover(["test.project.jsonc"])
			).unwrap();

			expect(found.files).toEqual(["/repo/test.project.jsonc"]);
		});

		it("should fail naming a project file that is not there and has no config", async () => {
			const result = await discovery.discover(["other.project.json"]);

			expect(errorOf(result).message).toContain(
				'"other.project.json" not found'
			);
		});

		it("should fail when both extensions of the stem named are here", async () => {
			await fs.writeFile("/repo/dist.rogen.jsonc", "{}");

			for (const ref of [
				"dist",
				"dist.rogen.json",
				"dist.project.json",
			]) {
				const result = await discovery.discover([ref]);

				expect(errorOf(result)).toBeInstanceOf(DiagnosticsError);
				expect(errorOf(result).message).toEqual(
					"/repo/dist.rogen.json - error: dist.rogen.json and dist.rogen.jsonc both write dist.project.json. Keep one of them. (config.bothExtensions)"
				);
			}
		});

		it("should say a folder wins over the file of the same name, and name the file", async () => {
			await fs.createDirectory("/repo/dist");
			await fs.writeFile("/repo/dist/default.rogen.json", "{}");

			const found = (await discovery.discover(["dist"])).unwrap();

			expect(found.files).toEqual(["/repo/dist/default.rogen.json"]);
			expect(found.notes).toEqual([
				'"dist" is a folder with a default config and also dist.rogen.json: using the folder. To use the file, name it: dist.rogen.json.',
			]);
		});

		it("should take the file of a bare name when the folder of that name holds no default", async () => {
			await fs.createDirectory("/repo/dist");

			const found = (await discovery.discover(["dist"])).unwrap();

			expect(found.files).toEqual(["/repo/dist.rogen.json"]);
			expect(found.notes).toEqual([]);
		});

		it("should say nothing of a folder that is not also a file", async () => {
			await fs.createDirectory("/repo/pkg");
			await fs.writeFile("/repo/pkg/default.rogen.json", "{}");

			const found = (await discovery.discover(["pkg"])).unwrap();

			expect(found.notes).toEqual([]);
		});

		it("should not let a path with a folder in it stand for a bare name", async () => {
			const result = await discovery.discover(["a/dist"]);

			expect(errorOf(result)).toBeInstanceOf(ProjectError);
		});
	});

	describe("with a folder holding other configs and no default", () => {
		it("should fail naming a folder with only an X.rogen.json", async () => {
			await fs.createDirectory("/repo/pkg");
			await fs.writeFile("/repo/pkg/dist.rogen.json", "{}");

			const result = await discovery.discover(["pkg"]);

			expect(errorOf(result).message).toEqual(
				'No default.rogen.json or default.project.json in "pkg". It holds dist.rogen.json. Name one of them.'
			);
		});
	});

	describe("with configs named", () => {
		beforeEach(async () => {
			await fs.createDirectory("/repo/places/lobby");
			await fs.writeFile("/repo/places/lobby/default.rogen.json", "{}");
		});

		it("should resolve a folder to its config", async () => {
			const found = (await discovery.discover(["places/lobby"])).unwrap();

			expect(found).toEqual({
				home: "/repo",
				files: ["/repo/places/lobby/default.rogen.json"],
				noneNamed: false,
				notes: [],
			});
		});

		it("should resolve an absolute folder", async () => {
			const found = (
				await discovery.discover(["/repo/places/lobby"])
			).unwrap();

			expect(found.files).toEqual([
				"/repo/places/lobby/default.rogen.json",
			]);
		});

		it("should resolve a default.project.json path to the config of its folder", async () => {
			const found = (
				await discovery.discover(["places/lobby/default.project.json"])
			).unwrap();

			expect(found.files).toEqual([
				"/repo/places/lobby/default.rogen.json",
			]);
		});

		it("should resolve a path to the config file itself", async () => {
			const found = (
				await discovery.discover(["places/lobby/default.rogen.json"])
			).unwrap();

			expect(found.files).toEqual([
				"/repo/places/lobby/default.rogen.json",
			]);
		});

		it("should resolve each in the order given", async () => {
			await fs.createDirectory("/repo/places/arena");
			await fs.writeFile("/repo/places/arena/default.rogen.json", "{}");

			const found = (
				await discovery.discover(["places/lobby", "places/arena"])
			).unwrap();

			expect(found.files).toEqual([
				"/repo/places/lobby/default.rogen.json",
				"/repo/places/arena/default.rogen.json",
			]);
		});

		it("should fail as a project error, pointing at init, for a folder with no config", async () => {
			await fs.createDirectory("/repo/places/arena");

			const result = await discovery.discover(["places/arena"]);

			expect(errorOf(result)).toBeInstanceOf(ProjectError);
			expect(errorOf(result).message).toEqual(
				`No default.rogen.json or default.project.json in "places/arena". Run 'rogen init' to create one.`
			);
		});

		it("should fail for a project file in a folder with no config", async () => {
			await fs.createDirectory("/repo/places/arena");

			const result = await discovery.discover([
				"places/arena/default.project.json",
			]);

			expect(errorOf(result)).toBeInstanceOf(ProjectError);
		});

		it("should fail as a project error naming a path that is not there", async () => {
			const result = await discovery.discover(["places/nowhere"]);

			expect(errorOf(result)).toBeInstanceOf(ProjectError);
			expect(errorOf(result).message).toEqual(
				`"places/nowhere" not found. Name a folder with a default.rogen.json, a name such as dist for dist.rogen.json, a .rogen.json file, or a *.project.json path.`
			);
		});

		it("should suggest the closest config name", async () => {
			await fs.writeFile("/repo/lobby.rogen.json", "{}");

			for (const ref of ["lobyy", "Lobby", "lobby.rogen"]) {
				const result = await discovery.discover([ref]);

				expect(errorOf(result).message).toEqual(
					`"${ref}" not found. Did you mean "lobby"? Name a folder with a default.rogen.json, a name such as lobby for lobby.rogen.json, a .rogen.json file, or a *.project.json path.`
				);
			}
		});

		it("should say a folder named twice was named twice", async () => {
			await fs.writeFile("/repo/default.rogen.json", "{}");

			const result = await discovery.discover([".", "."]);

			expect(errorOf(result).message).toContain(
				"was named more than once"
			);
		});

		describe("a bare name", () => {
			beforeEach(async () => {
				await fs.writeFile("/repo/default.rogen.json", "{}");
			});

			it("should be the folder when a folder with a default.rogen.json has that name", async () => {
				await fs.createDirectory("/repo/dist");
				await fs.writeFile("/repo/dist/default.rogen.json", "{}");

				const found = (await discovery.discover(["dist"])).unwrap();

				expect(found.files).toEqual(["/repo/dist/default.rogen.json"]);
			});

			it("should adopt a folder that holds only a default.project.json", async () => {
				await fs.createDirectory("/repo/dist");
				await fs.writeFile("/repo/dist/default.project.json", "{}");

				const found = (await discovery.discover(["dist"])).unwrap();

				expect(found.files).toEqual([
					"/repo/dist/default.project.json",
				]);
			});

			it("should fail as not found when no folder has that name", async () => {
				const result = await discovery.discover(["dist"]);

				expect(errorOf(result)).toBeInstanceOf(ProjectError);
				expect(errorOf(result).message).toContain("not found");
			});

			it("should not be taken for a project when it has a path in it", async () => {
				const result = await discovery.discover(["a/dist"]);

				expect(errorOf(result)).toBeInstanceOf(ProjectError);
			});
		});

		it("should fail for a file that is neither", async () => {
			await fs.writeFile("/repo/README.md", "");

			const result = await discovery.discover(["README.md"]);

			expect(errorOf(result)).toBeInstanceOf(ProjectError);
			expect(errorOf(result).message).toBe(
				`"README.md" is not a folder with a default.rogen.json, a .rogen.json file, nor a *.project.json path.`
			);
		});

		it("should say a config needs a name before .rogen.json when it is named as one", async () => {
			await fs.writeFile("/repo/.rogen.json", "{}");

			const error = errorOf(await discovery.discover([".rogen.json"]));

			expect(error).toBeInstanceOf(ProjectError);
			expect(error.message).toBe(
				`".rogen.json" has no name before .rogen.json, so it is no config. A config is named <name>.rogen.json, such as lobby.rogen.json.`
			);
		});

		it("should name the Rogen 1 config instead when .rogen.json is one", async () => {
			await fs.writeFile("/repo/.rogen.json", "{}");
			const checked = discoveryOf(
				fs,
				new MockEnvironmentService("/repo"),
				new Set([
					async (folder: string) => [
						errorDiagnostic(
							"legacy.config",
							{ resource: path.join(folder, ".rogen.json") },
							"is a Rogen 1 config."
						),
					],
				])
			);

			const error = errorOf(await checked.discover([".rogen.json"]));

			expect(error).toBeInstanceOf(DiagnosticsError);
			expect((error as DiagnosticsError).diagnostics).toMatchObject([
				{ code: "legacy.config" },
			]);
		});

		it("should fail when the same config is named twice", async () => {
			const result = await discovery.discover([
				"places/lobby",
				"places/lobby/default.rogen.json",
			]);

			expect(errorOf(result).message).toContain(
				"was named more than once"
			);
		});

		it("should take the working directory for home", async () => {
			await fs.writeFile("/repo/default.rogen.json", "{}");
			await fs.createDirectory("/repo/tools");

			const found = (
				await from("/repo/tools").discover(["../places/lobby"])
			).unwrap();

			expect(found.home).toEqual("/repo/tools");
			expect(found.files).toEqual([
				"/repo/places/lobby/default.rogen.json",
			]);
		});
	});
});

describe("ConfigDiscovery.coverOf", () => {
	let fs: MemoryFileSystemService;

	beforeEach(async () => {
		fs = new MemoryFileSystemService();
		await fs.createDirectory("/repo/places/lobby/src");
		await fs.createDirectory("/repo/places/arena/src");
		await fs.createDirectory("/repo/places/shared/src");
		await fs.writeFile("/repo/places/lobby/default.rogen.json", "{}");
		await fs.writeFile("/repo/places/lobby/dist.rogen.json", "{}");
		await fs.writeFile("/repo/places/arena/default.rogen.jsonc", "{}");
		await fs.writeFile("/repo/places/lobby/src/Foo.luau", "");
	});

	const cover = (target: string) =>
		discoveryOf(fs, new MockEnvironmentService("/repo")).coverOf(target);

	it("should take the default config of the nearest folder above a file", async () => {
		expect(await cover("/repo/places/lobby/src/Foo.luau")).toEqual({
			file: "/repo/places/lobby/default.rogen.json",
			whole: false,
		});
	});

	it("should take a default.rogen.jsonc as the default", async () => {
		expect(await cover("/repo/places/arena/src/Bar.luau")).toEqual({
			file: "/repo/places/arena/default.rogen.jsonc",
			whole: false,
		});
	});

	it("should cover a file that does not exist yet", async () => {
		expect(await cover("/repo/places/lobby/src/New/Baz.luau")).toEqual({
			file: "/repo/places/lobby/default.rogen.json",
			whole: false,
		});
	});

	it("should take the default config of a folder for the folder", async () => {
		expect(await cover("/repo/places/lobby")).toEqual({
			file: "/repo/places/lobby/default.rogen.json",
			whole: false,
		});
	});

	it("should answer a .rogen.json whole, whatever its name", async () => {
		expect(await cover("/repo/places/lobby/dist.rogen.json")).toEqual({
			file: "/repo/places/lobby/dist.rogen.json",
			whole: true,
		});
	});

	it("should cover nothing for a .rogen.json that is not there", async () => {
		expect(
			await cover("/repo/places/lobby/nope.rogen.json")
		).toBeUndefined();
	});

	it("should take the default config of the folder for a project file path", async () => {
		expect(await cover("/repo/places/lobby/dist.project.json")).toEqual({
			file: "/repo/places/lobby/default.rogen.json",
			whole: false,
		});
	});

	it("should fall back to a plain default.project.json", async () => {
		await fs.createDirectory("/repo/tools/src");
		await fs.writeFile("/repo/tools/default.project.json", "{}");

		expect(await cover("/repo/tools/src/Foo.luau")).toEqual({
			file: "/repo/tools/default.project.json",
			whole: false,
		});
	});

	it("should prefer a config to a plain project file in the same folder", async () => {
		await fs.writeFile("/repo/places/lobby/default.project.json", "{}");

		expect(await cover("/repo/places/lobby/src/Foo.luau")).toEqual({
			file: "/repo/places/lobby/default.rogen.json",
			whole: false,
		});
	});

	it("should cover nothing for shared code that no config lies above", async () => {
		expect(await cover("/repo/places/shared/src/Foo.luau")).toBeUndefined();
	});

	it("should go up past folders that hold no config", async () => {
		await fs.writeFile("/repo/default.rogen.json", "{}");

		expect(await cover("/repo/places/shared/src/Foo.luau")).toEqual({
			file: "/repo/default.rogen.json",
			whole: false,
		});
	});
});

describe("ConfigDiscovery.namedConfigsAbove", () => {
	let fs: MemoryFileSystemService;

	beforeEach(async () => {
		fs = new MemoryFileSystemService();
		await fs.createDirectory("/repo/src/game");
		await fs.createDirectory("/repo/tools");
		await fs.writeFile("/repo/game.rogen.json", "{}");
		await fs.writeFile("/repo/lobby.rogen.jsonc", "{}");
		await fs.writeFile("/repo/default.rogen.json", "{}");
		await fs.writeFile("/repo/src/game/extra.rogen.json", "{}");
		await fs.writeFile("/repo/tools/tool.rogen.json", "{}");
		await fs.writeFile("/repo/src/game/Main.luau", "");
	});

	const above = (target: string) =>
		discoveryOf(fs, new MockEnvironmentService("/repo")).namedConfigsAbove(
			target
		);

	it("should list the named configs of the folder and of each folder above, nearest first, and no default", async () => {
		expect(await above("/repo/src/game/Main.luau")).toEqual([
			"/repo/src/game/extra.rogen.json",
			"/repo/game.rogen.json",
			"/repo/lobby.rogen.jsonc",
		]);
	});

	it("should start at a folder itself", async () => {
		expect(await above("/repo/tools")).toEqual([
			"/repo/tools/tool.rogen.json",
			"/repo/game.rogen.json",
			"/repo/lobby.rogen.jsonc",
		]);
	});

	it("should list none when no folder above holds one", async () => {
		expect(await above("/elsewhere/A.luau")).toEqual([]);
	});
});

describe("ConfigDiscovery.fileNamedHere", () => {
	let fs: MemoryFileSystemService;

	beforeEach(async () => {
		fs = new MemoryFileSystemService();
		await fs.createDirectory("/repo/src");
	});

	const named = (ref: string) =>
		discoveryOf(fs, new MockEnvironmentService("/repo")).fileNamedHere(ref);

	it("should be the config of that name, else the project file", async () => {
		await fs.writeFile("/repo/game.rogen.json", "{}");
		await fs.writeFile("/repo/lobby.project.json", "{}");

		expect((await named("game")).unwrap()).toEqual("/repo/game.rogen.json");
		expect((await named("lobby")).unwrap()).toEqual(
			"/repo/lobby.project.json"
		);
	});

	it("should prefer the config over the project file of one name", async () => {
		await fs.writeFile("/repo/game.rogen.json", "{}");
		await fs.writeFile("/repo/game.project.json", "{}");

		expect((await named("game")).unwrap()).toEqual("/repo/game.rogen.json");
	});

	it("should be nothing for a name with no config or a path", async () => {
		await fs.writeFile("/repo/game.rogen.json", "{}");

		expect((await named("arena")).unwrap()).toBeUndefined();
		expect((await named("src/game")).unwrap()).toBeUndefined();
	});

	it("should fail when both extensions of one name are there", async () => {
		await fs.writeFile("/repo/game.rogen.json", "{}");
		await fs.writeFile("/repo/game.rogen.jsonc", "{}");

		expect(errorOf(await named("game"))).toBeInstanceOf(DiagnosticsError);
	});
});

describe("ConfigDiscovery.plainProjects", () => {
	let fs: MemoryFileSystemService;

	beforeEach(async () => {
		fs = new MemoryFileSystemService();
		await fs.createDirectory("/repo");
	});

	const plain = () =>
		discoveryOf(fs, new MockEnvironmentService("/repo")).plainProjects(
			"/repo"
		);

	it("should list the project files that no config of that name writes", async () => {
		await fs.writeFile("/repo/game.rogen.json", "{}");
		await fs.writeFile("/repo/game.project.json", "{}");
		await fs.writeFile("/repo/lobby.rogen.jsonc", "{}");
		await fs.writeFile("/repo/lobby.project.json", "{}");
		await fs.writeFile("/repo/legacy.project.json", "{}");
		await fs.writeFile("/repo/arena.project.jsonc", "{}");

		expect(await plain()).toEqual([
			"/repo/arena.project.jsonc",
			"/repo/legacy.project.json",
		]);
	});

	it("should not list the file syncback writes while it runs", async () => {
		await fs.writeFile("/repo/rogen-syncback.project.json", "{}");

		expect(await plain()).toEqual([]);
	});
});

describe("ConfigDiscovery.namesConfig", () => {
	let fs: MemoryFileSystemService;

	beforeEach(async () => {
		fs = new MemoryFileSystemService();
		await fs.createDirectory("/repo/tools");
	});

	it("should name a config for a folder that holds only a plain default.project.json", async () => {
		await fs.writeFile("/repo/tools/default.project.json", "{}");

		expect(
			await discoveryOf(
				fs,
				new MockEnvironmentService("/repo")
			).namesConfig("tools")
		).toBe(true);
	});
});

describe("ConfigDiscovery.plainProjects of a folder that can't be read", () => {
	it("should list none", async () => {
		const fs = new MemoryFileSystemService();

		expect(
			await discoveryOf(
				fs,
				new MockEnvironmentService("/repo")
			).plainProjects("/missing")
		).toEqual([]);
	});
});

describe("ConfigDiscovery.writersNestedIn", () => {
	let fs: MemoryFileSystemService;

	const project = (mounts: Record<string, string>) =>
		JSON.stringify({
			name: "game",
			tree: {
				$className: "DataModel",
				...Object.fromEntries(
					Object.entries(mounts).map(([key, $path]) => [
						key,
						{ $path },
					])
				),
			},
		});

	const writers = (file: string) =>
		discoveryOf(fs, new MockEnvironmentService("/repo")).writersNestedIn(
			file
		);

	beforeEach(async () => {
		fs = new MemoryFileSystemService();
		await fs.createDirectory("/repo");
	});

	it("should follow plain projects, visit each once, and skip mounts that write nothing", async () => {
		await fs.writeFile(
			"/repo/default.project.json",
			project({ A: "lib", B: "empty", C: "gone.project.json" })
		);
		await fs.createDirectory("/repo/empty");
		await fs.writeFile(
			"/repo/lib/default.project.json",
			project({ Back: "..", Inner: "inner" })
		);
		await fs.writeFile("/repo/lib/inner/default.rogen.json", "{}");

		expect(await writers("/repo/default.project.json")).toEqual([
			"/repo/lib/inner/default.rogen.json",
		]);
	});

	it("should find no writers in a project file that can't be read or parsed", async () => {
		await fs.writeFile("/repo/broken.project.json", "{");

		expect(await writers("/repo/missing.project.json")).toEqual([]);
		expect(await writers("/repo/broken.project.json")).toEqual([]);
	});
});

describe("ConfigDiscovery.coverOf a project file whose config is doubled", () => {
	it("should cover the project file itself", async () => {
		const fs = new MemoryFileSystemService();
		await fs.writeFile("/repo/game.project.json", "{}");
		await fs.writeFile("/repo/game.rogen.json", "{}");
		await fs.writeFile("/repo/game.rogen.jsonc", "{}");

		expect(
			await discoveryOf(fs, new MockEnvironmentService("/repo")).coverOf(
				"/repo/game.project.json"
			)
		).toEqual({ file: "/repo/game.project.json", whole: true });
	});
});

describe("ConfigDiscovery.configsAround", () => {
	const around = async (fs: MemoryFileSystemService, target: string) =>
		discoveryOf(fs, new MockEnvironmentService("/repo")).configsAround(
			target
		);

	it("should go up until a folder has configs two levels below it", async () => {
		const fs = new MemoryFileSystemService();
		await fs.createDirectory("/repo/places/shared/src");
		await fs.writeFile("/repo/places/lobby/default.rogen.json", "{}");
		await fs.writeFile("/repo/other/game/default.rogen.json", "{}");

		expect(await around(fs, "/repo/places/shared/src")).toEqual([
			"/repo/places/lobby/default.rogen.json",
		]);
	});

	it("should stop at the repository root and at a folder holding a config", async () => {
		const fs = new MemoryFileSystemService();
		await fs.createDirectory("/repo/a/b/c");
		await fs.writeFile("/elsewhere/x/default.rogen.json", "{}");
		await fs.createDirectory("/repo/.git");

		expect(await around(fs, "/repo/a/b/c")).toEqual([]);

		await fs.delete("/repo/.git", true);
		await fs.writeFile("/repo/a/default.rogen.json", "{}");

		expect(await around(fs, "/repo/a/b/c")).toEqual([]);
	});
});
