import { jest } from "@jest/globals";
import { MemoryFileSystemService } from "../../../../platform/file-system/memory-file-system-service.js";
import { instantiationOf } from "../../../../platform/instantiation/__tests__/instantiation-of.js";
import { FileSystemService } from "../../../../platform/file-system/file-system-service.js";
import { ResolvedConfigSpec } from "../../../config/__tests__/mock-config-service.js";
import { abs, configOf } from "../../__tests__/fixtures.js";
import { OtherProjectMounts } from "../other-project-mounts.js";

describe("OtherProjectMounts", () => {
	let fs: MemoryFileSystemService;

	const mountedBy = (overrides: ResolvedConfigSpec = {}) =>
		instantiationOf([FileSystemService, fs])
			.createInstance(OtherProjectMounts)
			.of(configOf({ routes: {}, sourcePaths: [], ...overrides }));

	const project = (mounts: Record<string, string>) =>
		JSON.stringify({
			name: "Other",
			tree: {
				$className: "DataModel",
				ReplicatedStorage: Object.fromEntries(
					Object.entries(mounts).map(([name, target]) => [
						name,
						{ $path: target },
					])
				),
			},
		});

	beforeEach(() => {
		fs = new MemoryFileSystemService();
	});

	it("should name what the other project files beside the config mount", async () => {
		await fs.writeFile(
			abs("demo.project.json"),
			project({ Hud: "src/client" })
		);

		expect(await mountedBy()).toEqual([abs("src/client")]);
	});

	it("should leave out the project file the config writes, and files that aren't projects", async () => {
		await fs.writeFile(
			abs("default.project.json"),
			project({ Own: "src/own" })
		);
		await fs.writeFile(abs("broken.project.json"), "{");
		await fs.writeFile(abs("notes.json"), project({ A: "src/a" }));
		await fs.writeFile(
			abs("rogen-syncback.project.json"),
			project({ A: "src/a" })
		);

		expect(await mountedBy()).toEqual([]);
	});

	it("should name the source paths of a routed config beside it, whose project file isn't written yet", async () => {
		await fs.writeFile(
			abs("lib.rogen.json"),
			JSON.stringify({
				routes: { "*": "ReplicatedStorage" },
				sourcePaths: ["src", "more", 3],
			})
		);

		expect(await mountedBy({ file: abs("app.rogen.json") })).toEqual([
			abs("src"),
			abs("more"),
		]);
	});

	it("should take src for a routed config that names no source paths, and read a commented config", async () => {
		await fs.writeFile(
			abs("lib.rogen.jsonc"),
			'{ /* routed */ "routes": { "*": "Workspace" } }'
		);

		expect(await mountedBy({ file: abs("app.rogen.json") })).toEqual([
			abs("src"),
		]);
	});

	it("should name what the tree of a config beside it mounts, but no source path when it has no routes", async () => {
		await fs.writeFile(
			abs("lib.rogen.json"),
			JSON.stringify({
				sourcePaths: ["src"],
				routes: {},
				tree: { $className: "DataModel", Lib: { $path: "libsrc" } },
			})
		);

		expect(await mountedBy({ file: abs("app.rogen.json") })).toEqual([
			abs("libsrc"),
		]);
	});

	it("should leave out the config itself, a config that doesn't parse, and one that isn't an object", async () => {
		await fs.writeFile(
			abs("default.rogen.json"),
			JSON.stringify({ routes: { "*": "Workspace" } })
		);
		await fs.writeFile(abs("a.rogen.json"), "{");
		await fs.writeFile(abs("b.rogen.json"), "[]");

		expect(await mountedBy()).toEqual([]);
	});

	it("should skip a project file it can't read", async () => {
		await fs.writeFile(abs("demo.project.json"), project({ A: "src/a" }));
		jest.spyOn(fs, "readFile").mockRejectedValue(new Error("busy"));

		expect(await mountedBy()).toEqual([]);
	});

	it("should name nothing for a config with routes, which isn't asked", async () => {
		await fs.writeFile(abs("demo.project.json"), project({ A: "src/a" }));

		expect(
			await mountedBy({ routes: { "*": "ReplicatedStorage" } })
		).toEqual([]);
	});

	it("should name nothing when the folder can't be read", async () => {
		expect(
			await mountedBy({ file: abs("gone/default.rogen.json") })
		).toEqual([]);
	});
});
