import { jest } from "@jest/globals";
import { ok } from "../../../base/result.js";

jest.unstable_mockModule("../../../base/platform.js", () => ({
	isWindows: false,
	ignoresPathCase: true,
}));

const { MemoryFileSystemService } =
	await import("../../../platform/file-system/memory-file-system-service.js");
const { MockEnvironmentService } =
	await import("../../../platform/environment/__tests__/mock-environment-service.js");
const { MockProcessService } =
	await import("../../../platform/process/__tests__/mock-process-service.js");
const { MockLifecycleService } =
	await import("../../../platform/lifecycle/__tests__/mock-lifecycle-service.js");
const { abs, writeServiceOf, configOf, writeFiles } =
	await import("../../write/__tests__/fixtures.js");
const { MockConfigService, selectionOf } =
	await import("../../config/__tests__/mock-config-service.js");
const { syncbackServiceOf } = await import("./syncback-of.js");
const { ROUTES } = await import("./layout-fixtures.js");

describe("CoreSyncbackService where the file system ignores case", () => {
	it("should write a renamed file whose name only differs in case, though the old file answers for the new name", async () => {
		const fs = new MemoryFileSystemService();
		const oldFile = abs("src/Inventory/Bag@Server.luau");
		const newFile = abs("src/Inventory/bag@Server.luau");
		const mirror = (name: string) =>
			abs(".rogen-syncback/mirror/ServerScriptService/Inventory", name);
		await writeFiles(fs, "src/Inventory/Bag@Server.luau");
		const config = configOf({ routes: ROUTES });
		const selection = selectionOf(config);
		const listedAt = ".rogen-syncback/mirror/ServerScriptService/Inventory";
		let runs = 0;
		const rojo = {
			runOn: async () => {
				if (runs++ < 2) {
					await fs.delete(mirror("Bag.luau")).catch(() => undefined);
					return ok({
						project: config,
						messages: [
							`Writing ${listedAt}/bag.luau`,
							`Removing ${listedAt}/Bag.luau`,
						].map((text) => ({ severity: "unrecognised", text })),
					});
				}
				await fs.writeFile(mirror("bag.luau"), "return 2");
				return ok({
					project: config,
					messages: [
						{
							severity: "unrecognised",
							text: `Writing ${listedAt}/bag.luau`,
						},
					],
				});
			},
		};
		const exists = fs.exists.bind(fs);
		fs.exists = async (file) =>
			(await exists(file)) ||
			(file === newFile && (await exists(oldFile)));
		const service = syncbackServiceOf({
			configService: new MockConfigService([]),
			fileSystemService: fs,
			writeService: writeServiceOf(fs),
			rojoService: rojo as never,
			environmentService: new MockEnvironmentService("/repo"),
			processService: new MockProcessService(),
			lifecycleService: new MockLifecycleService(),
		});

		const { outcome } = await service.run(selection, {
			input: "game.rbxl",
			cwd: "/repo",
			mode: "apply",
		});

		expect(outcome).toMatchObject({
			kind: "written",
			plan: { unplaced: [] },
		});
		expect(runs).toBe(3);
		expect(await fs.readFile(newFile)).toBe("return 2");
	});

	it("should rename a feature folder whose name only differs in case, though the old folder answers for the new name", async () => {
		const fs = new MemoryFileSystemService();
		const newFile = abs("src/shop/ShopService@Server.luau");
		const listedAt = ".rogen-syncback/mirror/ServerScriptService";
		await writeFiles(fs, "src/Shop/ShopService@Server.luau");
		const config = configOf({ routes: ROUTES });
		const selection = selectionOf(config);
		const rojo = {
			runOn: async () => {
				await fs
					.delete(abs(listedAt, "Shop"), true)
					.catch(() => undefined);
				await fs.writeFile(
					abs(listedAt, "shop", "ShopService.luau"),
					"return 2"
				);
				return ok({
					project: config,
					messages: [
						`Writing ${listedAt}/shop/ShopService.luau`,
						`Writing ${listedAt}/shop`,
						`Removing ${listedAt}/Shop`,
					].map((text) => ({ severity: "unrecognised", text })),
				});
			},
		};
		const exists = fs.exists.bind(fs);
		fs.exists = async (file) =>
			(await exists(file)) ||
			(file === abs("src/shop") && (await exists(abs("src/Shop"))));
		const service = syncbackServiceOf({
			configService: new MockConfigService([]),
			fileSystemService: fs,
			writeService: writeServiceOf(fs),
			rojoService: rojo as never,
			environmentService: new MockEnvironmentService("/repo"),
			processService: new MockProcessService(),
			lifecycleService: new MockLifecycleService(),
		});
		const rename = jest.fn(fs.rename.bind(fs));
		fs.rename = async (from, to, overwrite) =>
			(await exists(from)) ? rename(from, to, overwrite) : undefined;

		const { outcome } = await service.run(selection, {
			input: "game.rbxl",
			cwd: "/repo",
			mode: "apply",
		});

		expect(outcome.kind).toBe("written");
		expect(rename).toHaveBeenCalledWith(
			abs("src/Shop"),
			abs("src/shop"),
			true
		);
		expect(await fs.readFile(newFile)).toBe("return 2");
	});
});
