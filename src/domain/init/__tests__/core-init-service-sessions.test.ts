import path from "path";
import { InitChoices } from "../init-service.js";
import {
	AskedPrompt,
	DEFAULT,
	DISMISS,
	RecordingPromptService,
	errorLines,
	isSummary,
	planLines,
	scrubbed,
	seamOf,
} from "./init-seam.js";

const CASES = path.resolve(import.meta.dirname, "../../../../e2e/cases");

const FOLDERS: Readonly<Record<string, readonly [string, InitChoices]>> = {
	empty: ["init/sample-luau", {}],
	code: ["init/non-interactive", {}],
	lift: ["init/lift-top-folders", {}],
	v1: ["init/migrate-v1-project", {}],
	config: ["init/config-exists", {}],
	"config with --agent-rules": ["init/config-exists", { agentRules: true }],
	"roblox-ts": ["init/routing-roblox-ts", {}],
	"code outside the source path": ["init/code-outside-source-path", {}],
};

type Phase = "first pass" | "customise";

interface Scenario {
	readonly name: string;
	readonly customise?: boolean;
	readonly finally?: "yes" | "cancel";
	readonly change?: string;
	readonly dismiss?: { readonly id: string; readonly phase: Phase };
}

interface Seen {
	readonly id: string;
	readonly phase: Phase;
}

const keyOf = (asked: AskedPrompt) => asked.id ?? asked.message;

const otherThan = (asked: AskedPrompt): string => {
	if (asked.kind === "confirm")
		return (asked.initialValue ?? true) === true ? "no" : "yes";
	const other = asked.choices.find((choice) => choice !== asked.initialValue);
	return other ?? asked.choices[0];
};

async function session(
	folder: string,
	choices: InitChoices,
	scenario: Scenario
) {
	let phase: Phase = "first pass";
	let summaries = 0;
	const seen: Seen[] = [];
	const prompts = new RecordingPromptService((asked) => {
		if (isSummary(asked)) {
			summaries++;
			if (
				summaries === 1 &&
				scenario.customise &&
				asked.choices.includes("customise")
			) {
				phase = "customise";
				return "customise";
			}
			return scenario.finally ?? "yes";
		}
		const key = keyOf(asked);
		seen.push({ id: key, phase });
		if (scenario.dismiss?.id === key && scenario.dismiss.phase === phase)
			return DISMISS;
		if (scenario.change === key) return otherThan(asked);
		return DEFAULT;
	});
	const { service } = await seamOf(
		path.join(CASES, folder, "project"),
		prompts
	);
	const planned = await service.plan({ ask: true, choices });
	const text = [
		...prompts.log,
		"== result",
		...(planned.isErr()
			? errorLines(planned.error)
			: planLines(planned.value, "configs")),
	].join("\n");
	return { text: scrubbed(text), seen };
}

describe("CoreInitService interactive sessions", () => {
	describe.each(Object.entries(FOLDERS))(
		"in a %s folder",
		(_, [folder, choices]) => {
			it("should ask the same questions and make the same plans each time", async () => {
				const scenarios: Scenario[] = [
					{ name: "accept the defaults" },
					{ name: "cancel at the summary", finally: "cancel" },
					{ name: "customise and change nothing", customise: true },
					{
						name: "customise, then cancel",
						customise: true,
						finally: "cancel",
					},
				];
				const asked = new Map<string, Phase>();
				for (const scenario of [...scenarios]) {
					const { seen } = await session(folder, choices, scenario);
					for (const { id, phase } of seen) {
						const key = `${phase}|${id}`;
						if (!asked.has(key)) asked.set(key, phase);
					}
				}
				for (const key of asked.keys()) {
					const [phase, id] = key.split("|") as [Phase, string];
					scenarios.push({
						name: `dismiss "${id}" in the ${phase}`,
						customise: phase === "customise",
						dismiss: { id, phase },
					});
					if (phase === "customise")
						scenarios.push({
							name: `customise and change "${id}"`,
							customise: true,
							change: id,
						});
				}
				const transcripts = [];
				for (const scenario of scenarios)
					transcripts.push(
						`### ${scenario.name}\n${(await session(folder, choices, scenario)).text}`
					);
				expect(transcripts.join("\n\n")).toMatchSnapshot();
			});
		}
	);
});
