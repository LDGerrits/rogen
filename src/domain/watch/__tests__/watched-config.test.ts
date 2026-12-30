import path from "path";
import { DeferredPromise } from "../../../base/async.js";
import { toPosix } from "../../../base/path.js";
import { warningDiagnostic } from "../../../platform/diagnostics/diagnostic.js";
import { FileChangeType } from "../../../platform/file-system/file-changes.js";
import { FileType } from "../../../platform/file-system/file-system-service.js";
import {
	SyncWarnings,
	WrittenConfig,
	WrittenMount,
} from "../../write/write.js";
import { configOf } from "../../write/__tests__/fixtures.js";
import { MountPlaces } from "../mount-places.js";
import { WatchedConfig } from "../watched-config.js";

describe("WatchedConfig", () => {
	const watchedConfig = () =>
		new WatchedConfig(
			new MountPlaces({ identityOf: () => undefined }, () => true)
		);
	const summary = {
		roots: [],
		routes: [],
		unrouted: 0,
		replaced: 0,
		displaced: 0,
	};
	const written = (readFiles: string[], mounts: WrittenMount[] = []) =>
		new WrittenConfig(
			configOf(),
			"wrote",
			{ warnings: [], sync: SyncWarnings.unknown },
			summary,
			readFiles,
			[],
			mounts
		);

	it("should know what its latest write read, whatever the form of a path", () => {
		const watched = watchedConfig();
		watched.finished(written(["C:\\repo\\src\\init.meta.json"]));

		expect(watched.reads("C:/repo/src/init.meta.json")).toBe(true);
		expect(watched.reads("C:/repo/src/other.meta.json")).toBe(false);
	});

	it("should find a mount back when the folder that holds it is", () => {
		const watched = watchedConfig();
		const folder = path.resolve("/repo/src/Shop");
		const saw = (type: FileChangeType) =>
			watched.saw({
				type,
				path: toPosix(folder),
				fileType: FileType.Directory,
			});
		watched.finished(
			written(
				[],
				[{ path: path.join(folder, "server"), placeheld: false }]
			)
		);

		saw(FileChangeType.ADDED);
		expect(watched.beginWrite(true)).toBe(false);
		saw(FileChangeType.DELETED);
		expect(watched.beginWrite(true)).toBe(false);
		saw(FileChangeType.ADDED);
		expect(watched.beginWrite(true)).toBe(true);
		expect(watched.beginWrite(true)).toBe(false);
	});

	it("should not know what it reads before its first write", () => {
		expect(watchedConfig().readsKnown).toBe(false);
	});

	it("should know what it reads only when no rewrite is queued and the latest did not fail", async () => {
		const watched = watchedConfig();
		const gate = new DeferredPromise<void>();
		const queued = watched.queue(async () => {
			await gate.p;
			watched.finished(written([]));
		});

		expect(watched.readsKnown).toBe(false);
		gate.complete();
		await queued;
		await Promise.resolve();

		expect(watched.readsKnown).toBe(true);
	});

	it("should run queued rewrites one at a time, in order", async () => {
		const watched = watchedConfig();
		const order: number[] = [];

		await Promise.all([
			watched.queue(async () => {
				await Promise.resolve();
				order.push(1);
			}),
			watched.queue(async () => {
				order.push(2);
			}),
		]);

		expect(order).toEqual([1, 2]);
	});

	it("should call a warning fixed when one of its code now names another file", () => {
		const watched = watchedConfig();
		const warned = (resource: string) =>
			new WrittenConfig(
				configOf(),
				"wrote",
				{
					warnings: [
						warningDiagnostic("x.warned", { resource }, "Warned."),
					],
					sync: SyncWarnings.unknown,
				},
				summary,
				[]
			);
		watched.finished(warned("/repo/a.luau"));

		const report = watched.finished(warned("/repo/b.luau"));

		expect(report.unreported).toMatchObject([{ resource: "/repo/b.luau" }]);
		expect(report.fixed).toMatchObject([{ resource: "/repo/a.luau" }]);
	});
});
