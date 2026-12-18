import { HereFolder } from "../here-folder.js";
import { MockEnvironmentService } from "../../../platform/environment/__tests__/mock-environment-service.js";
import { MemoryFileSystemService } from "../../../platform/file-system/memory-file-system-service.js";
import { discoveryOf } from "./config-of.js";

describe("HereFolder", () => {
	let fs: MemoryFileSystemService;
	let folder: HereFolder;

	beforeEach(async () => {
		fs = new MemoryFileSystemService();
		await fs.createDirectory("/repo");
		folder = new HereFolder(
			"/repo",
			discoveryOf(fs, new MockEnvironmentService("/repo"))
		);
	});

	it("should list every config of a different name", async () => {
		await fs.writeFile("/repo/default.rogen.json", "{}");
		await fs.writeFile("/repo/lobby.rogen.jsonc", "{}");

		expect(await folder.list()).toEqual([
			"/repo/default.rogen.json",
			"/repo/lobby.rogen.jsonc",
		]);
	});

	it("should list one file of a config that exists with both extensions", async () => {
		await fs.writeFile("/repo/default.rogen.json", "{}");
		await fs.writeFile("/repo/default.rogen.jsonc", "{}");

		expect(await folder.list()).toHaveLength(1);
	});

	it("should keep the config it listed when a copy with the other extension appears", async () => {
		await fs.writeFile("/repo/default.rogen.jsonc", "{}");
		expect(await folder.list()).toEqual(["/repo/default.rogen.jsonc"]);

		await fs.writeFile("/repo/default.rogen.json", "{}");

		expect(await folder.list()).toEqual(["/repo/default.rogen.jsonc"]);
	});

	it("should list the copy once the config it had is gone", async () => {
		await fs.writeFile("/repo/default.rogen.jsonc", "{}");
		await fs.writeFile("/repo/default.rogen.json", "{}");
		await folder.list();
		await fs.delete("/repo/default.rogen.jsonc");

		expect(await folder.list()).toEqual(["/repo/default.rogen.json"]);
	});

	it("should hold a config of any name and nothing else", () => {
		expect(folder.holds("lobby.rogen.json")).toBe(true);
		expect(folder.holds("lobby.project.json")).toBe(false);
	});
});
