import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { DisposableStore } from "../../../base/disposable.js";
import { toPosix } from "../../../base/path.js";
import { FileChange } from "../../file-system/file-changes.js";
import { MemoryFileSystemService } from "../../file-system/memory-file-system-service.js";
import { NullLogService } from "../../log/null-log-service.js";
import { MemoryWatcher } from "../memory-watcher.js";
import { ANY_FILE, Watcher } from "../watcher.js";
import { diskWatcherOf } from "./disk-watcher-of.js";

interface Fixture {
	readonly watcher: Watcher & Disposable;
	readonly root: string;
	write(file: string): Promise<void>;
	move(from: string, to: string): Promise<void>;
	link(target: string, linkPath: string): Promise<void>;
	dispose(): void;
}

const fixtures: [string, () => Fixture][] = [
	[
		"DiskWatcher",
		() => {
			const root = fs.realpathSync(
				fs.mkdtempSync(path.join(os.tmpdir(), "rogen-watch-contract-"))
			);
			return {
				watcher: diskWatcherOf(new NullLogService()),
				root,
				write: async (file) => {
					await fs.promises.mkdir(path.dirname(file), {
						recursive: true,
					});
					await fs.promises.writeFile(file, String(Date.now()));
				},
				move: (from, to) => fs.promises.rename(from, to),
				link: (target, linkPath) =>
					fs.promises.symlink(target, linkPath, "junction"),
				dispose: () =>
					fs.rmSync(root, { recursive: true, force: true }),
			};
		},
	],
	[
		"MemoryWatcher",
		() => {
			const fileSystem = new MemoryFileSystemService();
			return {
				watcher: new MemoryWatcher(fileSystem, new NullLogService()),
				root: path.resolve("/repo"),
				write: (file) => fileSystem.writeFile(file, String(Date.now())),
				move: (from, to) => fileSystem.rename(from, to),
				link: (target, linkPath) =>
					fileSystem.createSymbolicLink(target, linkPath),
				dispose: () => undefined,
			};
		},
	],
];

function waitFor(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
	const start = Date.now();
	return new Promise((resolve, reject) => {
		const check = () => {
			if (predicate()) resolve();
			else if (Date.now() - start > timeoutMs)
				reject(new Error("Timed out waiting for condition."));
			else setTimeout(check, 20);
		};
		check();
	});
}

function within<T>(promise: Promise<T>, timeoutMs = 3000): Promise<T> {
	return Promise.race([
		promise,
		new Promise<never>((_, reject) =>
			setTimeout(
				() => reject(new Error("Timed out waiting for promise.")),
				timeoutMs
			).unref()
		),
	]);
}

describe.each(fixtures)("%s: contract", (_name, create) => {
	let fixture: Fixture;
	let store: DisposableStore;
	let changed: string[];
	let at: (...segments: string[]) => string;

	beforeEach(() => {
		fixture = create();
		store = new DisposableStore();
		changed = [];
		store.add(
			fixture.watcher.onDidChangeFile((changes: readonly FileChange[]) =>
				changed.push(...changes.map((change) => change.path))
			)
		);
		at = (...segments) => path.join(fixture.root, ...segments);
	});

	afterEach(async () => {
		store[Symbol.dispose]();
		await fixture.watcher.stop();
		fixture.watcher[Symbol.dispose]();
		fixture.dispose();
	});

	it("should report a change anywhere under a watched directory", async () => {
		await fixture.write(at("src/a.luau"));
		await fixture.watcher.watch([at("src")]);

		await fixture.write(at("src/deep/b.luau"));

		await waitFor(() => changed.includes(toPosix(at("src/deep/b.luau"))));
		expect(changed).toContain(toPosix(at("src/deep/b.luau")));
	});

	it("should report only a watched file's own changes", async () => {
		await fixture.write(at("default.rogen.json"));
		await fixture.watcher.watch([at("default.rogen.json")]);

		await fixture.write(at("other.rogen.json"));
		await fixture.write(at("default.rogen.json"));

		await waitFor(() =>
			changed.includes(toPosix(at("default.rogen.json")))
		);
		expect(changed).not.toContain(toPosix(at("other.rogen.json")));
	});

	it("should finish a watch that is stopped before it is ready", async () => {
		await fixture.write(at("src/a.luau"));

		const watching = fixture.watcher.watch([at("src")]);
		await new Promise((resolve) => setImmediate(resolve));
		const stopping = fixture.watcher.stop();

		await expect(
			within(Promise.all([watching, stopping]))
		).resolves.toBeDefined();
	});

	it("should report only the latest of two overlapping watches", async () => {
		await fixture.write(at("old/a.luau"));
		await fixture.write(at("new/a.luau"));

		await Promise.all([
			fixture.watcher.watch([at("old")]),
			fixture.watcher.watch([at("new")]),
		]);
		await fixture.write(at("old/b.luau"));
		await fixture.write(at("new/b.luau"));

		await waitFor(() => changed.includes(toPosix(at("new/b.luau"))));
		expect(changed).not.toContain(toPosix(at("old/b.luau")));
	});

	it("should report nothing it was told to ignore", async () => {
		await fixture.write(at("src/a.luau"));
		await fixture.watcher.watch([at("src")], { ignored: [at("src/out")] });

		await fixture.write(at("src/out/b.luau"));
		await fixture.write(at("src/c.luau"));

		await waitFor(() => changed.includes(toPosix(at("src/c.luau"))));
		expect(changed).not.toContain(toPosix(at("src/out/b.luau")));
	});

	it("should report the entries of a shallow directory, not what is under its subfolders", async () => {
		await fixture.write(at("default.rogen.json"));
		await fixture.write(at("deep/inner/a.luau"));
		await fixture.watcher.watch([], { shallow: [fixture.root] });

		await fixture.write(at("deep/inner/b.luau"));
		await fixture.write(at("lobby.rogen.json"));

		await waitFor(() => changed.includes(toPosix(at("lobby.rogen.json"))));
		expect(changed).not.toContain(toPosix(at("deep/inner/b.luau")));
	});

	it("should report everything under a directory that is both shallow and watched deep", async () => {
		await fixture.write(at("src/a.luau"));
		await fixture.watcher.watch([at("src")], { shallow: [fixture.root] });

		await fixture.write(at("src/deep/b.luau"));

		await waitFor(() => changed.includes(toPosix(at("src/deep/b.luau"))));
		expect(changed).toContain(toPosix(at("src/deep/b.luau")));
	});

	describe("identityOf", () => {
		it("should tell a folder from another that takes its place, not from itself with other content", async () => {
			const { watcher } = fixture;
			await fixture.write(at("Packages/A.luau"));
			await fixture.link(at("Packages"), at("Linked"));
			const before = watcher.identityOf(at("Packages"));

			await fixture.write(at("Packages/B.luau"));
			expect(before).toBeDefined();
			expect(watcher.identityOf(at("Packages"))).toBe(before);
			expect(watcher.identityOf(at("Linked"))).toBe(before);

			await fixture.move(at("Packages"), at("Old"));
			expect(watcher.identityOf(at("Packages"))).toBeUndefined();
			expect(watcher.identityOf(at("Linked"))).toBeUndefined();

			await fixture.write(at("Packages/A.luau"));
			const after = watcher.identityOf(at("Packages"));
			expect(after).toBeDefined();
			expect(after).not.toBe(before);
			expect(watcher.identityOf(at("Linked"))).toBe(after);
		});

		it("should not tell files apart", async () => {
			await fixture.write(at("a.luau"));
			await fixture.write(at("b.luau"));

			expect(fixture.watcher.identityOf(at("a.luau"))).toBe(ANY_FILE);
			expect(fixture.watcher.identityOf(at("b.luau"))).toBe(ANY_FILE);
		});
	});
});
