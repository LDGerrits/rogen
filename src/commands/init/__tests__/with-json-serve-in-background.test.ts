import { withJsonServeInBackground } from "../with-json-serve-in-background.js";

const steps = (run: string[]) => ({ setup: [], run, edits: [] });

describe("withJsonServeInBackground", () => {
	it("should give serve as JSON and say to start it in the background", () => {
		expect(withJsonServeInBackground(steps(["rogen serve"]))).toEqual({
			setup: [],
			run: ["rogen serve --json"],
			edits: [
				"'rogen serve' keeps running, so start it in the background.",
			],
		});
	});

	it("should keep a place and put the flag before a port", () => {
		expect(
			withJsonServeInBackground(
				steps(["npm run watch\nrogen serve lobby --port 34873"])
			).run
		).toEqual(["npm run watch\nrogen serve lobby --json --port 34873"]);
	});

	it("should leave steps that never serve, and serve as JSON already, alone", () => {
		const quiet = steps(["rogen build -o x.rbxlx", "rogen serve --json"]);

		expect(withJsonServeInBackground(quiet)).toBe(quiet);
	});
});
