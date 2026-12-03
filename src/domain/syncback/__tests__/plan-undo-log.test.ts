import path from "path";
import { MemoryFileSystemService } from "../../../platform/file-system/memory-file-system-service.js";
import { abs } from "../../write/__tests__/fixtures.js";
import { PlanUndoLog } from "../plan-undo-log.js";

const TRASH = abs(".rogen-syncback/removed");

describe("PlanUndoLog", () => {
	it("should keep a removed file under its path in the project", async () => {
		const fs = new MemoryFileSystemService();
		await fs.writeFile(abs("src/Shop/Gone.luau"), "old");

		await new PlanUndoLog(fs, TRASH).remove(abs("src/Shop/Gone.luau"));

		expect(
			await fs.readFile(path.join(TRASH, "src", "Shop", "Gone.luau"))
		).toBe("old");
	});

	it("should keep a file removed from outside the project under its own path", async () => {
		const fs = new MemoryFileSystemService();
		await fs.writeFile("/shared/lib/Gone.luau", "old");

		await new PlanUndoLog(fs, TRASH).remove("/shared/lib/Gone.luau");

		expect(
			await fs.readFile(
				path.join(TRASH, "outside", "shared", "lib", "Gone.luau")
			)
		).toBe("old");
	});

	it("should keep the file and the folder of a removed folder side by side", async () => {
		const fs = new MemoryFileSystemService();
		await fs.writeFile(abs("src/Old/A.luau"), "a");
		const log = new PlanUndoLog(fs, TRASH);

		await log.remove(abs("src/Old/A.luau"));
		await log.remove(abs("src/Old"));

		expect(await fs.exists(path.join(TRASH, "src", "Old", "A.luau"))).toBe(
			true
		);
		expect(await fs.exists(path.join(TRASH, "src", "Old~1"))).toBe(true);
	});
});
