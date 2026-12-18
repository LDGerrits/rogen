import { jest } from "@jest/globals";

jest.unstable_mockModule("../../../base/platform.js", () => ({
	isWindows: false,
	ignoresPathCase: true,
}));

const { MemoryFileSystemService } =
	await import("../../../platform/file-system/memory-file-system-service.js");
const { selectionOf } =
	await import("../../config/__tests__/mock-config-service.js");
const { abs, configOf, writeServiceOf } =
	await import("../../write/__tests__/fixtures.js");
const { MirrorPlan } = await import("../mirror-plan.js");
const { LinkedFolders } = await import("../linked-folders.js");
const { PlanWriter } = await import("../plan-writer.js");

describe("PlanWriter where the file system ignores case", () => {
	const old = abs("src/Inventory/Bag@Server.luau");
	const fresh = abs("src/Inventory/bag@Server.luau");

	const writeRename = (fs: InstanceType<typeof MemoryFileSystemService>) => {
		const config = configOf();
		return new PlanWriter(fs, writeServiceOf(fs)).write(
			{
				selection: selectionOf(config),
				project: config,
				input: "game.rbxl",
				cwd: "/repo",
			},
			new MirrorPlan(
				config,
				[],
				[],
				[
					{
						kind: "write",
						file: fresh,
						instance: "Bag",
						bytes: new TextEncoder().encode("return 2"),
					},
					{ kind: "remove", file: old, instance: "Bag" },
				],
				new Map(),
				[],
				[]
			),
			{
				trash: abs(".rogen-syncback/removed"),
				signal: new AbortController().signal,
				keepTrash: () => undefined,
			}
		);
	};

	it("should give a renamed file the name that only differs in case, then write it", async () => {
		const fs = new MemoryFileSystemService();
		await fs.writeFile(old, "return 1");

		await writeRename(fs);

		expect(await fs.exists(old)).toBe(false);
		expect(await fs.readFile(fresh)).toBe("return 2");
	});

	it("should give a renamed file its old name back when its new content can't be written", async () => {
		const fs = new MemoryFileSystemService();
		await fs.writeFile(old, "return 1");
		fs.writeFileBytes = async () => {
			throw new Error("disk full");
		};

		const result = await writeRename(fs);

		expect(await fs.readFile(old)).toBe("return 1");
		expect(result.isErr() && result.error.message).toBe(
			`Syncback could not change ${abs("src/Inventory/bag@Server.luau")}: disk full. Nothing was changed. Close whatever holds it, or fix its permissions, then run syncback again.`
		);
	});

	it("should say so when a renamed file can't get its old name back", async () => {
		const fs = new MemoryFileSystemService();
		await fs.writeFile(old, "return 1");
		const renamed = fs.rename.bind(fs);
		fs.rename = async (from, to, overwrite) => {
			if (from === fresh) throw new Error("locked");
			return renamed(from, to, overwrite);
		};
		fs.writeFileBytes = async () => {
			throw new Error("disk full");
		};

		const result = await writeRename(fs);

		expect(result.isErr() && result.error.message).toBe(
			`Syncback stopped (${abs("src/Inventory/bag@Server.luau")}: disk full) and could not undo all of it, so the source tree is not as it was: ${abs("src/Inventory/bag@Server.luau")} could not be renamed back to ${abs("src/Inventory/Bag@Server.luau")}. Put these right by hand, then run syncback again.`
		);
	});

	describe("renaming a folder by letter case alone", () => {
		const oldFolder = abs("src/Shop");
		const rename = (
			fs: InstanceType<typeof MemoryFileSystemService>,
			below: string[] = [],
			...pruned: string[]
		) => {
			const config = configOf();
			return new PlanWriter(fs, writeServiceOf(fs)).write(
				{
					selection: selectionOf(config),
					project: config,
					input: "game.rbxl",
					cwd: "/repo",
				},
				new MirrorPlan(
					config,
					[],
					[],
					[
						{
							kind: "write",
							file: abs("src/shop", ...below, "A.luau"),
							instance: "A",
							bytes: new TextEncoder().encode("new"),
						},
						...(pruned.length > 0 ? pruned : [oldFolder]).map(
							(file) => ({
								kind: "prune" as const,
								file,
								instance: "Shop",
							})
						),
					],
					new Map(),
					[],
					[]
				),
				{
					trash: abs(".rogen-syncback/removed"),
					signal: new AbortController().signal,
					keepTrash: () => undefined,
				}
			);
		};

		it("should give the folder its new spelling before it writes into it", async () => {
			const fs = new MemoryFileSystemService();
			await fs.createDirectory(abs("src/Shop/Empty"));

			(await rename(fs)).unwrap();

			expect(await fs.readFile(abs("src/shop/A.luau"))).toBe("new");
		});

		it("should fail and put the tree back when the file system refuses the rename", async () => {
			const fs = new MemoryFileSystemService();
			await fs.writeFile(abs("src/Shop/Keep.luau"), "old");
			const renamed = fs.rename.bind(fs);
			fs.rename = async (from, to, overwrite) => {
				if (from === oldFolder) throw new Error("busy");
				return renamed(from, to, overwrite);
			};

			const result = await rename(fs);

			expect(result.isErr() && result.error.message).toBe(
				`Syncback could not change ${abs("src/Shop")}: busy. Nothing was changed. Close whatever holds it, or fix its permissions, then run syncback again.`
			);
			expect(await fs.exists(abs("src/shop/A.luau"))).toBe(false);
			expect(await fs.readFile(abs("src/Shop/Keep.luau"))).toBe("old");
		});

		it("should leave a folder alone whose name is the same and only its parent was respelt", async () => {
			const fs = new MemoryFileSystemService();
			await fs.createDirectory(abs("src/Shop/shop"));
			const renamed = fs.rename.bind(fs);
			fs.rename = async (from, to, overwrite) => {
				if (from === abs("src/Shop/shop"))
					throw new Error("illegal operation on a directory");
				return renamed(from, to, overwrite);
			};

			const result = await rename(
				fs,
				["shop"],
				oldFolder,
				abs("src/Shop/shop")
			);

			expect(result.isOk()).toBe(true);
		});

		it("should leave a link renamed by letter case alone to be respelt", async () => {
			const fs = new MemoryFileSystemService();
			await fs.writeFile(abs("elsewhere/lib/A.luau"), "old");
			await fs.createSymbolicLink(abs("elsewhere/lib"), oldFolder);
			const operations = [
				{
					kind: "write" as const,
					file: abs("src/shop/A.luau"),
					instance: "A",
					bytes: new TextEncoder().encode("new"),
				},
				{
					kind: "remove" as const,
					file: abs("src/Shop/A.luau"),
					instance: "A",
				},
				{
					kind: "prune" as const,
					file: oldFolder,
					instance: "Shop",
				},
			];

			const plan = await new LinkedFolders(fs).through(
				new MirrorPlan(
					configOf(),
					[],
					[],
					operations,
					new Map(),
					[],
					[],
					[],
					[oldFolder]
				)
			);

			expect(plan.operations).toEqual(operations);
			expect(plan.renames).toEqual([]);
		});

		it("should go on when the folder is already gone", async () => {
			const fs = new MemoryFileSystemService();

			const result = await rename(fs);

			expect(result.isOk()).toBe(true);
		});
	});
});
