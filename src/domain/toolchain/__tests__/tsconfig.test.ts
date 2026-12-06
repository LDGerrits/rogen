import path from "path";
import { MemoryFileSystemService } from "../../../platform/file-system/memory-file-system-service.js";
import { Tsconfig } from "../tsconfig.js";

describe("Tsconfig", () => {
	const file = path.resolve("/mock/tsconfig.json");

	it("should match paths in any case where the file system ignores case", async () => {
		const fs = new MemoryFileSystemService();
		await fs.writeFile(file, JSON.stringify({ exclude: ["src/Tests"] }));
		const tsconfig = (await Tsconfig.read(fs, file))!;

		const source = path.resolve("/mock/src/tests/a.ts");

		expect(tsconfig.includes(file, true)(source)).toBe(false);
		expect(tsconfig.includes(file, false)(source)).toBe(true);
	});
});
