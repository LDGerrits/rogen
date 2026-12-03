import path from "path";
import { mockConfig } from "../../../domain/config/__tests__/mock-config-service.js";
import { SyncbackPlan } from "../../../domain/syncback/syncback.js";
import { warningDiagnostic } from "../../../platform/diagnostics/diagnostic.js";
import { CheckedConfig, SyncWarnings } from "../../../domain/write/write.js";
import { syncbackDocument, syncbackEntry } from "../syncback-document.js";

const cwd = path.resolve("/repo");
const file = path.join(cwd, "default.rogen.json");

const planOf = (): SyncbackPlan => ({
	project: mockConfig({ file, compiledPath: path.join(cwd, "out") }),
	changes: [{ kind: "write", file: path.join(cwd, "src/A.luau") }],
	listed: [
		{ kind: "write", file: path.join(cwd, "src") },
		{ kind: "write", file: path.join(cwd, "src/A.luau") },
	],
	unplaced: [],
	compiled: [],
	leftBehind: [],
});

describe("syncbackEntry", () => {
	it("should name no config when syncback did not run", () => {
		expect(syncbackEntry("game.rbxl", { kind: "notRun" }, cwd)).toEqual({
			outcome: "notRun",
			config: null,
			input: path.resolve(cwd, "game.rbxl"),
			changes: [],
			unplaced: [],
		});
	});

	it("should list the folders too, as --list prints them", () => {
		const entry = syncbackEntry(
			"game.rbxl",
			{
				kind: "planned",
				plan: planOf(),
				warnings: [],
				unplaced: [],
				compiled: [],
				leftBehind: [],
				asked: false,
			},
			cwd
		);

		expect(entry.changes).toEqual([
			{ kind: "write", file: path.join(cwd, "src") },
			{ kind: "write", file: path.join(cwd, "src/A.luau") },
		]);
	});

	it("should hold the warnings of a plan, relative to the working directory", () => {
		const entry = syncbackEntry(
			"game.rbxl",
			{
				kind: "planned",
				plan: planOf(),
				warnings: [
					warningDiagnostic("x.warn", { resource: file }, "Careful."),
				],
				unplaced: [],
				compiled: [],
				leftBehind: [],
				asked: false,
			},
			cwd
		);

		expect(entry).toMatchObject({
			outcome: "wouldWrite",
			config: "default.rogen.json",
			diagnostics: [{ code: "x.warn", message: "Careful." }],
		});
	});
});

describe("syncbackDocument", () => {
	const checked = (
		warnings: Parameters<typeof warningDiagnostic>[0][],
		missing = false
	) =>
		new CheckedConfig(
			mockConfig({ file }),
			{
				warnings: warnings.map((code) =>
					warningDiagnostic(code, { resource: file }, "Out of date.")
				),
				sync: SyncWarnings.known([]),
			},
			{
				roots: [],
				routes: [],
				unrouted: 0,
				replaced: 0,
				displaced: 0,
			},
			[],
			missing
		);
	const entry = syncbackEntry("game.rbxl", { kind: "notRun" }, cwd);

	it("should call a project file that a dry run would not change unchanged", () => {
		const document = syncbackDocument([checked([])], cwd, entry, false);

		expect(document.configs[0].outcome).toBe("unchanged");
	});

	it("should call a project file that does not exist yet wouldWrite", () => {
		const document = syncbackDocument(
			[checked([], true)],
			cwd,
			entry,
			false
		);

		expect(document.configs[0].outcome).toBe("wouldWrite");
	});

	it("should call a project file that is out of date wouldWrite", () => {
		const document = syncbackDocument(
			[checked(["output.differs"])],
			cwd,
			entry,
			false
		);

		expect(document.configs[0].outcome).toBe("wouldWrite");
	});
});

describe("syncbackEntry with nothing to change", () => {
	it("should say unchanged, in a dry run and after a run", () => {
		for (const kind of ["planned", "written"] as const)
			expect(
				syncbackEntry(
					"game.rbxl",
					{
						kind,
						plan: { ...planOf(), changes: [] },
						warnings: [],
						unplaced: [],
						compiled: [],
						leftBehind: [],
						asked: false,
					},
					cwd
				).outcome
			).toBe("unchanged");
	});
});
