import { MemoryFileSystemService } from "../../../platform/file-system/memory-file-system-service.js";
import { UpdateCache } from "../update-cache.js";

const FILE = "/cache/rogen/update-check.json";
const DAY = 24 * 60 * 60 * 1000;

describe("UpdateCache", () => {
	let fs: MemoryFileSystemService;
	let clock: number;
	let cache: UpdateCache;

	const stored = async () =>
		JSON.parse(await fs.readFile(FILE)) as Record<string, unknown>;

	beforeEach(() => {
		fs = new MemoryFileSystemService();
		clock = 1_000 * DAY;
		cache = new UpdateCache(FILE, () => clock, fs);
	});

	describe("claimCheck", () => {
		it("should claim a check before any was made", async () => {
			expect(await cache.claimCheck()).toBe(true);
			expect((await stored()).checkedAt).toBe(clock);
		});

		it("should claim a check a day after the last one, and not before", async () => {
			await cache.claimCheck();

			clock += DAY - 1;
			expect(await cache.claimCheck()).toBe(false);

			clock += 1;
			expect(await cache.claimCheck()).toBe(true);
		});

		it("should claim a check when the last one is in the future", async () => {
			await fs.writeFile(
				FILE,
				JSON.stringify({ checkedAt: clock + 30 * DAY })
			);

			expect(await cache.claimCheck()).toBe(true);
			expect((await stored()).checkedAt).toBe(clock);
		});

		it("should claim nothing in a file it can't write", async () => {
			await fs.writeFile("/cache/rogen", "");

			expect(await cache.claimCheck()).toBe(false);
		});
	});

	describe("recordVersions", () => {
		it("should keep the versions it knew when a check found none", async () => {
			await cache.recordVersions(["2.0.1"]);
			await cache.recordVersions([]);

			expect(await cache.versions()).toEqual(["2.0.1"]);
		});

		it("should replace the versions with what a check found", async () => {
			await cache.recordVersions(["2.0.1"]);
			await cache.recordVersions(["2.0.2", "2.0.1"]);

			expect(await cache.versions()).toEqual(["2.0.2", "2.0.1"]);
		});

		it("should keep the time of the check it follows", async () => {
			await cache.claimCheck();
			clock += 1_000;
			await cache.recordVersions(["2.0.1"]);

			expect((await stored()).checkedAt).toBe(clock - 1_000);
		});

		it("should go on without a file it can't write", async () => {
			await fs.writeFile("/cache/rogen", "");

			await cache.recordVersions(["2.0.1"]);

			expect(await cache.versions()).toEqual([]);
			await cache.markAnnounced("2.0.1");
			expect(await cache.wasAnnounced("2.0.1")).toBe(false);
		});
	});

	describe("announcements", () => {
		it("should remember a version as announced, however long it waits", async () => {
			expect(await cache.wasAnnounced("2.0.1")).toBe(false);
			await cache.markAnnounced("2.0.1");

			clock += 365 * DAY;
			expect(await cache.wasAnnounced("2.0.1")).toBe(true);
		});

		it("should keep each version apart, whatever order they come in", async () => {
			await cache.markAnnounced("2.1.0-rc.2");

			expect(await cache.wasAnnounced("2.0.5")).toBe(false);
			await cache.markAnnounced("2.0.5");
			await cache.markAnnounced("2.0.5");
			expect(await cache.wasAnnounced("2.1.0-rc.2")).toBe(true);
			expect(await cache.wasAnnounced("2.0.5")).toBe(true);
		});

		it("should keep only the latest twenty", async () => {
			for (let patch = 0; patch < 21; patch++)
				await cache.markAnnounced(`2.0.${patch}`);

			expect(await cache.wasAnnounced("2.0.0")).toBe(false);
			expect(await cache.wasAnnounced("2.0.20")).toBe(true);
		});

		it("should carry over the version an older cache announced", async () => {
			await fs.writeFile(
				FILE,
				JSON.stringify({ announced: { version: "2.0.1", at: clock } })
			);

			expect(await cache.wasAnnounced("2.0.1")).toBe(true);
		});

		it("should not lose a check that runs beside it", async () => {
			await Promise.all([
				cache.markAnnounced("2.0.1"),
				cache.recordVersions(["2.0.1"]),
			]);

			expect(await cache.versions()).toEqual(["2.0.1"]);
			expect(await cache.wasAnnounced("2.0.1")).toBe(true);
		});
	});

	describe("runs", () => {
		it("should know no run of an install before one is marked", async () => {
			expect(await cache.lastRan("/a")).toBeUndefined();
		});

		it("should keep the twenty installs that ran last", async () => {
			for (let install = 0; install < 21; install++)
				await cache.markRan(`/${install}`, "2.0.0");
			await cache.markRan("/1", "2.1.0");
			await cache.markRan("/21", "2.0.0");

			expect(await cache.lastRan("/0")).toBeUndefined();
			expect(await cache.lastRan("/2")).toBeUndefined();
			expect(await cache.lastRan("/1")).toBe("2.1.0");
			expect(await cache.lastRan("/21")).toBe("2.0.0");
		});

		it("should keep the highest version that ran, for each install", async () => {
			await cache.markRan("/a", "2.1.0");
			await cache.markRan("/a", "2.0.0");
			await cache.markRan("/b", "2.0.0");
			await cache.markRan("/b", "not a version");

			expect(await cache.lastRan("/a")).toBe("2.1.0");
			expect(await cache.lastRan("/b")).toBe("2.0.0");
			expect(await cache.lastRan("toString")).toBeUndefined();
		});
	});

	it("should read a file of another shape as empty", async () => {
		await fs.writeFile(
			FILE,
			'{ "checkedAt": "today", "versions": "2.0.0", "announced": { "version": 2 }, "ran": [3] }'
		);

		expect(await cache.versions()).toEqual([]);
		expect(await cache.claimCheck()).toBe(true);
		expect(await cache.wasAnnounced("2")).toBe(false);
		expect(await cache.lastRan("0")).toBeUndefined();
	});

	it("should drop the runs it can't read", async () => {
		await fs.writeFile(
			FILE,
			JSON.stringify({
				ran: { "/a": 3, "/b": "2.0.0" },
				announced: [2, "2.0.1"],
			})
		);

		expect(await cache.lastRan("/a")).toBeUndefined();
		expect(await cache.lastRan("/b")).toBe("2.0.0");
		expect(await cache.wasAnnounced("2.0.1")).toBe(true);
	});

	it("should read a file that is damaged as empty", async () => {
		await fs.writeFile(FILE, "{ nope");

		expect(await cache.versions()).toEqual([]);
	});
});
