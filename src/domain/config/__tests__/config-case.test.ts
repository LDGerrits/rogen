import path from "path";
import { jest } from "@jest/globals";

jest.unstable_mockModule("../../../base/platform.js", () => ({
	isWindows: false,
	ignoresPathCase: true,
}));

const { MockEnvironmentService } =
	await import("../../../platform/environment/__tests__/mock-environment-service.js");
const { CaseBlindFileSystem } = await import("./case-blind-file-system.js");
const { configServiceOf, discoveryOf } = await import("./config-of.js");

const game = JSON.stringify({
	name: "Lobby",
	sourcePaths: ["src"],
	routes: { "*": "ReplicatedStorage" },
	tree: { $className: "DataModel" },
});

describe("configs where the file system ignores case", () => {
	let fs: InstanceType<typeof CaseBlindFileSystem>;

	beforeEach(async () => {
		fs = new CaseBlindFileSystem();
		await fs.createDirectory("/repo");
	});

	it("should load a config named in another case as the file it is, not as a copy of itself", async () => {
		await fs.writeFile("/repo/lobby.rogen.json", game);
		const service = configServiceOf(
			fs,
			new MockEnvironmentService("/repo")
		);

		const selected = (await service.select(["LOBBY"])).unwrap();

		expect(selected.entries[0].status).toBe("valid");
	});

	it("should not adopt a project file that a differently spelled default config writes", async () => {
		await fs.writeFile("/repo/Default.rogen.json", game);
		await fs.writeFile("/repo/Default.project.json", "{}");
		const discovery = discoveryOf(fs, new MockEnvironmentService("/repo"));

		expect(await discovery.adoptable("/repo")).toBeUndefined();
	});

	it("should still adopt a project file beside configs that aren't a default", async () => {
		await fs.writeFile("/repo/lobby.rogen.json", game);
		await fs.writeFile("/repo/default.project.json", "{}");
		const discovery = discoveryOf(fs, new MockEnvironmentService("/repo"));

		expect(await discovery.adoptable("/repo")).toBe(
			path.join("/repo", "default.project.json")
		);
	});
});
