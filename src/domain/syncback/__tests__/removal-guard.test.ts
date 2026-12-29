import { Result, err, ok } from "../../../base/result.js";
import { MemoryFileSystemService } from "../../../platform/file-system/memory-file-system-service.js";
import { abs, configOf } from "../../write/__tests__/fixtures.js";
import { MirrorPlan, Operation } from "../mirror-plan.js";
import { Copied, MirrorWorkspace, PlaceLayout } from "../mirror-workspace.js";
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
	let layout: PlaceLayout | undefined;
	let unlisted: Error | undefined;
	let routed: Record<string, string>;

	const workspace = (): MirrorWorkspace =>
		({
			request: { project: configOf() },
			layout: {
				placed: Object.entries(routed).map(([source, instance]) => ({
					source: abs(source),
					instancePath: instance.split("/"),
				})),
			},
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
			placeLayout: async (
				_signal: AbortSignal,
				isWanted: Parameters<MirrorWorkspace["placeLayout"]>[1]
			): Promise<Result<PlaceLayout | undefined, Error>> => {
				if (unlisted) return err(unlisted);
				if (!layout) return ok(undefined);
				const { instances, others, scripts, outside } = layout;
				const isRead =
					outside.length > 0 ||
					[...instances, ...others].some(({ names }) =>
						isWanted(names, scripts)
					);
				return ok(
					isRead
						? layout
						: {
								...layout,
								instances: [],
								others: others.map(({ names }) => ({ names })),
							}
				);
			},
			instanceAt: (at: string) =>
				at
					.replace(/^src\//, "ReplicatedStorage/")
					.replace(/\.[^/]*$/, ""),
			isForeign: MirrorWorkspace.prototype.isForeign,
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
			),
			new AbortController().signal
		);

	beforeEach(async () => {
		fs = new MemoryFileSystemService();
		place = {};
		walkFails = false;
		globbed = [];
		layout = undefined;
		unlisted = undefined;
		routed = {};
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

	it("should remove a file whose lines are in an unwritten file of another name", async () => {
		await fs.writeFile(
			abs("src/Pets/Alpha.luau"),
			"-- the pets module\nlocal pets = {}\nreturn pets\n"
		);
		place["src/PetsX/Beta.luau"] =
			"-- the pets module\nlocal pets = {}\nreturn pets\n-- edited\n";

		const plan = await kept([remove(abs("src/Pets/Alpha.luau"))]);

		expect(plan.operations).toHaveLength(1);
		expect(plan.unplaced).toEqual([]);
	});

	it("should keep a file when an unwritten file of its name shares only boilerplate lines", async () => {
		await fs.writeFile(
			abs("src/Pets/Alpha.luau"),
			"local M = {}\nlocal pets = {}\nreturn M\n"
		);
		place["src/PetsX/Alpha.luau"] =
			"local M = {}\nlocal other = 1\nreturn M\nreturn M\n";

		const plan = await kept([remove(abs("src/Pets/Alpha.luau"))]);

		expect(plan.operations).toEqual([]);
	});

	it("should keep a data module whose module the plan doesn't write", async () => {
		await fs.writeFile(abs("src/Pets/Data.json"), '{"price":5}');
		place["src/PetsX/Data.luau"] = "return {\n\tprice = 5,\n}";

		const plan = await kept([remove(abs("src/Pets/Data.json"))]);

		expect(plan.operations).toEqual([]);
	});

	it("should keep a data module when the unwritten module of its name holds other data", async () => {
		await fs.writeFile(abs("src/Pets/Data.json"), '{"price":5}');
		place["src/PetsX/Data.luau"] = "return {\n\tprice = 6,\n}";

		const plan = await kept([remove(abs("src/Pets/Data.json"))]);

		expect(plan.operations).toEqual([]);
	});

	it("should remove a data module whose module the plan writes", async () => {
		await fs.writeFile(abs("src/Pets/Data.json"), '{"price":5}');
		place["src/PetsX/Data.luau"] = "return {\n\tprice = 5,\n}";

		const plan = await kept([
			remove(abs("src/Pets/Data.json")),
			write(abs("src/PetsX/Data.luau"), "return {\n\tprice = 5,\n}"),
		]);

		expect(plan.operations).toHaveLength(2);
	});

	it("should name an init file by its folder", async () => {
		await fs.writeFile(
			abs("src/Pets/Alpha/init.luau"),
			"-- the pets module\nlocal pets = {}\nreturn pets\n"
		);
		place["src/PetsX/Alpha/init.luau"] =
			"-- the pets module\nlocal pets = {}\nreturn pets\n-- edited\n";

		const plan = await kept([remove(abs("src/Pets/Alpha/init.luau"))]);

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

	describe("an instance other than a script, below a module stored as a file", () => {
		const below = (className: string | undefined, ...names: string[]) => ({
			names: ["ReplicatedStorage", "Holder", ...names],
			className,
		});
		const reason = (file: string) =>
			`its new parent ReplicatedStorage/Holder is a module stored as a file, which Rojo can't give children, so its old file ${file} was kept. Make ReplicatedStorage/Holder a folder module (a folder holding init.luau) in the source, then run syncback again`;
		const unsureReason = (file: string) =>
			`it may be the instance of ${file}, moved: its parent ReplicatedStorage/Holder is a module stored as a file, which Rojo can't give children, so the file was kept. If it moved, make ReplicatedStorage/Holder a folder module (a folder holding init.luau) in the source, then run syncback again. If you deleted it in Studio, delete the file too`;

		beforeEach(async () => {
			place["src/Holder.luau"] = "return {}\n";
			layout = {
				instances: [],
				others: [
					below("StringValue", "Note"),
					below(undefined, "Data", "Part"),
					below("Sound", "Buy"),
					below("Sound", "Click"),
					below("LocalizationTable", "Words"),
				],
				outside: [],
				scripts: new Set(["ReplicatedStorage/Holder"]),
			};
			await fs.writeFile(abs("src/Pets/Note.txt"), "hello");
			await fs.writeFile(abs("src/Pets/Part.rbxm"), "part");
			await fs.writeFile(abs("src/Pets/Buy/init.meta.json"), "{}");
			await fs.writeFile(
				abs("src/Pets/Click.model.json"),
				'{"className":"Sound"}'
			);
			await fs.writeFile(abs("src/Pets/Words.csv"), "Key,Source");
		});

		it.each([
			["src/Pets/Note.txt", "Note"],
			["src/Pets/Click.model.json", "Click"],
			["src/Pets/Words.csv", "Words"],
		])("should keep the old file %s", async (source, name) => {
			const plan = await kept([remove(abs(source))]);

			expect(plan.operations).toEqual([]);
			expect(plan.unplaced).toEqual([
				{
					instance: `ReplicatedStorage/Holder/${name}`,
					reason: reason(abs(source)),
				},
			]);
		});

		it.each([
			["src/Pets/Part.rbxm", "Data/Part"],
			["src/Pets/Buy/init.meta.json", "Buy"],
			["src/Pets/Part.model.json", "Data/Part"],
		])(
			"should keep %s too, and say that it may have moved, when a file doesn't tell the class",
			async (source, name) => {
				await fs.writeFile(
					abs("src/Pets/Part.model.json"),
					'{"ClassName":"Part"}'
				);

				const plan = await kept([remove(abs(source))]);

				expect(plan.operations).toEqual([]);
				expect(plan.unplaced).toEqual([
					{
						instance: `ReplicatedStorage/Holder/${name}`,
						reason: unsureReason(abs(source)),
					},
				]);
			}
		);

		it.each([
			["src/Pets/Words.csv", "StringValue"],
			["src/Pets/Words.csv", undefined],
			["src/Pets/Words.txt", "LocalizationTable"],
			["src/Pets/Words.txt", undefined],
			["src/Pets/Words.model.json", "Sound"],
			["src/Pets/Words/init.meta.json", "Sound"],
		])(
			"should remove %s when the instance of its name is another, with the class %s",
			async (source, className) => {
				await fs.writeFile(abs(source), '{"className":"Part"}');
				layout = { ...layout!, others: [below(className, "Words")] };

				const plan = await kept([remove(abs(source))]);

				expect(plan.operations).toHaveLength(1);
				expect(plan.unplaced).toEqual([]);
			}
		);

		it("should keep a model too large to compare", async () => {
			await fs.writeFile(
				abs("src/Pets/Part.rbxm"),
				"x".repeat((1 << 20) + 1)
			);

			const plan = await kept([remove(abs("src/Pets/Part.rbxm"))]);

			expect(plan.operations).toEqual([]);
		});

		it("should keep every file it could be, each named for an instance of its own", async () => {
			layout = {
				instances: [],
				others: [
					below("StringValue", "Note"),
					below("StringValue", "Data", "Note"),
				],
				outside: [],
				scripts: new Set(["ReplicatedStorage/Holder"]),
			};
			const files = ["A", "B", "C"].map((name) =>
				abs(`src/${name}/Note.txt`)
			);
			for (const file of files) await fs.writeFile(file, file);

			const plan = await kept(files.map((file) => remove(file)));

			expect(plan.operations).toEqual([]);
			expect(plan.unplaced.map(({ instance }) => instance)).toEqual([
				"ReplicatedStorage/Holder/Note",
				"ReplicatedStorage/Holder/Data/Note",
				"ReplicatedStorage/Holder/Note",
			]);
		});

		it("should remove a file the plan writes elsewhere", async () => {
			const plan = await kept([
				remove(abs("src/Pets/Note.txt")),
				write(abs("src/Other/Note.txt"), "hello"),
			]);

			expect(plan.operations).toHaveLength(2);
		});

		it.each([
			["src/Pets/Alpha.luau", ["ReplicatedStorage", "Holder", "Alpha"]],
			["src/Pets/Note.txt", ["ReplicatedStorage", "Pets", "Note"]],
			["src/Pets/Note.txt", ["ReplicatedStorage", "Holder", "Memo"]],
		])(
			"should remove %s when the place holds only %j",
			async (source, names) => {
				layout = {
					instances: [],
					others: [{ names, className: "StringValue" }],
					outside: [],
					scripts: new Set(["ReplicatedStorage/Holder"]),
				};

				const plan = await kept([remove(abs(source))]);

				expect(plan.operations).toHaveLength(1);
				expect(plan.unplaced).toEqual([]);
			}
		);

		it("should leave the meta file of a module out, for its source names it", async () => {
			layout = {
				...layout!,
				outside: [],
				scripts: new Set([
					"ReplicatedStorage/Holder",
					"ReplicatedStorage/Holder/Buy",
				]),
			};

			const plan = await kept([
				remove(abs("src/Pets/Buy/init.meta.json")),
			]);

			expect(plan.operations).toHaveLength(1);
		});
	});

	describe("a script the place holds that Rojo wrote nothing for", () => {
		const held = (
			text: string,
			...names: string[]
		): NonNullable<PlaceLayout["instances"][number]> => ({
			names,
			bytes: bytes(text),
		});

		beforeEach(() => {
			place["src/Holder.luau"] = "return {}\n";
			layout = {
				instances: [
					held(SCRIPT, "ReplicatedStorage", "Holder", "Alpha"),
				],
				others: [],
				outside: [],
				scripts: new Set(["ReplicatedStorage/Holder"]),
			};
		});

		it("should keep its old file and say what to do when its parent is a module stored as a file", async () => {
			const file = abs("src/Pets/Alpha.luau");

			const plan = await kept([
				remove(file, "ReplicatedStorage/Pets/Alpha"),
			]);

			expect(plan.operations).toEqual([]);
			expect(plan.unplaced).toEqual([
				{
					instance: "ReplicatedStorage/Holder/Alpha",
					reason: `its new parent ReplicatedStorage/Holder is a module stored as a file, which Rojo can't give children, so its old file ${file} was kept. Make ReplicatedStorage/Holder a folder module (a folder holding init.luau) in the source, then run syncback again`,
				},
			]);
		});

		it("should say the same of a parent that is a data module", async () => {
			delete place["src/Holder.luau"];
			place["src/Holder.json"] = "{}";

			const plan = await kept([remove(abs("src/Pets/Alpha.luau"))]);

			expect(plan.unplaced).toEqual([
				expect.objectContaining({
					instance: "ReplicatedStorage/Holder/Alpha",
				}),
			]);
		});

		it.each(["src/Holder.txt", "src/Holder.csv"])(
			"should keep the file of an edited script below %s, and not speak of a module",
			async (parent) => {
				const file = abs("src/Pets/Alpha.luau");
				delete place["src/Holder.luau"];
				place[parent] = "Key,en\n";
				layout = {
					instances: [
						held(
							"edited\n",
							"ReplicatedStorage",
							"Holder",
							"Alpha"
						),
					],
					others: [],
					outside: [],
					scripts: new Set(),
				};

				const plan = await kept([remove(file)]);

				expect(plan.operations).toEqual([]);
				expect(plan.unplaced).toEqual([
					{
						instance: "ReplicatedStorage/Holder/Alpha",
						reason: `its new parent ReplicatedStorage/Holder is a value or table stored as a file, which Rojo can't give children, so its old file ${file} was kept. Move it somewhere else in Studio, then run syncback again`,
					},
				]);
			}
		);

		it("should keep the file of a folder module by its folder", async () => {
			const file = abs("src/Pets/Alpha/init.luau");
			await fs.writeFile(file, "return 1\n");
			layout = {
				instances: [held("return 1\n", "ReplicatedStorage", "Alpha")],
				others: [],
				outside: [],
				scripts: new Set(),
			};

			const plan = await kept([remove(file)]);

			expect(plan.operations).toEqual([]);
		});

		it("should keep no .gitkeep in the folder of a kept file", async () => {
			const plan = await kept([
				remove(abs("src/Pets/Alpha.luau")),
				write(abs("src/Pets/.gitkeep"), ""),
				write(abs("src/Other/.gitkeep"), ""),
			]);

			expect(plan.operations.map(({ file }) => file)).toEqual([
				abs("src/Other/.gitkeep"),
			]);
		});

		it.each([
			[
				"is a folder module",
				() => {
					delete place["src/Holder.luau"];
					place["src/Holder/init.luau"] = "return {}\n";
				},
			],
			[
				"is no script of the place",
				() => {
					layout = {
						instances: layout!.instances,
						others: [],
						outside: [],
						scripts: new Set(),
					};
				},
			],
			[
				"can't be listed",
				() => {
					walkFails = true;
				},
			],
		])(
			"should keep its old file without naming a parent when it %s",
			async (_, set) => {
				(set as () => void)();

				const plan = await kept([
					remove(
						abs("src/Pets/Alpha.luau"),
						"ReplicatedStorage/Pets"
					),
				]);

				expect(plan.operations).toEqual([]);
				expect(plan.unplaced).toEqual([
					{
						instance: "ReplicatedStorage/Holder/Alpha",
						reason: `syncback couldn't place it, so its old file ${abs("src/Pets/Alpha.luau")} was kept`,
					},
				]);
			}
		);

		it("should remove a file that isn't a script when only its name is the same", async () => {
			const file = abs("src/Pets/Alpha.model.json");
			await fs.writeFile(file, '{"className":"Part"}');

			const plan = await kept([remove(file)]);

			expect(plan.operations).toHaveLength(1);
			expect(plan.unplaced).toEqual([]);
		});

		it("should remove the file of another name", async () => {
			const plan = await kept([remove(abs("src/Pets/Beta.luau"))]);

			expect(plan.operations).toHaveLength(1);
		});

		it("should keep the file of the same name and other content, which Studio edited below the module", async () => {
			await fs.writeFile(
				abs("src/Pets/Alpha.luau"),
				"-- other\nreturn 5\n"
			);

			const plan = await kept([remove(abs("src/Pets/Alpha.luau"))]);

			expect(plan.operations).toEqual([]);
			expect(plan.unplaced).toEqual([
				expect.objectContaining({
					instance: "ReplicatedStorage/Holder/Alpha",
				}),
			]);
		});

		it("should keep the file of the same content and another name, which Studio renamed below the module", async () => {
			await fs.writeFile(abs("src/Pets/Beta.luau"), SCRIPT);

			const plan = await kept([remove(abs("src/Pets/Beta.luau"))]);

			expect(plan.operations).toEqual([]);
		});

		it("should remove the file of another name and other content", async () => {
			await fs.writeFile(
				abs("src/Pets/Beta.luau"),
				"-- other\nreturn 5\n"
			);

			const plan = await kept([remove(abs("src/Pets/Beta.luau"))]);

			expect(plan.operations).toHaveLength(1);
		});

		it("should remove the file when a file that stays holds that script", async () => {
			await fs.writeFile(abs("src/Other/Alpha.luau"), SCRIPT);
			layout = {
				instances: [
					held(SCRIPT, "ReplicatedStorage", "Other", "Alpha"),
				],
				others: [],
				outside: [],
				scripts: new Set(),
			};

			const plan = await kept(
				[remove(abs("src/Pets/Alpha.luau"))],
				[abs("src/Other/Alpha.luau"), abs("src/Other/Missing.luau")]
			);

			expect(plan.operations).toHaveLength(1);
		});

		it("should give the script of its source to the file of that source, not to a changed file of its name", async () => {
			await fs.writeFile(
				abs("src/Gone/Alpha.luau"),
				"-- deleted\nreturn 0\n"
			);

			const plan = await kept([
				remove(abs("src/Gone/Alpha.luau")),
				remove(abs("src/Pets/Alpha.luau")),
			]);

			expect(plan.operations).toEqual([
				remove(abs("src/Gone/Alpha.luau")),
			]);
		});

		it("should keep one file for each script the place holds", async () => {
			await fs.writeFile(abs("src/Pets/Copy/Alpha.luau"), SCRIPT);

			const plan = await kept([
				remove(abs("src/Pets/Alpha.luau")),
				remove(abs("src/Pets/Copy/Alpha.luau")),
			]);

			expect(plan.operations).toHaveLength(1);
		});

		it("should remove the file when the plan writes the script", async () => {
			const plan = await kept([
				remove(abs("src/Pets/Alpha.luau")),
				write(abs("src/Moved/Alpha.luau"), SCRIPT),
			]);

			expect(plan.operations).toHaveLength(2);
		});

		it.each([
			["a route in its name", "src/Pets/Alpha@server.luau"],
			["a folder script's name", "src/Alpha/init@server.luau"],
			["a routing folder's name", "src/Alpha/server/init.luau"],
		])(
			"should keep a script Studio edited below the module whose file has %s",
			async (_, file) => {
				routed = { [file]: "ServerScriptService/Pets/Alpha" };
				await fs.writeFile(abs(file), "-- other\nreturn 5\n");

				const plan = await kept([remove(abs(file))]);

				expect(plan.operations).toEqual([]);
				expect(plan.unplaced).toEqual([
					expect.objectContaining({
						instance: "ReplicatedStorage/Holder/Alpha",
					}),
				]);
			}
		);

		it("should give the script to the file with its source, not to a deleted one of its name", async () => {
			const moved = "src/Hud/Alpha@server.luau";
			routed = { [moved]: "ServerScriptService/Hud/Alpha" };
			await fs.writeFile(abs(moved), SCRIPT);
			await fs.writeFile(
				abs("src/Gone/Alpha.luau"),
				"-- deleted\nreturn 0\n"
			);

			const plan = await kept([
				remove(abs("src/Gone/Alpha.luau")),
				remove(abs(moved)),
			]);

			expect(plan.operations).toEqual([
				remove(abs("src/Gone/Alpha.luau")),
			]);
		});

		it("should remove a copy whose twin stays under a name that has a route", async () => {
			const stays = "src/Hud/Alpha@server.luau";
			const gone = "src/Pets/Alpha@server.luau";
			routed = {
				[stays]: "ServerScriptService/Hud/Alpha",
				[gone]: "ServerScriptService/Pets/Alpha",
			};
			await fs.writeFile(abs(stays), SCRIPT);
			await fs.writeFile(abs(gone), SCRIPT);
			layout = {
				instances: [
					held(SCRIPT, "ServerScriptService", "Hud", "Alpha"),
				],
				others: [],
				outside: [],
				scripts: new Set(),
			};

			const plan = await kept([remove(abs(gone))], [abs(stays)]);

			expect(plan.operations).toHaveLength(1);
		});

		it("should keep a copy whose twin the plan writes over", async () => {
			const twin = "src/Hud/Alpha@server.luau";
			const moved = "src/Pets/Alpha.luau";
			routed = { [twin]: "ServerScriptService/Hud/Alpha" };
			await fs.writeFile(abs(twin), SCRIPT);
			await fs.writeFile(abs(moved), SCRIPT);

			const plan = await kept(
				[remove(abs(moved)), write(abs(twin), "return 22\n")],
				[abs(twin)]
			);

			expect(plan.operations.map(({ kind }) => kind)).toEqual(["write"]);
			expect(plan.unplaced).toHaveLength(1);
		});

		it("should keep every file an edited script may have been, when they share its name", async () => {
			for (const folder of ["Pets", "Gone"])
				await fs.writeFile(
					abs(`src/${folder}/Alpha.luau`),
					`-- ${folder}\nreturn 5\n`
				);

			const plan = await kept([
				remove(abs("src/Gone/Alpha.luau")),
				remove(abs("src/Pets/Alpha.luau")),
			]);

			expect(plan.operations).toEqual([]);
			expect(plan.unplaced).toHaveLength(2);
		});

		it("should remove the file when the layout is unknown", async () => {
			layout = undefined;

			const plan = await kept([remove(abs("src/Pets/Alpha.luau"))]);

			expect(plan.operations).toHaveLength(1);
		});

		it("should keep the code it can't account for when Rojo can't list the place, and say why", async () => {
			unlisted = new Error("no");
			const file = abs("src/Pets/Alpha.luau");
			await fs.writeFile(abs("src/Pets/Data.json"), "[1]");
			await fs.writeFile(abs("src/Pets/Note.txt"), "a note");
			await fs.writeFile(abs("src/Pets/Moved.luau"), "return 3\n");
			await fs.writeFile(abs("src/Pets/Same.txt"), "the same");

			const plan = await kept([
				remove(file, "ReplicatedStorage/Pets/Alpha"),
				remove(abs("src/Pets/Data.json")),
				remove(abs("src/Pets/Note.txt")),
				remove(abs("src/Pets/Moved.luau")),
				remove(abs("src/Pets/Same.txt")),
				write(abs("src/Other/Moved.luau"), "return 3\n"),
				write(abs("src/Other/Same.txt"), "the same"),
			]);

			expect(
				plan.operations
					.filter(({ kind }) => kind === "remove")
					.map(({ file: gone }) => gone)
			).toEqual([abs("src/Pets/Moved.luau"), abs("src/Pets/Same.txt")]);
			expect(plan.unplaced).toHaveLength(3);
			expect(plan.unplaced[0]).toEqual({
				instance: "ReplicatedStorage/Pets/Alpha",
				reason: `Rojo couldn't list the place, so syncback can't tell whether it was deleted or moved to where Rojo can't write it, and its file ${file} was kept. If you deleted it in Studio, delete the file too`,
			});
		});
	});

	describe("a script moved to a service outside the project", () => {
		const file = abs("src/Pets/Alpha.luau");
		const EDITED = "-- a module\nreturn { name = 'Beta' }\n";
		const holding = (
			...scripts: readonly (readonly [string, string])[]
		) => {
			layout = {
				instances: [],
				others: [],
				outside: scripts.map(([at, text]) => ({
					names: at.split("/"),
					bytes: bytes(text),
				})),
				scripts: new Set(),
			};
		};
		const moved = (old: string, service: string) =>
			`the project has nothing there, so ${old} is removed and the code is only in the place. To keep it, move it back or give ${service} a route, then run syncback again`;
		const alike = (old: string, service: string) =>
			`it looks like ${old}, which is removed, and the project has nothing there. If it is that script, move it back or give ${service} a route to keep it, then run syncback again`;

		it.each([
			["ServerStorage/Old/Alpha", "ServerStorage"],
			["ServerStorage/Renamed", "ServerStorage"],
			[
				"StarterPlayer/StarterCharacterScripts/Alpha",
				"StarterPlayer/StarterCharacterScripts",
			],
		])(
			"should say that its code is only at %s, and remove its file",
			async (instance, service) => {
				holding([instance, SCRIPT]);

				const plan = await kept([remove(file)]);

				expect(plan.operations).toEqual([remove(file)]);
				expect(plan.unplaced).toEqual([
					{ instance, reason: moved(file, service) },
				]);
			}
		);

		it("should say which script there looks like it, when that has other code", async () => {
			holding(["ServerStorage/Alpha", EDITED]);

			expect((await kept([remove(file)])).unplaced).toEqual([
				{
					instance: "ServerStorage/Alpha",
					reason: alike(file, "ServerStorage"),
				},
			]);
		});

		it("should not say that the code is only there when a file that stays has it", async () => {
			const twin = abs("src/Zoo/Alpha.luau");
			await fs.writeFile(twin, SCRIPT);
			holding(["ServerStorage/Alpha", SCRIPT]);

			const plan = await kept([remove(file)], [file, twin]);

			expect(plan.unplaced).toEqual([
				{
					instance: "ServerStorage/Alpha",
					reason: alike(file, "ServerStorage"),
				},
			]);
		});

		it("should find the place of each of several scripts with one name", async () => {
			const other = abs("src/Zoo/Alpha.luau");
			const edited = abs("src/Bank/Alpha.luau");
			await fs.writeFile(other, "-- zoo\nreturn 1\n");
			await fs.writeFile(edited, "-- bank\nlocal a = 1\nreturn a\n");
			holding(
				["ServerStorage/A/Alpha", "-- bank\nlocal a = 2\nreturn b\n"],
				["ServerStorage/B/Alpha", "-- bank\nlocal a = 2\nreturn a\n"],
				["ServerStorage/C/Alpha", "-- zoo\nreturn 1\n"],
				["ServerStorage/D/Alpha", SCRIPT]
			);

			const plan = await kept(
				[file, other, edited].map((at) => remove(at))
			);

			expect(plan.unplaced).toEqual([
				{
					instance: "ServerStorage/D/Alpha",
					reason: moved(file, "ServerStorage"),
				},
				{
					instance: "ServerStorage/C/Alpha",
					reason: moved(other, "ServerStorage"),
				},
				{
					instance: "ServerStorage/B/Alpha",
					reason: alike(edited, "ServerStorage"),
				},
			]);
		});

		it("should name a script there for one removed file only", async () => {
			const deleted = abs("src/Zoo/Alpha.luau");
			await fs.writeFile(deleted, EDITED);
			holding(["ServerStorage/Alpha", SCRIPT]);

			const plan = await kept([remove(deleted), remove(file)]);

			expect(plan.unplaced).toEqual([
				{
					instance: "ServerStorage/Alpha",
					reason: moved(file, "ServerStorage"),
				},
			]);
		});

		it("should say so beside an unrelated new script of its name", async () => {
			holding(["ServerStorage/Alpha", EDITED]);
			const writes = [write(abs("src/Zoo/Alpha.luau"), "-- new\n")];

			const plan = await kept([remove(file), ...writes]);

			expect(plan.unplaced).toHaveLength(1);
		});

		it("should say so beside a file it keeps", async () => {
			holding(["ServerStorage/Alpha", SCRIPT]);
			const beta = abs("src/Pets/Beta.luau");
			await fs.writeFile(beta, "-- beta\nreturn 2\n");
			place["src/PetsX/Beta.luau"] = "-- beta\nreturn 2\n";

			const plan = await kept([remove(file), remove(beta)]);

			expect(plan.operations).toEqual([remove(file)]);
			expect(plan.unplaced).toHaveLength(2);
		});

		it.each([
			["has another name and other code", "Beta", EDITED, []],
			["only shares the name", "Alpha", "return 1\n", []],
			["is too large to compare", "Alpha", "x".repeat(1 << 21), []],
			[
				"is less like it than one the project now has",
				"Alpha",
				EDITED,
				[
					{
						...write(
							abs("src/Zoo/Alpha@server.luau"),
							`${SCRIPT}-- edited\n`
						),
						from: "ServerScriptService/Zoo/Alpha.luau",
					},
				],
			],
		])(
			"should say nothing when the script there %s",
			async (_, name, text, writes) => {
				holding([`ServerStorage/${name}`, text]);

				const plan = await kept([remove(file), ...writes]);

				expect(plan.operations).toEqual([remove(file), ...writes]);
				expect(plan.unplaced).toEqual([]);
			}
		);

		it("should say nothing of a file that isn't a script", async () => {
			const note = abs("src/Pets/Note.txt");
			await fs.writeFile(note, "note\n");
			holding(["ServerStorage/Note", "note\n"]);

			expect((await kept([remove(note)])).unplaced).toEqual([]);
		});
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

		it("should keep the files it doesn't own when an instance of the folder moved and changed", async () => {
			const folder = abs("src/Pets");

			const plan = await kept([
				remove(folder),
				write(abs("src/PetsX/Alpha.luau"), "-- edited\nreturn 9\n"),
			]);

			expect(plan.leftBehind).toEqual([
				{ folder, files: ["README.md", "icon.png"] },
				{ folder: abs("src/Pets/Deep"), files: ["x.ignored"] },
			]);
		});

		it("should keep the files it doesn't own when a data module of the folder moved as a module", async () => {
			await fs.writeFile(abs("src/Pets/Data.json"), '{"price":5}');
			await fs.delete(abs("src/Pets/Alpha.luau"));

			const plan = await kept([
				remove(abs("src/Pets")),
				write(abs("src/PetsX/Data.luau"), "return {}"),
			]);

			expect(plan.leftBehind).toContainEqual({
				folder: abs("src/Pets"),
				files: ["README.md", "icon.png"],
			});
		});

		it("should remove them with the folder when the new file of that name is another form", async () => {
			const plan = await kept([
				remove(abs("src/Pets")),
				write(abs("src/PetsX/Alpha.server.luau"), "-- other\n"),
			]);

			expect(plan.leftBehind).toEqual([]);
		});

		it("should remove them with the folder when only an edited file is written", async () => {
			await fs.writeFile(abs("src/PetsX/Alpha.luau"), SCRIPT);

			const plan = await kept([
				remove(abs("src/Pets")),
				write(abs("src/PetsX/Alpha.luau"), "-- edited\nreturn 9\n"),
			]);

			expect(plan.leftBehind).toEqual([]);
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

		it("should not list the removal of a folder that holds a file it keeps", async () => {
			place["src/PetsX/Alpha.luau"] = SCRIPT;
			await fs.writeFile(
				abs("src/Pets/Beta.luau"),
				"-- beta\nreturn 2\n"
			);

			const plan = await kept(
				[
					remove(abs("src/Pets/Alpha.luau")),
					remove(abs("src/Pets/Beta.luau")),
				],
				[],
				[{ kind: "remove", file: abs("src/Pets") }]
			);

			expect(plan.listed).toEqual([
				{ kind: "remove", file: abs("src/Pets/Beta.luau") },
			]);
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
