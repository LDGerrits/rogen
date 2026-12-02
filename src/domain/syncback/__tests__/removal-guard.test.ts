import { err, ok } from "../../../base/result.js";
import { MemoryFileSystemService } from "../../../platform/file-system/memory-file-system-service.js";
import { abs, configOf } from "../../write/__tests__/fixtures.js";
import { MirrorPlan, Operation } from "../mirror-plan.js";
import { Copied, MirrorWorkspace } from "../mirror-workspace.js";
import { RemovalGuard } from "../removal-guard.js";

const bytes = (text: string) => new TextEncoder().encode(text);

const write = (file: string, text: string): Operation => ({
	kind: "write",
	file,
	instance: file,
	bytes: bytes(text),
});
const remove = (file: string, instance = file): Operation => ({
	kind: "remove",
	file,
	instance,
});
const prune = (file: string): Operation => ({
	kind: "prune",
	file,
	instance: file,
});

const SCRIPT = "-- a module\nreturn { name = 'Alpha' }\n";

describe("RemovalGuard", () => {
	let fs: MemoryFileSystemService;
	let place: Record<string, string>;
	let walkFails: boolean;
	let globbed: string[];

	const workspace = (): MirrorWorkspace =>
		({
			request: { project: configOf() },
			walk: async () =>
				walkFails
					? err(new Error("unreadable"))
					: ok(
							Object.keys(place).map((path) => ({
								path,
								folder: false,
							}))
						),
			read: async (at: string) => bytes(place[at]),
			isIgnored: (target: string) =>
				target.endsWith(".ignored") ||
				globbed.some((name) => target.endsWith(name)),
		}) as unknown as MirrorWorkspace;

	const kept = async (
		operations: Operation[],
		copied: string[] = [],
		listed: MirrorPlan["listed"] = []
	) =>
		new RemovalGuard(fs).keep(
			new MirrorPlan(
				configOf(),
				[],
				[],
				operations,
				new Map(),
				[],
				listed
			),
			workspace(),
			copied.map(
				(target) => ({ mirror: target.slice(1), target }) as Copied
			)
		);

	beforeEach(async () => {
		fs = new MemoryFileSystemService();
		place = {};
		walkFails = false;
		globbed = [];
		await fs.writeFile(abs("src/Pets/Alpha.luau"), SCRIPT);
	});

	it("should keep a removed file whose content is in the place and written nowhere", async () => {
		const file = abs("src/Pets/Alpha.luau");
		place["src/PetsX/Alpha.luau"] = SCRIPT;

		const plan = await kept([remove(file, "ReplicatedStorage/Pets/Alpha")]);

		expect(plan.operations).toEqual([]);
		expect(plan.unplaced).toEqual([
			{
				instance: "ReplicatedStorage/Pets/Alpha",
				reason: `syncback couldn't place it, so its old file ${file} was kept`,
			},
		]);
	});

	it("should name every file kept for an instance in one warning", async () => {
		const [first, second] = [
			abs("src/Pets/Alpha.luau"),
			abs("src/Pets/Beta.luau"),
		];
		await fs.writeFile(second, "-- beta\nreturn 2\n");
		place["src/PetsX/Alpha.luau"] = SCRIPT;
		place["src/PetsX/Beta.luau"] = "-- beta\nreturn 2\n";

		const plan = await kept([
			remove(first, "ReplicatedStorage/Pets"),
			remove(second, "ReplicatedStorage/Pets"),
		]);

		expect(plan.unplaced).toEqual([
			{
				instance: "ReplicatedStorage/Pets",
				reason: `syncback couldn't place it, so its old files ${first} and ${second} were kept`,
			},
		]);
	});

	it("should remove the file when the plan writes its content elsewhere", async () => {
		const file = abs("src/Pets/Alpha.luau");
		place["src/PetsX/Alpha.luau"] = SCRIPT;

		const plan = await kept([
			remove(file),
			write(abs("src/PetsX/Alpha.luau"), SCRIPT),
		]);

		expect(plan.operations.map(({ kind }) => kind)).toEqual([
			"remove",
			"write",
		]);
		expect(plan.unplaced).toEqual([]);
	});

	it("should compare content however the lines end", async () => {
		const file = abs("src/Pets/Alpha.luau");
		await fs.writeFile(file, SCRIPT.replace(/\n/g, "\r\n"));
		place["src/PetsX/Alpha.luau"] = SCRIPT;

		const plan = await kept([remove(file)]);

		expect(plan.operations).toEqual([]);
	});

	it("should remove the file of an instance the place no longer has", async () => {
		place["src/Other/Beta.luau"] = "-- unrelated\nreturn 7\n";

		const plan = await kept([remove(abs("src/Pets/Alpha.luau"))]);

		expect(plan.operations).toHaveLength(1);
		expect(plan.unplaced).toEqual([]);
	});

	it("should keep a file whose lines mostly remain in a file the plan doesn't write", async () => {
		await fs.writeFile(
			abs("src/Pets/Alpha.luau"),
			"-- the pets module\nlocal pets = {}\nreturn pets\n"
		);
		place["src/PetsX/Alpha.luau"] =
			"-- the pets module\nlocal pets = {}\nreturn pets\n-- edited\n";

		const plan = await kept([remove(abs("src/Pets/Alpha.luau"))]);

		expect(plan.operations).toEqual([]);
	});

	it("should remove a file that shares one line with an unwritten file", async () => {
		await fs.writeFile(
			abs("src/Pets/Alpha.luau"),
			"-- the pets module\nlocal pets = {}\nreturn pets\n"
		);
		place["src/Other/Beta.luau"] = "-- the pets module\nreturn 7\n";

		const plan = await kept([remove(abs("src/Pets/Alpha.luau"))]);

		expect(plan.operations).toHaveLength(1);
	});

	it("should remove a file when another with its content stays, for that one is what the place moved", async () => {
		const [gone, stays] = [
			abs("src/Pets/Alpha.luau"),
			abs("src/Pets/Copy.luau"),
		];
		await fs.writeFile(stays, SCRIPT);
		place["src/PetsX/Alpha.luau"] = SCRIPT;

		await fs.writeFile(abs("src/Pets/Other.luau"), "-- other\nreturn 5\n");

		const plan = await kept(
			[remove(gone)],
			[
				gone,
				stays,
				abs("src/Pets/Other.luau"),
				abs("src/Pets/Missing.luau"),
			]
		);

		expect(plan.operations).toHaveLength(1);
		expect(plan.unplaced).toEqual([]);
	});

	it("should keep a file when the other with its content is removed too", async () => {
		const [first, second] = [
			abs("src/Pets/Alpha.luau"),
			abs("src/Pets/Copy.luau"),
		];
		await fs.writeFile(second, SCRIPT);
		place["src/PetsX/Alpha.luau"] = SCRIPT;

		const plan = await kept(
			[remove(first), remove(second)],
			[first, second]
		);

		expect(plan.operations).toHaveLength(1);
		expect(plan.unplaced).toHaveLength(1);
	});

	it("should leave the files alone when the place can't be read", async () => {
		walkFails = true;

		const plan = await kept([remove(abs("src/Pets/Alpha.luau"))]);

		expect(plan.operations).toHaveLength(1);
	});

	it("should leave a plan without removals as it is", async () => {
		const operations = [write(abs("src/Pets/New.luau"), "new")];

		const plan = await kept(operations);

		expect(plan.operations).toBe(operations);
	});

	it("should remove files that are already gone, and files too large to compare", async () => {
		await fs.writeFile(abs("src/Pets/Big.luau"), "x".repeat((1 << 20) + 1));
		place["src/PetsX/Big.luau"] = "x".repeat((1 << 20) + 1);

		const plan = await kept([
			remove(abs("src/Pets/Gone.luau")),
			remove(abs("src/Pets/Big.luau")),
		]);

		expect(plan.operations).toHaveLength(2);
	});

	describe("a folder removed whole", () => {
		beforeEach(async () => {
			await fs.writeFile(abs("src/Pets/README.md"), "notes");
			await fs.writeFile(abs("src/Pets/icon.png"), "png");
			await fs.writeFile(abs("src/Pets/init.meta.json"), "{}");
			await fs.writeFile(abs("src/Pets/Deep/x.ignored"), "x");
		});

		it("should remove it with its README when the instance was deleted", async () => {
			const plan = await kept([remove(abs("src/Pets"))]);

			expect(plan.operations).toEqual([remove(abs("src/Pets"))]);
			expect(plan.leftBehind).toEqual([]);
		});

		it("should keep the files it doesn't own when the instance moved, and remove the rest", async () => {
			place["src/PetsX/Alpha.luau"] = SCRIPT;
			const folder = abs("src/Pets");

			const plan = await kept(
				[
					remove(folder, "Pets"),
					write(abs("src/PetsX/Alpha.luau"), SCRIPT),
				],
				[],
				[
					{ kind: "remove", file: folder },
					{ kind: "write", file: abs("src/PetsX/Alpha.luau") },
				]
			);

			expect(
				plan.operations
					.filter(({ kind }) => kind === "remove")
					.map(({ file }) => file)
					.sort()
			).toEqual([
				abs("src/Pets/Alpha.luau"),
				abs("src/Pets/init.meta.json"),
			]);
			expect(plan.leftBehind).toEqual([
				{ folder, files: ["README.md", "icon.png"] },
				{ folder: abs("src/Pets/Deep"), files: ["x.ignored"] },
			]);
			expect(plan.listed.map(({ file }) => file)).not.toContain(folder);
			expect(plan.listed.map(({ file }) => file)).toContain(
				abs("src/Pets/Alpha.luau")
			);
			expect(plan.unplaced).toEqual([]);
		});

		it("should keep a script a glob ignores in a folder whose instance moved", async () => {
			globbed = ["Types.luau"];
			await fs.writeFile(abs("src/Pets/Types.luau"), "return 1");
			place["src/PetsX/Alpha.luau"] = SCRIPT;

			const plan = await kept([
				remove(abs("src/Pets")),
				write(abs("src/PetsX/Alpha.luau"), SCRIPT),
			]);

			expect(plan.leftBehind).toContainEqual({
				folder: abs("src/Pets"),
				files: expect.arrayContaining(["Types.luau"]),
			});
		});

		it("should remove the files it doesn't own when the plan carries them", async () => {
			place["src/PetsX/Alpha.luau"] = SCRIPT;
			await fs.writeFile(abs("src/Pets/empty.md"), "");

			const plan = await kept([
				remove(abs("src/Pets")),
				write(abs("src/PetsX/Alpha.luau"), SCRIPT),
				write(abs("src/PetsX/README.md"), "notes"),
				write(abs("src/PetsX/icon.png"), "png"),
				write(abs("src/PetsX/x.ignored"), "x"),
				write(abs("src/PetsX/empty.md"), ""),
			]);

			expect(plan.operations).toContainEqual(remove(abs("src/Pets")));
			expect(plan.leftBehind).toEqual([]);
		});

		it("should keep a folder that holds a file it keeps, and drop its prune", async () => {
			place["src/PetsX/Alpha.luau"] = SCRIPT;

			const plan = await kept(
				[
					remove(abs("src/Pets/Alpha.luau")),
					prune(abs("src/Pets")),
					prune(abs("src/Other")),
				],
				[],
				[{ kind: "remove", file: abs("src/Other") }]
			);

			expect(plan.operations).toEqual([prune(abs("src/Other"))]);
		});
	});

	describe("a file it doesn't own", () => {
		beforeEach(async () => {
			await fs.writeFile(abs("src/Pets/README.md"), "notes");
		});

		it("should never be removed from a folder that stays", async () => {
			const file = abs("src/Pets/README.md");

			const plan = await kept([
				remove(file),
				remove(abs("src/Pets/Alpha.luau")),
			]);

			expect(plan.operations).toEqual([
				remove(abs("src/Pets/Alpha.luau")),
			]);
			expect(plan.leftBehind).toEqual([
				{ folder: abs("src/Pets"), files: ["README.md"] },
			]);
			expect(plan.unplaced).toEqual([]);
		});

		it("should be removed when a script it was, which a glob ignores and Rojo read", async () => {
			globbed = ["Types.luau"];
			await fs.writeFile(abs("src/Pets/Types.luau"), "return 1");

			const plan = await kept([remove(abs("src/Pets/Types.luau"))]);

			expect(plan.operations).toHaveLength(1);
		});

		it("should stay when the folder is pruned and its instance moved", async () => {
			place["src/PetsX/Alpha.luau"] = SCRIPT;

			const plan = await kept([
				remove(abs("src/Pets/README.md")),
				remove(abs("src/Pets/Alpha.luau")),
				prune(abs("src/Pets")),
			]);

			expect(plan.operations).toEqual([]);
			expect(plan.leftBehind).toEqual([
				{ folder: abs("src/Pets"), files: ["README.md"] },
			]);
		});

		it("should go with the folder that is pruned", async () => {
			const plan = await kept([
				remove(abs("src/Pets/README.md")),
				prune(abs("src/Pets")),
			]);

			expect(plan.operations).toHaveLength(2);
		});

		it("should go with the folder that is removed whole", async () => {
			const plan = await kept([
				remove(abs("src/Pets/README.md")),
				remove(abs("src/Pets")),
			]);

			expect(plan.operations).toHaveLength(2);
		});
	});
});
