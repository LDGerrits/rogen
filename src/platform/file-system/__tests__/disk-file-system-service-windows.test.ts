import { jest } from "@jest/globals";
import * as fs from "fs";
import * as os from "os";
import path from "path";

jest.unstable_mockModule("../../../base/platform.js", () => ({
	isWindows: true,
	ignoresPathCase: false,
}));

const { DiskFileSystemService } =
	await import("../disk-file-system-service.js");

const failure = (code: string) =>
	Object.assign(new Error(code), { code }) as NodeJS.ErrnoException;

describe("DiskFileSystemService on Windows", () => {
	let dir: string;
	let source: string;
	let destination: string;
	const service = new DiskFileSystemService();
	const rename = fs.promises.rename;

	beforeEach(() => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), "rogen-rename-"));
		source = path.join(dir, "new.json");
		destination = path.join(dir, "default.project.json");
		fs.writeFileSync(source, "new");
		fs.writeFileSync(destination, "old");
		jest.spyOn(global, "setTimeout").mockImplementation(((
			done: () => void
		) => {
			setImmediate(done);
			return 0;
		}) as never);
	});

	afterEach(() => {
		jest.restoreAllMocks();
		fs.rmSync(dir, { recursive: true, force: true });
	});

	it("should replace a file another program held open for a moment", async () => {
		const spy = jest
			.spyOn(fs.promises, "rename")
			.mockRejectedValueOnce(failure("EPERM"))
			.mockRejectedValueOnce(failure("EBUSY"))
			.mockImplementation(rename);

		await service.rename(source, destination, true);

		expect(fs.readFileSync(destination, "utf8")).toBe("new");
		expect(spy).toHaveBeenCalledTimes(3);
	});

	it("should leave permissions alone, which Windows has none of", async () => {
		const chmod = jest.spyOn(fs.promises, "chmod");

		await service.copyPermissions(source, destination);

		expect(chmod).not.toHaveBeenCalled();
	});

	it("should fail with the error when the file stays held", async () => {
		const spy = jest
			.spyOn(fs.promises, "rename")
			.mockRejectedValue(failure("EPERM"));

		await expect(
			service.rename(source, destination, true)
		).rejects.toMatchObject({ code: "EPERM" });
		expect(spy).toHaveBeenCalledTimes(9);
	});

	it("should not retry a rename that must not replace anything", async () => {
		fs.rmSync(destination);
		const spy = jest
			.spyOn(fs.promises, "rename")
			.mockRejectedValue(failure("EPERM"));

		await expect(service.rename(source, destination)).rejects.toMatchObject(
			{ code: "EPERM" }
		);
		expect(spy).toHaveBeenCalledTimes(1);
	});

	it("should not retry a failure that waiting can't fix", async () => {
		const spy = jest
			.spyOn(fs.promises, "rename")
			.mockRejectedValue(failure("ENOENT"));

		await expect(
			service.rename(source, destination, true)
		).rejects.toMatchObject({ code: "ENOENT" });
		expect(spy).toHaveBeenCalledTimes(1);
	});

	describe("readFile", () => {
		const readFile = fs.promises.readFile;

		it("should read a file another program held open for a moment", async () => {
			const spy = jest
				.spyOn(fs.promises, "readFile")
				.mockRejectedValueOnce(failure("EBUSY"))
				.mockRejectedValueOnce(failure("EPERM"))
				.mockImplementation(readFile);

			expect(await service.readFile(destination)).toBe("old");
			expect(spy).toHaveBeenCalledTimes(3);
		});

		it("should fail with the error when the file stays held", async () => {
			const spy = jest
				.spyOn(fs.promises, "readFile")
				.mockRejectedValue(failure("EBUSY"));

			await expect(service.readFile(destination)).rejects.toMatchObject({
				code: "EBUSY",
			});
			expect(spy).toHaveBeenCalledTimes(9);
		});

		it("should not retry a file that is missing", async () => {
			await expect(
				service.readFile(path.join(dir, "none.json"))
			).rejects.toMatchObject({ code: "ENOENT" });
		});
	});
});
