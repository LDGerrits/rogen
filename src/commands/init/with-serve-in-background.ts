import { NextSteps } from "../../domain/init/init-service.js";

const SERVES = /^rogen serve\b/;

/**
 * `rogen serve` never returns, so a caller that waits on each step, such as an
 * agent, gets it as JSON and is told to start it in the background.
 */
export function withServeInBackground(steps: NextSteps): NextSteps {
	let serves = false;
	const run = steps.run.map((step) =>
		step
			.split("\n")
			.map((line) => {
				if (!SERVES.test(line) || line.includes("--json")) return line;
				serves = true;
				return line.replace(/(?= --port\b|$)/, " --json");
			})
			.join("\n")
	);
	return serves
		? {
				...steps,
				run,
				edits: [
					...steps.edits,
					"'rogen serve' keeps running, so start it in the background.",
				],
			}
		: steps;
}
