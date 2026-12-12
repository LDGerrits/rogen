import { VersionCheck } from "../version-check.js";

describe("VersionCheck", () => {
	it("should pass on each line the program prints, without its colours or blank lines", () => {
		const check = new VersionCheck("rojo --version", 60);
		const printed: string[] = [];
		check.onDidPrint((line) => printed.push(line));

		check.print("\u001b[32mInstalling\u001b[0m rojo  ");
		check.print("   ");

		expect(printed).toEqual(["Installing rojo"]);
	});

	it("should say when it ends, and then pass on nothing more", () => {
		const check = new VersionCheck("rojo --version", 60);
		const printed: string[] = [];
		let ended = 0;
		check.onDidPrint((line) => printed.push(line));
		check.onDidEnd(() => ended++);

		check.end();
		check.print("late");

		expect(ended).toBe(1);
		expect(printed).toEqual([]);
	});
});
