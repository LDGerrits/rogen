import path from "path";
import { err } from "../../../base/result.js";
import { DiagnosticsError } from "../../../platform/diagnostics/diagnostics-error.js";
import { MemoryFileSystemService } from "../../../platform/file-system/memory-file-system-service.js";
import { selectionOf } from "../../config/__tests__/mock-config-service.js";
import { ResolvedConfig } from "../../config/resolved-config.js";
import {
	abs,
	configOf,
	writeServiceOf,
} from "../../write/__tests__/fixtures.js";
import { ROUTES } from "./layout-fixtures.js";
import { WriteService } from "../../write/write-service.js";
import { Expected, MirrorPlan, Operation } from "../mirror-plan.js";
import { LinkedFolders } from "../linked-folders.js";
import { PlanWriter } from "../plan-writer.js";
import { SyncbackRequest } from "../syncback.js";

const TRASH = abs(".rogen-syncback/removed");

const bytes = (text: string) => new TextEncoder().encode(text);
const write = (file: string, text = "new"): Operation => ({
	kind: "write",
	file,
	instance: file,
	bytes: bytes(text),
});
const remove = (file: string): Operation => ({
	kind: "remove",
	file,
	instance: file,
});
const prune = (file: string): Operation => ({
	kind: "prune",
	file,
	instance: file,
});

describe("PlanWriter", () => {
	let fs: MemoryFileSystemService;
	let config: ResolvedConfig;
	let request: SyncbackRequest;

	const settled = (gone: string[], ...operations: Operation[]) =>
		new LinkedFolders(fs).through(
			new MirrorPlan(
				config,
				[],
				[],
				operations,
				new Map(),
				[],
				operations.map(({ kind, file }) => ({
					kind: kind === "write" ? "write" : "remove",
					file,
				})),
				[],
				gone
			)
		);

	let aborting: AbortController;
	let trashKept: number;

	const writtenPlan = (plan: MirrorPlan) =>
		new PlanWriter(fs, writeServiceOf(fs)).write(request, plan, {
			trash: TRASH,
			signal: aborting.signal,
			keepTrash: () => trashKept++,
		});

	const written = async (...operations: Operation[]) =>
		writtenPlan(await settled([], ...operations));

	const writtenGone = async (gone: string[], ...operations: Operation[]) =>
		writtenPlan(await settled(gone, ...operations));

	const refuseWritesTo = (refused: string) => {
		const writeBytes = fs.writeFileBytes.bind(fs);
		fs.writeFileBytes = async (file, content) => {
			if (file === refused) throw new Error("denied");
			return writeBytes(file, content);
		};
	};

	beforeEach(() => {
		aborting = new AbortController();
		trashKept = 0;
		fs = new MemoryFileSystemService();
		config = configOf();
		request = {
			selection: selectionOf(config),
			project: config,
			input: "game.rbxl",
			cwd: "/repo",
		};
	});

	it("should remove a file before it makes a folder at its path", async () => {
		const at = abs("src/Thing");
		await fs.writeFile(at, "");

		await written({ kind: "folder", file: at, instance: at }, remove(at));

		expect(await fs.isDirectory(at)).toBe(true);
	});

	it("should remove a file before it writes into a folder of its name, and put it back when that fails", async () => {
		const marker = abs("src/Hud/@Server");
		const inside = abs("src/Hud/@Server/.gitkeep");
		await fs.writeFile(marker, "");
		refuseWritesTo(inside);

		await written(write(inside, ""), remove(marker));

		expect(await fs.isFile(marker)).toBe(true);

		fs = new MemoryFileSystemService();
		await fs.writeFile(marker, "");

		await written(write(inside, ""), remove(marker));

		expect(await fs.isFile(inside)).toBe(true);
	});

	it("should write new files before it removes old ones", async () => {
		const old = abs("src/Old.luau");
		await fs.writeFile(old, "");
		const calls: string[] = [];
		const writeBytes = fs.writeFileBytes.bind(fs);
		fs.writeFileBytes = async (file, content) => {
			calls.push(`write ${file}`);
			return writeBytes(file, content);
		};
		const renamed = fs.rename.bind(fs);
		fs.rename = async (from, to, overwrite) => {
			calls.push(`remove ${from}`);
			return renamed(from, to, overwrite);
		};

		await written(remove(old), write(abs("src/New.luau")));

		expect(calls).toEqual([
			`write ${abs("src/New.luau")}`,
			`remove ${old}`,
		]);
	});

	it("should keep a renamed file's old file when its new file could not be written", async () => {
		const old = abs("src/Bag.luau");
		const fresh = abs("src/Pouch.luau");
		await fs.writeFile(old, "");
		refuseWritesTo(fresh);

		const result = await written(remove(old), write(fresh));

		expect(await fs.exists(old)).toBe(true);
		expect(result.isErr() && result.error.message).toBe(
			`Syncback could not change ${abs("src/Pouch.luau")}: denied. Nothing was changed. Close whatever holds it, or fix its permissions, then run syncback again.`
		);
	});

	it("should stop at a file it could not write, and name it", async () => {
		const refused = abs("src/Quest.luau");
		const fine = abs("src/Raid.luau");
		refuseWritesTo(refused);

		const result = await written(write(refused), write(fine));

		expect(await fs.exists(fine)).toBe(false);
		expect(result.isErr() && result.error.message).toBe(
			`Syncback could not change ${abs("src/Quest.luau")}: denied. Nothing was changed. Close whatever holds it, or fix its permissions, then run syncback again.`
		);
	});

	it("should remove a pruned folder only when nothing is left in it", async () => {
		const empty = abs("src/Empty");
		const kept = abs("src/Kept");
		await fs.createDirectory(`${empty}/Inner`);
		await fs.writeFile(`${kept}/Readme.md`, "");

		await written(prune(empty), prune(kept));

		expect(await fs.exists(empty)).toBe(false);
		expect(await fs.exists(`${kept}/Readme.md`)).toBe(true);
	});

	it("should keep the old files when a folder could not be made", async () => {
		const old = abs("src/Old.luau");
		const made = abs("src/Made");
		await fs.writeFile(old, "");
		fs.createDirectory = async () => {
			throw new Error("denied");
		};

		const result = await written(
			{ kind: "folder", file: made, instance: made },
			remove(old)
		);

		expect(await fs.exists(old)).toBe(true);
		expect(result.isErr() && result.error.message).toBe(
			`Syncback could not change ${abs("src/Made")}: denied. Nothing was changed. Close whatever holds it, or fix its permissions, then run syncback again.`
		);
	});

	it("should stop at an old file it could not remove", async () => {
		const stuck = abs("src/Stuck.luau");
		const gone = abs("src/Gone.luau");
		await fs.writeFile(stuck, "");
		await fs.writeFile(gone, "");
		const renamed = fs.rename.bind(fs);
		fs.rename = async (from, to, overwrite) => {
			if (from === stuck) throw new Error("busy");
			return renamed(from, to, overwrite);
		};

		const result = await written(remove(gone), remove(stuck));

		expect(await fs.exists(gone)).toBe(true);
		expect(result.isErr() && result.error.message).toBe(
			`Syncback could not change ${abs("src/Stuck.luau")}: busy. Nothing was changed. Close whatever holds it, or fix its permissions, then run syncback again.`
		);
	});

	describe("when an operation fails", () => {
		const refuseRenameOf = (refused: string) => {
			const renamed = fs.rename.bind(fs);
			fs.rename = async (from, to, overwrite) => {
				if (from === refused) throw new Error("busy");
				return renamed(from, to, overwrite);
			};
		};

		const mixed = async () => {
			await fs.writeFile(abs("src/A.luau"), "old a");
			await fs.writeFile(abs("src/Gone.luau"), "old gone");
			await fs.writeFile(abs("src/Stuck.luau"), "old stuck");
			await fs.createDirectory(abs("src/Empty/Inner"));
			return [
				write(abs("src/A.luau"), "new a"),
				write(abs("src/Deep/B.luau")),
				{
					kind: "folder",
					file: abs("src/Folder"),
					instance: "Folder",
				} as Operation,
				remove(abs("src/Gone.luau")),
				prune(abs("src/Empty")),
				remove(abs("src/Stuck.luau")),
			];
		};

		const treeOf = async () => {
			const found: Record<string, string | null> = {};
			const walk = async (folder: string) => {
				for (const [name] of await fs.readDirectory(folder)) {
					const at = `${folder}/${name}`;
					if (await fs.isDirectory(at)) {
						found[at] = null;
						await walk(at);
					} else found[at] = await fs.readFile(at);
				}
			};
			await walk(abs("src"));
			return found;
		};

		it("should put the tree back when the last operation fails", async () => {
			const operations = await mixed();
			const before = await treeOf();
			refuseRenameOf(abs("src/Stuck.luau"));

			const result = await written(...operations);

			expect(await treeOf()).toEqual(before);
			expect(result.isErr() && result.error.message).toBe(
				`Syncback could not change ${abs("src/Stuck.luau")}: busy. Nothing was changed. Close whatever holds it, or fix its permissions, then run syncback again.`
			);
			expect(await fs.exists(TRASH)).toBe(false);
		});

		it("should put the tree back when the first operation fails", async () => {
			const operations = await mixed();
			const before = await treeOf();
			refuseWritesTo(abs("src/A.luau"));

			const result = await written(...operations);

			expect(await treeOf()).toEqual(before);
			expect(result.isErr()).toBe(true);
		});

		it("should put the tree back when a middle operation fails", async () => {
			const operations = await mixed();
			const before = await treeOf();
			refuseRenameOf(abs("src/Gone.luau"));

			const result = await written(...operations);

			expect(await treeOf()).toEqual(before);
			expect(result.isErr()).toBe(true);
		});

		it("should put back a removed file when a later write fails", async () => {
			const gone = abs("src/Gone.luau");
			const refused = abs("src/Refused.luau");
			await fs.writeFile(gone, "old gone");
			const writeBytes = fs.writeFileBytes.bind(fs);
			fs.writeFileBytes = async (file, content) => {
				if (file === refused) throw new Error("denied");
				return writeBytes(file, content);
			};

			await written(remove(gone), write(refused));

			expect(await fs.readFile(gone)).toBe("old gone");
			expect(await fs.exists(TRASH)).toBe(false);
		});

		it("should delete the removed files only after every operation worked", async () => {
			const gone = abs("src/Gone.luau");
			await fs.writeFile(gone, "old gone");

			(await written(remove(gone), write(abs("src/New.luau")))).unwrap();

			expect(await fs.exists(gone)).toBe(false);
			expect(await fs.exists(TRASH)).toBe(false);
		});

		it("should put back a file removed across file systems", async () => {
			const gone = abs("src/Gone.luau");
			await fs.writeFile(gone, "old gone");
			const renamed = fs.rename.bind(fs);
			fs.rename = async (from, to, overwrite) => {
				if (from === gone)
					throw Object.assign(new Error("cross-device"), {
						code: "EXDEV",
					});
				return renamed(from, to, overwrite);
			};
			await fs.writeFile(abs("src/Stuck.luau"), "");
			refuseRenameOf(abs("src/Stuck.luau"));

			await written(remove(gone), remove(abs("src/Stuck.luau")));

			expect(await fs.readFile(gone)).toBe("old gone");
		});

		const crossDevice = (folder: string) => {
			const renamed = fs.rename.bind(fs);
			fs.rename = async (source, to, overwrite) => {
				if (source === folder || to === folder)
					throw Object.assign(new Error("cross-device"), {
						code: "EXDEV",
					});
				return renamed(source, to, overwrite);
			};
		};

		it("should put back a file when the work folder is on another file system", async () => {
			const gone = abs("src/Gone.luau");
			await fs.writeFile(gone, "old gone");
			crossDevice(gone);
			await fs.writeFile(abs("src/Stuck.luau"), "");
			refuseRenameOf(abs("src/Stuck.luau"));

			const result = await written(
				remove(gone),
				remove(abs("src/Stuck.luau"))
			);

			expect(await fs.readFile(gone)).toBe("old gone");
			expect(result.isErr() && result.error.message).toBe(
				`Syncback could not change ${abs("src/Stuck.luau")}: busy. Nothing was changed. Close whatever holds it, or fix its permissions, then run syncback again.`
			);
		});

		it("should put back a folder when the work folder is on another file system", async () => {
			await fs.writeFile(abs("src/Old/Deep/A.luau"), "a");
			await fs.writeFile(abs("src/Old/B.luau"), "b");
			crossDevice(abs("src/Old"));
			await fs.writeFile(abs("src/Stuck.luau"), "");
			refuseRenameOf(abs("src/Stuck.luau"));

			await written(
				remove(abs("src/Old")),
				remove(abs("src/Stuck.luau"))
			);

			expect(await fs.readFile(abs("src/Old/Deep/A.luau"))).toBe("a");
			expect(await fs.readFile(abs("src/Old/B.luau"))).toBe("b");
		});

		it("should put back a folder and a file removed from it", async () => {
			await fs.writeFile(abs("src/Old/A.luau"), "a");
			await fs.writeFile(abs("src/Old/B.luau"), "b");
			await fs.writeFile(abs("src/Stuck.luau"), "");
			refuseRenameOf(abs("src/Stuck.luau"));

			await written(
				remove(abs("src/Old/A.luau")),
				remove(abs("src/Old")),
				remove(abs("src/Stuck.luau"))
			);

			expect(await fs.readFile(abs("src/Old/A.luau"))).toBe("a");
			expect(await fs.readFile(abs("src/Old/B.luau"))).toBe("b");
		});

		it("should report a write under a file as a failed change, not a failed undo", async () => {
			await fs.writeFile(abs("src/Store"), "mine");

			const result = await written(write(abs("src/Store/Types.luau")));

			expect(result.isErr() && result.error.message).toBe(
				`Syncback could not change ${abs("src/Store/Types.luau")}: not a directory. Nothing was changed. Close whatever holds it, or fix its permissions, then run syncback again.`
			);
			expect(await fs.readFile(abs("src/Store"))).toBe("mine");
			expect(trashKept).toBe(0);
		});

		it("should report a write onto a folder as a failed change, not a failed undo", async () => {
			await fs.createDirectory(abs("src/Types.luau"));

			const result = await written(write(abs("src/Types.luau")));

			expect(result.isErr() && result.error.message).toBe(
				`Syncback could not change ${abs("src/Types.luau")}: illegal operation on a directory. Nothing was changed. Close whatever holds it, or fix its permissions, then run syncback again.`
			);
			expect(await fs.isDirectory(abs("src/Types.luau"))).toBe(true);
		});

		it("should remove a file a write left half made", async () => {
			const file = abs("src/Part.luau");
			const writeBytes = fs.writeFileBytes.bind(fs);
			fs.writeFileBytes = async (at, content) => {
				await writeBytes(at, content.slice(0, 1));
				throw Object.assign(new Error("no space"), { code: "ENOSPC" });
			};

			const result = await written(write(file));

			expect(await fs.exists(file)).toBe(false);
			expect(result.isErr() && result.error.message).toBe(
				`Syncback could not change ${abs("src/Part.luau")}: no space. Nothing was changed. Free some space on the disk, then run syncback again.`
			);
		});

		it("should not prune a folder that is a link", async () => {
			await fs.createDirectory(abs("elsewhere/Server"));
			await fs.createSymbolicLink(
				abs("elsewhere/Server"),
				abs("src/Server")
			);

			(await written(prune(abs("src/Server")))).unwrap();

			expect(await fs.isDirectory(abs("elsewhere/Server"))).toBe(true);
			expect(await fs.exists(abs("src/Server"))).toBe(true);
		});

		it("should not prune a folder that holds a link", async () => {
			await fs.createDirectory(abs("elsewhere/Server"));
			await fs.createDirectory(abs("src/Old"));
			await fs.createSymbolicLink(
				abs("elsewhere/Server"),
				abs("src/Old/Server")
			);

			(await written(prune(abs("src/Old")))).unwrap();

			expect(await fs.exists(abs("src/Old/Server"))).toBe(true);
		});

		describe("a linked folder", () => {
			const linked = async () => {
				await fs.writeFile(abs("elsewhere/lib/A.luau"), "a");
				await fs.writeFile(abs("elsewhere/lib/Sub/B.luau"), "b");
				await fs.createSymbolicLink(
					abs("elsewhere/lib"),
					abs("src/Lib")
				);
			};
			const emptied = [
				remove(abs("src/Lib/A.luau")),
				remove(abs("src/Lib/Sub/B.luau")),
				prune(abs("src/Lib/Sub")),
				prune(abs("src/Lib")),
			];

			it("should remove only the link when its folder is deleted", async () => {
				await linked();

				(await written(...emptied)).unwrap();

				expect(await fs.exists(abs("src/Lib"))).toBe(false);
				expect(await fs.readFile(abs("elsewhere/lib/A.luau"))).toBe(
					"a"
				);
				expect(await fs.readFile(abs("elsewhere/lib/Sub/B.luau"))).toBe(
					"b"
				);
			});

			it("should write a renamed folder anew and remove the link, as Rojo does", async () => {
				await linked();

				(
					await written(
						...emptied,
						{ ...write(abs("src/Lib2/A.luau"), "a") },
						{
							kind: "folder",
							file: abs("src/Lib2/Sub"),
							instance: "Sub",
						},
						write(abs("src/Lib2/Sub/B.luau"), "b")
					)
				).unwrap();

				expect(await fs.exists(abs("src/Lib"))).toBe(false);
				expect(await fs.readFile(abs("src/Lib2/A.luau"))).toBe("a");
				expect(await fs.readFile(abs("elsewhere/lib/A.luau"))).toBe(
					"a"
				);
				expect(await fs.isDirectory(abs("src/Lib2"))).toBe(true);
				expect(await LinkedFolders.isLink(fs, abs("src/Lib2"))).toBe(
					false
				);
			});

			it("should leave the link as it was when the run fails", async () => {
				await linked();
				refuseWritesTo(abs("src/Other.luau"));

				const result = await written(
					...emptied,
					write(abs("src/Lib2/A.luau"), "a"),
					write(abs("src/Lib2/Sub/B.luau"), "b"),
					write(abs("src/Other.luau"))
				);

				expect(result.isErr()).toBe(true);
				expect(await fs.exists(abs("src/Lib/A.luau"))).toBe(true);
				expect(await fs.exists(abs("src/Lib2"))).toBe(false);
			});

			it("should change nothing when the link cannot be removed", async () => {
				await linked();
				fs.rename = async () => {
					throw new Error("denied");
				};

				const result = await written(
					...emptied,
					write(abs("src/Lib2/A.luau"), "a"),
					write(abs("src/Lib2/Sub/B.luau"), "b")
				);

				expect(result.isErr()).toBe(true);
				expect(await fs.exists(abs("src/Lib/A.luau"))).toBe(true);
			});

			it("should keep the linked files when the renamed folder holds other content", async () => {
				await linked();

				(
					await written(
						...emptied,
						write(abs("src/Lib2/A.luau"), "edited"),
						write(abs("src/Lib2/Sub/B.luau"), "b")
					)
				).unwrap();

				expect(await fs.exists(abs("src/Lib"))).toBe(false);
				expect(await fs.readFile(abs("src/Lib2/A.luau"))).toBe(
					"edited"
				);
				expect(await fs.readFile(abs("elsewhere/lib/A.luau"))).toBe(
					"a"
				);
				expect(await fs.readFile(abs("elsewhere/lib/Sub/B.luau"))).toBe(
					"b"
				);
			});

			it("should keep the linked files when the new name is taken or a file is added", async () => {
				await linked();
				await fs.writeFile(abs("src/Lib2/Old.luau"), "old");

				(
					await written(
						...emptied,
						write(abs("src/Lib2/A.luau"), "a"),
						write(abs("src/Lib2/Sub/B.luau"), "b")
					)
				).unwrap();
				expect(await fs.readFile(abs("elsewhere/lib/A.luau"))).toBe(
					"a"
				);

				await fs.createSymbolicLink(
					abs("elsewhere/lib"),
					abs("src/Lib")
				);
				(
					await written(
						...emptied,
						write(abs("src/Lib3/A.luau"), "a"),
						write(abs("src/Lib3/Sub/B.luau"), "b"),
						write(abs("src/Lib3/New.luau"), "new")
					)
				).unwrap();
				expect(await fs.readFile(abs("elsewhere/lib/A.luau"))).toBe(
					"a"
				);
				expect(await fs.exists(abs("src/Lib"))).toBe(false);
			});

			it("should still delete a file removed from inside the link", async () => {
				await linked();

				(await written(remove(abs("src/Lib/A.luau")))).unwrap();

				expect(await fs.exists(abs("elsewhere/lib/A.luau"))).toBe(
					false
				);
				expect(await fs.exists(abs("src/Lib"))).toBe(true);
			});

			it("should leave the files behind a link that holds ones Rojo does not sync", async () => {
				await linked();
				await fs.writeFile(abs("elsewhere/lib/LICENSE"), "MIT");
				await fs.writeFile(abs("elsewhere/lib/README.md"), "read");
				await fs.writeFile(abs("elsewhere/lib/.gitkeep"), "");

				(
					await writtenGone(
						[abs("src/Lib")],
						remove(abs("src/Lib/A.luau")),
						remove(abs("src/Lib/Sub/B.luau")),
						prune(abs("src/Lib/Sub"))
					)
				).unwrap();

				expect(await fs.exists(abs("src/Lib"))).toBe(false);
				for (const file of [
					"A.luau",
					"Sub/B.luau",
					"LICENSE",
					"README.md",
					".gitkeep",
				])
					expect(await fs.exists(abs(`elsewhere/lib/${file}`))).toBe(
						true
					);
			});

			it("should remove only the first link of a link to a link", async () => {
				await linked();
				await fs.writeFile(abs("elsewhere/lib/LICENSE"), "MIT");
				await fs.createSymbolicLink(
					abs("elsewhere/lib"),
					abs("elsewhere/alias")
				);
				await fs.createSymbolicLink(
					abs("elsewhere/alias"),
					abs("src/Other")
				);

				(
					await writtenGone(
						[abs("src/Other")],
						remove(abs("src/Other/A.luau"))
					)
				).unwrap();

				expect(await fs.exists(abs("src/Other"))).toBe(false);
				expect(await fs.readFile(abs("elsewhere/lib/A.luau"))).toBe(
					"a"
				);
				expect(await fs.exists(abs("elsewhere/alias/LICENSE"))).toBe(
					true
				);
			});

			it("should remove a link inside a deleted folder and leave its files", async () => {
				await fs.writeFile(abs("elsewhere/shared/Util.luau"), "u");
				await fs.writeFile(abs("elsewhere/shared/Sub/B.luau"), "b");
				await fs.writeFile(abs("elsewhere/shared/README.md"), "read");
				await fs.createSymbolicLink(
					abs("elsewhere/shared"),
					abs("src/Shop/shared")
				);
				await fs.writeFile(abs("src/Shop/Mine.luau"), "mine");

				(
					await writtenGone(
						[abs("src/Shop")],
						remove(abs("src/Shop/Mine.luau")),
						remove(abs("src/Shop/shared/Util.luau")),
						remove(abs("src/Shop/shared/Sub/B.luau")),
						prune(abs("src/Shop/shared/Sub"))
					)
				).unwrap();

				expect(await fs.exists(abs("src/Shop/shared"))).toBe(false);
				expect(await fs.exists(abs("src/Shop/Mine.luau"))).toBe(false);
				for (const file of ["Util.luau", "Sub/B.luau", "README.md"])
					expect(
						await fs.exists(abs(`elsewhere/shared/${file}`))
					).toBe(true);
			});

			it("should still delete through a link whose folder stays", async () => {
				await linked();
				await fs.writeFile(abs("elsewhere/lib/LICENSE"), "MIT");

				(
					await writtenGone(
						[abs("src/Other")],
						remove(abs("src/Lib/A.luau"))
					)
				).unwrap();

				expect(await fs.exists(abs("elsewhere/lib/A.luau"))).toBe(
					false
				);
				expect(await fs.exists(abs("src/Lib"))).toBe(true);
			});

			it("should list what it will do to the link, not the files behind it", async () => {
				await linked();
				const renamed = await settled(
					[],
					...emptied,
					write(abs("src/Lib2/A.luau"), "a"),
					{
						kind: "folder",
						file: abs("src/Lib2/Sub"),
						instance: "Sub",
					},
					write(abs("src/Lib2/Sub/B.luau"), "b")
				);
				await fs.writeFile(abs("elsewhere/lib/LICENSE"), "MIT");
				const plan = await settled(
					[abs("src/Lib")],
					remove(abs("src/Lib/A.luau")),
					remove(abs("src/Lib/Sub/B.luau")),
					prune(abs("src/Lib/Sub"))
				);

				expect(plan.changes).toEqual([
					{ kind: "remove", file: abs("src/Lib") },
				]);
				expect(plan.listed).toEqual([
					{ kind: "remove", file: abs("src/Lib") },
				]);

				expect(renamed.changes).toEqual([
					{ kind: "write", file: abs("src/Lib2/A.luau") },
					{ kind: "write", file: abs("src/Lib2/Sub") },
					{ kind: "write", file: abs("src/Lib2/Sub/B.luau") },
					{ kind: "remove", file: abs("src/Lib") },
				]);
			});

			it("should not list a left-behind warning for a link it removes", async () => {
				await linked();
				const plan = await new LinkedFolders(fs).through(
					new MirrorPlan(
						config,
						[],
						[],
						[remove(abs("src/Lib/A.luau"))],
						new Map(),
						[],
						[],
						[{ folder: abs("src/Lib"), files: ["LICENSE"] }],
						[abs("src/Lib")]
					)
				);

				expect(plan.leftBehind).toEqual([]);
			});

			it("should remove only the link of a linked file", async () => {
				await fs.writeFile(abs("elsewhere/F.luau"), "f");
				await fs.createSymbolicLink(
					abs("elsewhere/F.luau"),
					abs("src/F.luau")
				);

				(await written(remove(abs("src/F.luau")))).unwrap();

				expect(await fs.exists(abs("src/F.luau"))).toBe(false);
				expect(await fs.readFile(abs("elsewhere/F.luau"))).toBe("f");
			});
		});

		it("should put the tree back when the run is stopped between operations", async () => {
			const a = abs("src/A.luau");
			await fs.writeFile(a, "old a");
			const writeBytes = fs.writeFileBytes.bind(fs);
			fs.writeFileBytes = async (file, content) => {
				await writeBytes(file, content);
				aborting.abort();
			};

			const result = await written(
				write(a, "new a"),
				write(abs("src/B.luau"))
			);

			expect(await fs.readFile(a)).toBe("old a");
			expect(await fs.exists(abs("src/B.luau"))).toBe(false);
			expect(result.isErr() && result.error.name).toBe("CancelledError");
			expect(result.isErr() && result.error.message).toBe(
				"Syncback stopped before it finished, so nothing was changed."
			);
		});

		it("should put a pruned folder back when a later prune fails", async () => {
			await fs.createDirectory(abs("src/Empty/Inner"));
			await fs.createDirectory(abs("src/Other"));
			const deleted = fs.delete.bind(fs);
			fs.delete = async (file, recursive) => {
				if (file === abs("src/Other")) throw new Error("busy");
				return deleted(file, recursive);
			};

			await written(prune(abs("src/Empty")), prune(abs("src/Other")));

			expect(await fs.isDirectory(abs("src/Empty/Inner"))).toBe(true);
		});

		it("should still succeed when the removed files can't be deleted from the work folder", async () => {
			const gone = abs("src/Gone.luau");
			await fs.writeFile(gone, "old gone");
			const deleted = fs.delete.bind(fs);
			fs.delete = async (file, recursive) => {
				if (file === TRASH) throw new Error("busy");
				return deleted(file, recursive);
			};

			const result = await written(remove(gone));

			expect(result.isOk()).toBe(true);
		});

		it("should say it was interrupted when the run was stopped and can't be undone", async () => {
			const a = abs("src/A.luau");
			await fs.writeFile(a, "old a");
			const writeBytes = fs.writeFileBytes.bind(fs);
			let writes = 0;
			fs.writeFileBytes = async (file, content) => {
				if (writes++ > 0) throw new Error("locked");
				await writeBytes(file, content);
				aborting.abort();
			};

			const result = await written(
				write(a, "new a"),
				write(abs("src/B.luau"))
			);

			expect(result.isErr() && result.error.message).toBe(
				`Syncback stopped (it was interrupted) and could not undo all of it, so the source tree is not as it was: ${abs("src/A.luau")} could not be set back to its earlier content. Put these right by hand, then run syncback again.`
			);
			expect(trashKept).toBe(1);
		});

		it("should say which files are left when it can't undo, and keep the removed ones", async () => {
			const gone = abs("src/Gone.luau");
			const fresh = abs("src/Fresh.luau");
			const old = abs("src/Old.luau");
			await fs.writeFile(gone, "old gone");
			await fs.writeFile(old, "old");
			await fs.writeFile(abs("src/Stuck.luau"), "");
			await fs.createDirectory(abs("src/Empty"));
			const deleted = fs.delete.bind(fs);
			fs.delete = async (file, recursive) => {
				if (file === fresh) throw new Error("locked");
				return deleted(file, recursive);
			};
			const renamed = fs.rename.bind(fs);
			fs.rename = async (from, to, overwrite) => {
				if (from.startsWith(TRASH) || from === abs("src/Stuck.luau"))
					throw new Error("locked");
				return renamed(from, to, overwrite);
			};
			const writeBytes = fs.writeFileBytes.bind(fs);
			fs.writeFileBytes = async (file, content) => {
				if (file === old && new TextDecoder().decode(content) === "old")
					throw new Error("locked");
				if (file === abs("src/Refused.luau")) throw new Error("denied");
				return writeBytes(file, content);
			};

			const result = await written(
				write(fresh),
				write(old, "newer"),
				remove(gone),
				prune(abs("src/Empty")),
				remove(abs("src/Stuck.luau"))
			);

			const error = result.isErr() ? result.error : undefined;
			expect(error?.message).toBe(
				`Syncback stopped (${abs("src/Stuck.luau")}: locked) and could not undo all of it, so the source tree is not as it was: ${abs("src/Gone.luau")} was removed by this run and could not be put back; its content is kept at ${abs(".rogen-syncback/removed/src/Gone.luau")}; ${abs("src/Old.luau")} could not be set back to its earlier content; ${abs("src/Fresh.luau")} was made by this run and could not be removed. Put these right by hand: the removed files are in ${abs(".rogen-syncback/removed")}, then run syncback again.`
			);
			expect(trashKept).toBe(1);
			expect(
				await fs.readFile(path.join(TRASH, "src", "Gone.luau"))
			).toBe("old gone");
		});

		it("should say what is left when it can't undo a folder or a prune", async () => {
			await fs.writeFile(abs("src/Stuck.luau"), "");
			await fs.createDirectory(abs("src/Empty/Inner"));
			const made = fs.createDirectory.bind(fs);
			let pruned = false;
			const deleted = fs.delete.bind(fs);
			fs.delete = async (file, recursive) => {
				if (file === abs("src/Made")) throw new Error("locked");
				if (file !== abs("src/Empty")) return deleted(file, recursive);
				await deleted(abs("src/Empty/Inner"), true);
				pruned = true;
				throw new Error("busy");
			};
			fs.createDirectory = async (folder) => {
				if (pruned && folder.startsWith(abs("src/Empty")))
					throw new Error("locked");
				return made(folder);
			};

			const result = await written(
				{ kind: "folder", file: abs("src/Made"), instance: "Made" },
				prune(abs("src/Empty"))
			);

			expect(result.isErr() && result.error.message).toBe(
				`Syncback stopped (${abs("src/Empty")}: busy) and could not undo all of it, so the source tree is not as it was: ${abs("src/Empty")} was removed by this run and could not be made again; ${abs("src/Made")} was a folder made by this run and could not be removed. Put these right by hand, then run syncback again.`
			);
		});

		it.each(["Theirs.txt", "Sub/Theirs.txt"])(
			"should not remove a folder it made when %s is in it now",
			async (theirs) => {
				const made = abs("src/Made");
				await fs.writeFile(abs("src/Stuck.luau"), "");
				const renamed = fs.rename.bind(fs);
				fs.rename = async (from, to, overwrite) => {
					if (from === abs("src/Stuck.luau")) {
						await fs.createDirectory(`${made}/A`);
						await fs.writeFile(`${made}/${theirs}`, "");
						throw new Error("busy");
					}
					return renamed(from, to, overwrite);
				};

				const result = await written(
					{ kind: "folder", file: made, instance: "Made" },
					remove(abs("src/Stuck.luau"))
				);

				expect(await fs.exists(`${made}/${theirs}`)).toBe(true);
				expect(result.isErr() && result.error.message).toBe(
					`Syncback stopped (${abs("src/Stuck.luau")}: busy) and could not undo all of it, so the source tree is not as it was: ${abs("src/Made")} was a folder made by this run and could not be removed. Put these right by hand, then run syncback again.`
				);
			}
		);
	});

	it("should leave a file to remove that is already gone alone", async () => {
		const result = await written(remove(abs("src/Missing.luau")));

		expect(result.isOk()).toBe(true);
	});

	it("should leave a pruned folder that is already gone alone", async () => {
		const missing = abs("src/Missing");

		const result = (await written(prune(missing))).unwrap();

		expect(result.unplaced).toEqual([]);
		expect(await fs.exists(missing)).toBe(false);
	});

	describe("checking where what it wrote lands", () => {
		const landing = (file: string, ...instance: string[]): Expected => ({
			file,
			instance,
		});

		const writtenExpecting = (
			expected: readonly Expected[],
			...operations: Operation[]
		) =>
			new PlanWriter(fs, writeServiceOf(fs))
				.write(
					request,
					new MirrorPlan(
						config,
						[],
						[],
						operations,
						new Map(),
						expected,
						[]
					),
					{
						trash: TRASH,
						signal: aborting.signal,
						keepTrash: () => trashKept++,
					}
				)
				.then((result) => result.unwrap());

		beforeEach(() => {
			config = configOf({ routes: ROUTES });
			request = {
				...request,
				selection: selectionOf(config),
				project: config,
			};
		});

		it("should warn of a file that lands at another instance than it was written for", async () => {
			const file = abs("src/Inventory/Server/Bag.luau");

			const result = await writtenExpecting(
				[landing(file, "ServerScriptService", "Inventory", "Pouch")],
				write(file)
			);

			expect(result.warnings).toMatchObject([
				{
					code: "syncback.misplaced",
					resource: file,
					message:
						"this file was written for ServerScriptService/Inventory/Pouch, and lands at ServerScriptService/Inventory/Bag. Move it to where routing puts it at ServerScriptService/Inventory/Pouch.",
				},
			]);
		});

		it("should warn of a file that no instance comes from", async () => {
			const file = abs("src/Inventory/Server/notes.md");

			const result = await writtenExpecting(
				[landing(file, "ServerScriptService", "Inventory", "notes")],
				write(file)
			);

			expect(result.warnings).toMatchObject([
				{
					code: "syncback.misplaced",
					resource: file,
					message: `this file was written for ServerScriptService/Inventory/notes, and no instance comes from it. Check the routes of ${config.label}.`,
				},
			]);
		});

		it("should not warn of a file that lands where it was written for", async () => {
			const file = abs("src/Inventory/Server/Bag.luau");

			const result = await writtenExpecting(
				[landing(file, "ServerScriptService", "Inventory", "Bag")],
				write(file)
			);

			expect(result.warnings).toEqual([]);
		});

		it("should warn of every file when the project it wrote for is not among the configs located", async () => {
			const file = abs("src/Inventory/Server/Bag.luau");
			request = {
				...request,
				selection: selectionOf(
					configOf({ routes: ROUTES, file: abs("other.rogen.json") })
				),
			};

			const result = await writtenExpecting(
				[landing(file, "ServerScriptService", "Inventory", "Bag")],
				write(file)
			);

			expect(result.warnings).toMatchObject([
				{
					code: "syncback.misplaced",
					message: `this file was written for ServerScriptService/Inventory/Bag, and no instance comes from it. Check the routes of ${config.label}.`,
				},
			]);
		});

		it("should not warn when the files can't be located", async () => {
			const file = abs("src/Inventory/Server/Bag.luau");
			const unlocated = {
				locate: async () => err(new DiagnosticsError([])),
			} as unknown as WriteService;

			const result = await new PlanWriter(fs, unlocated).write(
				request,
				new MirrorPlan(
					config,
					[],
					[],
					[write(file)],
					new Map(),
					[
						landing(
							file,
							"ServerScriptService",
							"Inventory",
							"Pouch"
						),
					],
					[]
				),
				{
					trash: TRASH,
					signal: aborting.signal,
					keepTrash: () => trashKept++,
				}
			);

			expect(await fs.exists(file)).toBe(true);
			expect(result.unwrap().warnings).toEqual([]);
		});
	});
});
