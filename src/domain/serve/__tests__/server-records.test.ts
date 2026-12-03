import { jest } from "@jest/globals";
import { DeferredPromise } from "../../../base/async.js";
import { MemoryFileSystemService } from "../../../platform/file-system/memory-file-system-service.js";
import { ServerInfo } from "../../runner/rojo-server.js";
import { ServeAddress } from "../serve.js";
import { ServerRecords } from "../server-records.js";
import { recordsOf } from "./serve-of.js";

describe("ServerRecords", () => {
	let fs: MemoryFileSystemService;
	let records: ServerRecords;

	const address = new ServeAddress("127.0.0.1", 34872);
	const info: ServerInfo = {
		project: "Game",
		version: "7.7.1",
		session: "s1",
	};
	const served = { projectFile: "/repo/default.project.json" };

	beforeEach(() => {
		fs = new MemoryFileSystemService();
		records = recordsOf(fs, "/tmp", 4242);
	});

	describe("recordOf", () => {
		it("should give back what a serve recorded for the server that answers", async () => {
			await records.write(address, info, served);

			expect(await records.recordOf(address, info)).toEqual({
				host: "127.0.0.1",
				port: 34872,
				project: "Game",
				session: "s1",
				owner: 4242,
				...served,
			});
		});

		it("should record which serve wrote it and the process that leads the server", async () => {
			await records.write(address, info, { ...served, pid: 1001 });

			expect(await records.recordOf(address, info)).toEqual(
				expect.objectContaining({ owner: 4242, pid: 1001 })
			);
		});

		it.each([
			["another session", { ...info, session: "s2" }],
			["another project", { ...info, project: "Other" }],
		])("should give nothing for %s", async (_, answering) => {
			await records.write(address, info, served);

			expect(await records.recordOf(address, answering)).toBeUndefined();
		});

		it.each([
			["no host", { port: 34872, project: "Game", projectFile: "/p" }],
			[
				"a session that isn't text",
				{
					host: "127.0.0.1",
					port: 34872,
					project: "Game",
					projectFile: "/p",
					session: 1,
				},
			],
		])("should give nothing for a record with %s", async (_, written) => {
			await fs.writeFile(
				"/tmp/rogen-serve/34872.json",
				JSON.stringify(written)
			);

			expect(await records.recordOf(address, info)).toBeUndefined();
		});

		it("should give nothing for a record it can't read", async () => {
			await fs.writeFile("/tmp/rogen-serve/34872.json", "{");

			expect(await records.recordOf(address, info)).toBeUndefined();
		});
	});

	describe("recordsFor", () => {
		it("should give the records of a project file on every port", async () => {
			await records.write(address, info, served);
			await records.write(
				new ServeAddress("127.0.0.1", 37001),
				info,
				served
			);
			await records.write(new ServeAddress("127.0.0.1", 37002), info, {
				projectFile: "/other/default.project.json",
			});
			await fs.writeFile("/tmp/rogen-serve/37003.json", "{");

			expect(
				(await records.recordsFor("/repo/default.project.json"))
					.map(({ port }) => port)
					.sort()
			).toEqual([34872, 37001]);
		});

		it("should pass over a file that is no record, such as one half written", async () => {
			await records.write(address, info, served);
			await fs.writeFile(
				"/tmp/rogen-serve/37001.json.5000.tmp",
				JSON.stringify({
					host: "127.0.0.1",
					port: 37001,
					project: "Game",
					projectFile: "/repo/default.project.json",
				})
			);

			expect(
				(await records.recordsFor("/repo/default.project.json")).map(
					({ port }) => port
				)
			).toEqual([34872]);
		});

		it("should give none when nothing was recorded", async () => {
			expect(
				await records.recordsFor("/repo/default.project.json")
			).toEqual([]);
		});
	});

	describe("write", () => {
		it("should leave the earlier record readable until the new one is whole", async () => {
			let held: DeferredPromise<void> | undefined = undefined;
			const halfWritten = new DeferredPromise<void>();
			const halting = new (class extends MemoryFileSystemService {
				override async writeFile(
					filePath: string,
					content: string
				): Promise<void> {
					if (!held) return super.writeFile(filePath, content);
					await super.writeFile(
						filePath,
						content.slice(0, content.length / 2)
					);
					halfWritten.complete();
					await held.p;
					await super.writeFile(filePath, content);
				}
			})();
			const reader = recordsOf(halting, "/tmp", 4242);
			await reader.write(address, info, served);
			held = new DeferredPromise<void>();

			const writing = recordsOf(halting, "/tmp", 5000).write(
				address,
				info,
				{ ...served, pid: 1001 }
			);
			await halfWritten.p;

			expect(await reader.recordOf(address, info)).toEqual(
				expect.objectContaining({ owner: 4242 })
			);
			held.complete();
			await writing;
			expect(await reader.recordOf(address, info)).toEqual(
				expect.objectContaining({ owner: 5000, pid: 1001 })
			);
		});
	});

	describe("two servers of one port", () => {
		const other = new ServeAddress("::1", 34872);
		const otherInfo = { ...info, session: "s2" };

		it("should keep each server's record when they bind different addresses", async () => {
			await records.write(address, info, served);
			await recordsOf(fs, "/tmp", 5000).write(other, otherInfo, served);

			expect(await records.recordOf(address, info)).toEqual(
				expect.objectContaining({ host: "127.0.0.1", owner: 4242 })
			);
			expect(await records.recordOf(other, otherInfo)).toEqual(
				expect.objectContaining({ host: "::1", owner: 5000 })
			);
		});

		it("should leave the other's record when one stops", async () => {
			await records.write(address, info, served);
			const second = recordsOf(fs, "/tmp", 5000);
			await second.write(other, otherInfo, served);

			await second.remove(other, otherInfo);

			expect(await records.recordOf(address, info)).toBeDefined();
			expect(await records.recordOf(other, otherInfo)).toBeUndefined();
		});

		it("should replace the record of a server that left the same address", async () => {
			await records.write(address, info, served);
			await fs.writeFile(
				"/tmp/rogen-serve/34872.json",
				JSON.stringify({
					host: "127.0.0.1",
					port: 34872,
					project: "Game",
					projectFile: "/repo/default.project.json",
					session: "s0",
				})
			);

			await recordsOf(fs, "/tmp", 5000).write(address, otherInfo, served);

			expect(
				(await fs.readDirectory("/tmp/rogen-serve")).map(
					([name]) => name
				)
			).toEqual(["34872-s2.json"]);
		});

		it("should still write when it can't delete the record it replaces", async () => {
			await records.write(address, info, served);
			jest.spyOn(fs, "delete").mockRejectedValue(new Error("EBUSY"));

			await recordsOf(fs, "/tmp", 5000).write(address, otherInfo, served);

			expect(await records.recordOf(address, otherInfo)).toBeDefined();
		});

		it("should not touch a record being written or one of another port", async () => {
			await fs.writeFile("/tmp/rogen-serve/34872-s1.json.4242.tmp", "{");
			await fs.writeFile("/tmp/rogen-serve/3487-s1.json", "{");
			await fs.writeFile("/tmp/rogen-serve/348721.json", "{");

			await recordsOf(fs, "/tmp", 5000).write(address, otherInfo, served);

			expect(
				await fs.exists("/tmp/rogen-serve/34872-s1.json.4242.tmp")
			).toBe(true);
			expect(await fs.exists("/tmp/rogen-serve/3487-s1.json")).toBe(true);
			expect(await fs.exists("/tmp/rogen-serve/348721.json")).toBe(true);
		});
	});

	describe("remove", () => {
		it("should forget a record it wrote for the session", async () => {
			await records.write(address, info, served);

			await records.remove(address, info);

			expect(await records.recordOf(address, info)).toBeUndefined();
		});

		it.each([
			["another serve", 5000, info],
			["another session", 4242, { ...info, session: "s2" }],
		])(
			"should leave a record that %s wrote since",
			async (_, owner, written) => {
				await records.write(address, info, served);
				await recordsOf(fs, "/tmp", owner).write(
					address,
					written,
					served
				);

				await records.remove(address, info);

				expect(await records.recordOf(address, written)).toBeDefined();
			}
		);

		it("should leave a record it can't delete, without failing", async () => {
			await records.write(address, info, served);
			jest.spyOn(fs, "delete").mockRejectedValue(new Error("EBUSY"));

			await expect(
				records.remove(address, info)
			).resolves.toBeUndefined();
			expect(await records.recordOf(address, info)).toBeDefined();
		});

		it("should do nothing when there is no record", async () => {
			await expect(
				records.remove(address, info)
			).resolves.toBeUndefined();
		});
	});
});
