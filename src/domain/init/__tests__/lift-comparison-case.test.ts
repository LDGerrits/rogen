import { jest } from "@jest/globals";
import path from "path";

jest.unstable_mockModule("../../../base/platform.js", () => ({
	isWindows: false,
	ignoresPathCase: true,
}));

const { LiftComparison } = await import("../lift-comparison.js");
const { toPosix } = await import("../../../base/path.js");

const directory = path.resolve("/mock/game");

describe("LiftComparison where the file system ignores case", () => {
	const comparison = LiftComparison.of(
		JSON.stringify({
			name: "game",
			className: "DataModel",
			children: [
				{
					name: "ReplicatedStorage",
					className: "ReplicatedStorage",
					children: [
						{
							name: "Util",
							className: "ModuleScript",
							filePaths: ["src/Shared/Util.luau"],
						},
					],
				},
			],
		}),
		directory,
		[{ from: "SRC/shared", to: "src/lib" }]
	)!;

	it("should match a file placed by a path that spells it in another case", () => {
		expect(
			comparison.differences({
				placed: [
					{
						source: toPosix(
							path.join(directory, "SRC/LIB/UTIL.luau")
						),
						instancePath: ["ReplicatedStorage", "Util"],
					},
				],
				mounted: [
					{
						source: toPosix(
							path.join(directory, "SRC/LIB/UTIL.luau")
						),
						instancePath: ["ReplicatedStorage", "Util"],
					},
				],
				unsure: [],
			})
		).toEqual([]);
	});
});
