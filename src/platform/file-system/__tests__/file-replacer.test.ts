import * as fs from "fs";
import * as os from "os";
import path from "path";
import { DiskFileSystemService } from "../disk-file-system-service.js";
import { FileReplacer } from "../file-replacer.js";

const describeOnPosix = process.platform === "win32" ? describe.skip : describe;

describe("FileReplacer", () => {
	let dir: string;

	beforeEach(() => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), "rogen-replacer-"));
	});

	afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

	describeOnPosix("modes", () => {
		it.each([0o600, 0o664, 0o755])(
			"should keep the mode %o of the file it replaces",
			async (mode) => {
				const file = path.join(dir, "CLAUDE.md");
				fs.writeFileSync(file, "old");
				fs.chmodSync(file, mode);

				await new FileReplacer(new DiskFileSystemService()).replace(
					file,
					`${file}.tmp`,
					"new"
				);

				expect(fs.readFileSync(file, "utf-8")).toBe("new");
				expect(fs.statSync(file).mode & 0o777).toBe(mode);
				expect(fs.existsSync(`${file}.tmp`)).toBe(false);
			}
		);
	});

	it("should write a file that isn't there yet", async () => {
		const file = path.join(dir, "new.md");

		await new FileReplacer(new DiskFileSystemService()).replace(
			file,
			`${file}.tmp`,
			"new"
		);

		expect(fs.readFileSync(file, "utf-8")).toBe("new");
	});
});
