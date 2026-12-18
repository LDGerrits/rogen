import { AgentFile } from "../agent/agent-file.js";
import { InitPlanBuilder } from "../init-plan-builder.js";
import { directory, directoryOf } from "./init-fixtures.js";

describe("domain/init/init-plan-builder", () => {
	describe("InitPlanBuilder", () => {
		const builderFor = (existing: readonly string[] = []) =>
			new InitPlanBuilder(directoryOf({ existing }), false, []);

		it("should write the config after the agent files", () => {
			const builder = builderFor();
			builder.addAgentFile(AgentFile.choose(() => undefined));
			builder.setConfig({});

			const plan = builder.build().unwrap();

			expect(plan.files.map(({ fileName }) => fileName)).toEqual([
				"AGENTS.md",
				"default.rogen.json",
			]);
			expect(plan.configs).toEqual(["default.rogen.json"]);
		});

		it("should write no config for a run that only adds agent files", () => {
			expect(builderFor().build().unwrap().configs).toEqual([]);
		});

		it("should say a one-time edit once, however many setups need it", () => {
			const builder = builderFor();
			builder.addSetup("Add include to tsconfig.json.");
			builder.addSetup(
				"Add include to tsconfig.json.",
				"Run npm install."
			);

			expect(builder.build().unwrap().nextSteps.setup).toEqual([
				"Add include to tsconfig.json.",
				"Run npm install.",
			]);
		});

		it("should give a note once, however many projects add it", () => {
			const builder = builderFor();
			builder.addNote("Left alone: test.project.json.");
			builder.addNote("Left alone: test.project.json.");

			expect(builder.build().unwrap().notes).toEqual([
				"Left alone: test.project.json.",
			]);
		});

		it("should plan a file once, however many projects add it", () => {
			const builder = builderFor();
			builder.addFile({ fileName: "src/.gitkeep", content: "" });
			builder.addFile({ fileName: "src/.gitkeep", content: "" });

			expect(
				builder
					.build()
					.unwrap()
					.files.map(({ fileName }) => fileName)
			).toEqual(["src/.gitkeep"]);
		});

		it("should keep the notes, commands and edits in the order they were added", () => {
			const builder = builderFor();
			builder.addNote("first");
			builder.addRun("rbxtsc -w");
			builder.addRun("rogen serve");
			builder.addEdit("one", "two");
			builder.addNote("second");

			const plan = builder.build().unwrap();

			expect(plan.notes).toEqual(["first", "second"]);
			expect(plan.nextSteps).toEqual({
				setup: [],
				run: ["rbxtsc -w", "rogen serve"],
				edits: ["one", "two"],
			});
		});

		it("should give a serve command --json and say to start it in the background when plain", () => {
			const builder = new InitPlanBuilder(
				directoryOf(),
				false,
				[],
				directory,
				true
			);
			builder.addServe("rogen serve lobby");

			expect(builder.build().unwrap().nextSteps).toEqual({
				setup: [],
				run: ["rogen serve lobby --json"],
				edits: [
					"'rogen serve' keeps running, so start it in the background.",
				],
			});
		});

		it("should say which directory the files go into", () => {
			expect(builderFor().build().unwrap().directory).toBe(directory);
		});

		it("should fail naming the config when it already exists", () => {
			const builder = builderFor(["default.rogen.json"]);
			builder.setConfig({});

			const result = builder.build();

			expect(
				result.isErr() &&
					result.error.map(({ code, resource }) => [code, resource])
			).toEqual([
				["init.configExists", `${directory}/default.rogen.json`],
			]);
		});

		it("should not mind a project file that already exists, which the build replaces", () => {
			const builder = builderFor(["default.project.json"]);
			builder.setConfig({});

			expect(builder.build().isOk()).toBe(true);
		});
	});
});
