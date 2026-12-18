import { diagnosticSections } from "../help-module.js";

describe("scripts/help-module", () => {
	describe("diagnosticSections", () => {
		const page = [
			"## Routes",
			"",
			"### `route.strayAt` [#route-strayat]",
			"",
			"Warning. See [`legacy.config`](#legacy-config) and [Routing](/docs/v2/core-concepts/routing#matching) and [Rojo](https://rojo.space/docs/v7/project-format/#sync-rules).",
			"",
			"```",
			"src/A@sever.luau - warning: …",
			"```",
			"",
			"## Variants",
			"",
			"Not a section.",
		].join("\n");

		it("should head each code's section with the code, up to the next heading", () => {
			expect(Object.keys(diagnosticSections(page))).toEqual([
				"route.strayAt",
			]);
			expect(diagnosticSections(page)["route.strayAt"]).not.toContain(
				"Not a section"
			);
		});

		it("should print a link as its text and address, and indent an example", () => {
			expect(diagnosticSections(page)["route.strayAt"]).toBe(
				[
					"route.strayAt",
					"",
					"Warning. See `legacy.config` and Routing (https://rogen-roblox.vercel.app/docs/v2/core-concepts/routing#matching) and Rojo (https://rojo.space/docs/v7/project-format/#sync-rules).",
					"",
					"  src/A@sever.luau - warning: …",
				].join("\n")
			);
		});
	});
});
