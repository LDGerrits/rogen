import { jest } from "@jest/globals";
import { MigrationSetup } from "../migration-setup.js";
import { MigratedProject } from "../project-migration.js";
import { directoryOf, planOf } from "./init-fixtures.js";

const migrated: MigratedProject = {
	label: "Rogen 1",
	from: [],
	configs: [{ fileName: "default.rogen.json", config: {} }],
	moves: [],
	notes: [],
	warnings: [],
	edits: [],
};

describe("MigrationSetup", () => {
	it.each([
		[true, true],
		[false, false],
	])(
		"should tell to stop tracking the project file Rogen writes now (tracked: %s)",
		(tracksProjectFile, told) => {
			const target = directoryOf({ tracksProjectFile });
			const setup = new MigrationSetup(
				target,
				migrated,
				undefined as never,
				undefined as never
			);

			const { nextSteps } = planOf(setup, {}, target).unwrap();
			const { edits } = nextSteps;

			expect(
				edits.includes(
					"Rogen writes default.project.json now, so git can stop tracking it: git rm --cached default.project.json"
				)
			).toBe(told);
		}
	);

	it("should name every project file git tracks", () => {
		const target = directoryOf();
		jest.spyOn(target, "tracks").mockReturnValue(true);
		const setup = new MigrationSetup(
			target,
			{
				...migrated,
				configs: [
					...migrated.configs,
					{ fileName: "lobby.rogen.json", config: {} },
				],
			},
			undefined as never,
			undefined as never
		);

		const { edits } = planOf(setup, {}, target).unwrap().nextSteps;

		expect(edits).toContain(
			"Rogen writes default.project.json and lobby.project.json now, so git can stop tracking them: git rm --cached default.project.json lobby.project.json"
		);
	});
});
