import { jest } from "@jest/globals";
import * as fs from "fs";
import * as os from "os";
import path from "path";

jest.unstable_mockModule("../../../base/platform.js", () => ({
	isWindows: true,
	ignoresPathCase: false,
}));

type ExecDone = (error: Error | null, stdout: string) => void;
const attribCalls: string[][] = [];
let attribPrints: string | Error = "";

jest.unstable_mockModule("child_process", () => ({
	execFile: (
		_file: string,
		args: string[],
		_options: unknown,
		done: ExecDone
	) => {
		attribCalls.push(args);
		if (attribPrints instanceof Error) done(attribPrints, "");
		else done(null, attribPrints);
	},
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
		attribCalls.length = 0;
		attribPrints = "";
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

	describe("the marks of a file it replaces", () => {
		it("should make the copy read-only when the file is", async () => {
			fs.chmodSync(destination, 0o444);

			await service.copyPermissions(destination, source);

			expect(fs.statSync(source).mode & 0o200).toBe(0);
		});

		it("should carry the hidden and system marks to the copy", async () => {
			attribPrints = "A  SH                C:\\repo\\AGENTS.md\r\n";

			await service.copyPermissions(destination, source);

			expect(attribCalls).toEqual([[destination], ["+h", "+s", source]]);
		});

		it("should carry only the marks the file has, and ask for none when it has none", async () => {
			attribPrints = "A                    C:\\repo\\SHARED.md\r\n";

			await service.copyPermissions(destination, source);

			expect(attribCalls).toEqual([[destination]]);
		});

		it("should leave the copy as a new file when attrib fails", async () => {
			attribPrints = new Error("not found");

			await service.copyPermissions(destination, source);

			expect(attribCalls).toEqual([[destination]]);
		});

		it("should replace a read-only file, and keep the copy's marks", async () => {
			fs.chmodSync(destination, 0o444);
			fs.chmodSync(source, 0o444);

			await service.rename(source, destination, true);

			expect(fs.readFileSync(destination, "utf8")).toBe("new");
			expect(fs.statSync(destination).mode & 0o200).toBe(0);
		});

		it("should leave a read-only file read-only when it can't replace it", async () => {
			fs.chmodSync(destination, 0o444);
			jest.spyOn(fs.promises, "rename").mockRejectedValue(
				failure("EPERM")
			);

			await expect(
				service.rename(source, destination, true)
			).rejects.toMatchObject({ code: "EPERM" });
			expect(fs.statSync(destination).mode & 0o200).toBe(0);
		});
	});

	it("should fail with the rename's error when the read-only mark can't be put back either", async () => {
		fs.chmodSync(destination, 0o444);
		const chmod = fs.promises.chmod;
		jest.spyOn(fs.promises, "chmod")
			.mockImplementationOnce(chmod)
			.mockRejectedValue(failure("EACCES"));
		jest.spyOn(fs.promises, "rename").mockRejectedValue(failure("EPERM"));

		await expect(
			service.rename(source, destination, true)
		).rejects.toMatchObject({ code: "EPERM" });
	});

	describe("writing a file", () => {
		const writeFile = fs.promises.writeFile;

		it("should write a hidden file in place, which the system refuses to create over", async () => {
			jest.spyOn(fs.promises, "writeFile").mockRejectedValueOnce(
				failure("EPERM")
			);

			await service.writeFile(destination, "longer new text");

			expect(fs.readFileSync(destination, "utf8")).toBe(
				"longer new text"
			);
		});

		it("should write bytes into a hidden file in place too", async () => {
			jest.spyOn(fs.promises, "writeFile").mockRejectedValueOnce(
				failure("EPERM")
			);

			await service.writeFileBytes(destination, new Uint8Array([1, 2]));

			expect([...fs.readFileSync(destination)]).toEqual([1, 2]);
		});

		it("should fail with the first error when the file can't be opened to write either", async () => {
			jest.spyOn(fs.promises, "writeFile").mockRejectedValue(
				failure("EPERM")
			);
			jest.spyOn(fs.promises, "open").mockRejectedValue(
				failure("EACCES")
			);

			await expect(
				service.writeFile(destination, "x")
			).rejects.toMatchObject({ code: "EPERM" });
		});

		it("should fail with any other error as it is", async () => {
			jest.spyOn(fs.promises, "writeFile").mockRejectedValue(
				failure("ENOSPC")
			);
			const open = jest.spyOn(fs.promises, "open");

			await expect(
				service.writeFile(destination, "x")
			).rejects.toMatchObject({ code: "ENOSPC" });
			expect(open).not.toHaveBeenCalled();
		});

		it("should write a file as before when nothing refuses", async () => {
			jest.spyOn(fs.promises, "writeFile").mockImplementation(writeFile);

			await service.writeFile(destination, "plain");

			expect(fs.readFileSync(destination, "utf8")).toBe("plain");
		});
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
