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
