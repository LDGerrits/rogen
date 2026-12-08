import fs from "fs";
import path from "path";
import { MockPromptService } from "../../../platform/prompt/__tests__/mock-prompt-service.js";
import { InitChoices } from "../init-service.js";
import { ToolProfile, runInit, seamOf } from "./init-seam.js";

const CASES = path.resolve(import.meta.dirname, "../../../../e2e/cases");

const projects = fs
	.readdirSync(CASES)
	.filter((area) => area.startsWith("init"))
	.flatMap((area) =>
		fs
			.readdirSync(path.join(CASES, area))
			.filter((name) =>
				fs.existsSync(path.join(CASES, area, name, "project"))
			)
			.map((name) => `${area}/${name}`)
	)
	.sort();

const FLAGS: readonly (readonly [string, InitChoices])[] = [
	["no flags", {}],
	["--kind model", { kind: "model" }],
	["--kind plugin", { kind: "plugin" }],
	["--places", { places: true }],
	["--no-sample", { sample: false }],
	["--skip-git", { skipGit: true }],
	["--agent-hook", { agentHook: true }],
	["--no-agent-rules", { agentRules: false }],
	["--language roblox-ts", { language: "roblox-ts" }],
	["--language luau", { language: "luau" }],
];

const PROFILES: readonly ToolProfile[] = ["rokit", "none"];

const planned = async (
	project: string,
	choices: InitChoices,
	profile?: ToolProfile
) =>
	runInit(
		await seamOf(
			path.join(CASES, project, "project"),
			new MockPromptService([], false),
			profile
		),
		choices
	);

describe("CoreInitService plans", () => {
	it("should find the init cases", () => {
		expect(projects.length).toBeGreaterThan(60);
	});

	describe.each(projects)("%s", (project) => {
		it.each(FLAGS)("with %s", async (_, choices) => {
			expect(await planned(project, choices)).toMatchSnapshot();
		});

		it.each(PROFILES)("with only %s on the machine", async (profile) => {
			expect(await planned(project, {}, profile)).toMatchSnapshot();
		});
	});
});
